# JamSync Operations & Observability Guide

This guide documents health checks, Micrometer/Prometheus metrics, structured logging, correlation IDs, durable LiveKit moderation outbox operations, and incident troubleshooting for **JamSync** across **Render** (Spring Boot), **Neon PostgreSQL**, **Upstash Redis**, **LiveKit Cloud**, and **Vercel** (Next.js).

---

## 1. Actuator Endpoints & Access Policy

| Endpoint | Access | Purpose |
| :--- | :--- | :--- |
| `GET /actuator/health` | Public (`{"status":"UP"}` only); `ROLE_ADMIN` sees full `components` | Aggregate service status |
| `GET /actuator/health/liveness` | Public (`{"status":"UP"}` only) | Platform process liveness (`livenessState`, `ping` only) |
| `GET /actuator/health/readiness` | Public (`{"status":"UP"}` only) | Traffic readiness (`readinessState`, `db`, `presenceStore`, `configuration`) |
| `GET /actuator/info` | **Private (`ROLE_ADMIN` only)** | Build/service info |
| `GET /actuator/metrics` & `/actuator/metrics/{name}` | **Private (`ROLE_ADMIN` only)** | Micrometer metric inspection |
| `GET /actuator/prometheus` | **Private (`ROLE_ADMIN` only)** | Prometheus text exposition format |

Never expose `/actuator/metrics`, `/actuator/prometheus`, `/actuator/info`, or `show-details: always` publicly. Unauthenticated callers receive only top-level `status` on `/actuator/health*` without revealing database, Redis, or LiveKit internals.

---

## 2. Health vs. Readiness Semantics

- **Liveness (`/actuator/health/liveness`)** includes `livenessState` and `ping` only. A transient Redis, PostgreSQL, or LiveKit blip does **not** fail liveness or trigger container restart loops.
- **Readiness (`/actuator/health/readiness`)** includes `readinessState`, `db` (PostgreSQL/HikariCP), `presenceStore` (Redis `PING` when `jamsync.redis.enabled=true`), and `configuration` (required JWT/CORS/LiveKit configuration validation).
- **LiveKit (`livekit` health indicator)** validates configured URL/key/secret/STUN parameters and, when `LIVEKIT_HEALTH_PROBE_ENABLED=true` (`true` by default in `prod` and `docker`), performs an HTTP probe against `LIVEKIT_URL`. Transient SFU reachability failure marks `livekit` as `DEGRADED` (`reachable: false`) without marking the backend container down.

---

## 3. Structured Logging & Correlation IDs

### Profiles & Output Format

- **`dev` / `test`**: Human-readable console logs including `[req=<requestId> corr=<correlationId> user=<userId> room=<roomCode>]`.
- **`docker` / `prod`**: Single-line JSON formatted by `JamSyncStructuredLogFormatter`:
  - `timestamp` (UTC ISO-8601), `level`, `service` (`jamsync-backend`), `environment`, `logger`, `thread`, `message`
  - Request MDC fields (when present): `requestId`, `correlationId`, `httpMethod`, `httpPath`, `httpStatus`, `durationMs`, `userId`, `roomCode`
  - Exception details (when thrown): `exception.type`, `exception.message`

### Correlation ID Flow

1. Incoming `X-Correlation-Id` and `X-Request-Id` headers are validated against `^[A-Za-z0-9._-]{1,64}$`. Invalid headers (newlines, spaces, >64 chars) are rejected, counted via `jamsync.correlation.invalid`, and replaced with generated UUIDs.
2. Both `X-Request-Id` and `X-Correlation-Id` are returned in HTTP response headers (exposed via CORS `Access-Control-Expose-Headers`) and included in JSON `ErrorResponse.correlationId`.
3. The Next.js API client (`frontend/src/lib/api.ts`) attaches `X-Correlation-Id` per request and displays `(Ref: <correlationId>)` on failures for quick Render log correlation.
4. `ObservabilityContext.MdcTaskDecorator`, `RoomEventPublisher`, and `LiveKitModerationOutboxDispatcher` preserve MDC correlation context across async tasks and post-commit transaction hooks.
5. `SensitiveDataRedactor` strips control characters and redacts `Bearer` tokens, raw JWTs, passwords, LiveKit secrets, TURN credentials, and invitation tokens before formatting.

---

## 4. Key Micrometer / Prometheus Metrics

All JamSync custom metrics use bounded tags only (never `userId`, `roomCode`, or tokens).

### Application & JVM

- `http.server.requests` (request count, latency histogram, status/method/uri tags)
- `jamsync.http.errors` (`status_family=4xx|5xx`)
- `jamsync.correlation.invalid`
- `jvm.memory.used`, `jvm.threads.live`, `jvm.gc.pause`

### Database & Redis

- `hikaricp.connections.active`, `hikaricp.connections.idle`, `hikaricp.connections.pending`, `hikaricp.connections.acquire`, `hikaricp.connections.timeout`
- `jamsync.db.failures` (`operation`)
- `jamsync.redis.up` (`1` = up, `0` = down)
- `jamsync.redis.operations` (`operation`, `outcome=success|failure`)

### Rooms, Streaming, WebSockets & Cleanup

- `jamsync.rooms.active` (gauge: `CREATED` + `ACTIVE` rooms)
- `jamsync.participants.active` (gauge: active participants with `leftAt IS NULL`)
- `jamsync.broadcasts.active` (gauge: active audio broadcasts)
- `jamsync.rooms.created` (`visibility=PUBLIC|PRIVATE`)
- `jamsync.rooms.ended` (`reason=host_ended|stale_cleanup`)
- `jamsync.rooms.join.failures` (`reason=not_found|ended|locked|full|private_forbidden|kicked|invalid_invitation`)
- `jamsync.broadcasts.events` (`action=start|stop|auto_stop`)
- `jamsync.livekit.tokens` (`role=HOST|CO_HOST|LISTENER`, `outcome=success|failure`) & `jamsync.livekit.token.duration`
- `jamsync.livekit.moderation` (`operation`, `outcome`)
- `jamsync.livekit.outbox` (`operation=REMOVE_PARTICIPANT|DEMOTE_CO_HOST|DELETE_ROOM`, `outcome=succeeded|already_absent|retry_scheduled|dead_letter`)
- `jamsync.websocket.connections.active` (gauge) & `jamsync.websocket.connections` (`event=connected|disconnected`)
- `jamsync.websocket.auth.failures` (`command=CONNECT|SUBSCRIBE|SEND`, `reason=...`)
- `jamsync.websocket.events.published` (`outcome=success|failure`)
- `jamsync.cleanup.runs`, `jamsync.cleanup.invitations.removed`, `jamsync.cleanup.rooms.closed`

---

## 5. LiveKit Moderation Outbox Operations (`livekit_moderation_outbox`)

Server-side moderation actions (`REMOVE_PARTICIPANT`, `DEMOTE_CO_HOST`, `DELETE_ROOM`) execute asynchronously via `LiveKitModerationOutboxWorker` (`5000ms` poll interval, batch size `20`, `30000ms` worker lease via `FOR UPDATE SKIP LOCKED`):

- **Exponential Backoff**: Failed LiveKit Twirp calls retry after `5s`, `10s`, `20s`, `40s`, `80s`, `160s`, up to `300s` (`max-attempts: 8`).
- **Terminal States**:
  - `SUCCEEDED`: Twirp moderation call accepted.
  - `ALREADY_ABSENT`: LiveKit returned `404` / not found (idempotent completion).
  - `DEAD_LETTER`: Exhausted `8` attempts (or unrecoverable/skipped config error).

### Monitoring & Recovering `DEAD_LETTER` Entries

Watch Render JSON logs for `"LiveKit outbox entry moved to DEAD_LETTER"` and monitor `jamsync_livekit_outbox_total{outcome="dead_letter"}`.

Inspect failed or stuck rows directly in **Neon SQL Editor** (or `psql`):

```sql
SELECT id, operation_type, room_code, participant_identity,
       status, attempt_count, max_attempts, last_error_code, updated_at
FROM livekit_moderation_outbox
WHERE status IN ('DEAD_LETTER', 'PENDING', 'PROCESSING')
ORDER BY updated_at DESC
LIMIT 50;
```

To requeue a `DEAD_LETTER` item after resolving the underlying LiveKit credential or outage issue:

```sql
UPDATE livekit_moderation_outbox
SET status = 'PENDING',
    attempt_count = 0,
    next_attempt_at = NOW(),
    locked_by = NULL,
    locked_until = NULL,
    completed_at = NULL
WHERE id = '<entry-uuid>'
  AND status = 'DEAD_LETTER';
```

*(Because `uk_livekit_outbox_active_op` enforces uniqueness on active `PENDING`/`PROCESSING` entries per `(operation_type, room_code, participant_identity)`, verify no newer active entry already exists before requeueing.)*

---

## 6. Render Free Tier & Managed Service Notes

- **Cold Starts & Scheduler Pause**: On Render's free tier, idle instances spin down after inactivity. The first request after sleep incurs container startup + Spring Boot boot latency (typically tens of seconds), and `@Scheduled` jobs (`RoomCleanupScheduler` every 15 minutes and `LiveKitModerationOutboxWorker` every 5 seconds) do not run while the instance is asleep. Pending outbox items and stale rooms catch up once the container wakes up.
- **Database Backups & Flyway**: Rely on Neon automated branching/point-in-time recovery before applying major future migrations. Never edit already-applied migrations (`V1`–`V3`); add `V4__...` for schema changes so Flyway checksums remain valid.

---

## 7. Production Checks & Incident Troubleshooting

### Production Health Verification

```bash
curl -sS https://jamsync-backend-23ze.onrender.com/actuator/health
curl -sS https://jamsync-backend-23ze.onrender.com/actuator/health/liveness
curl -sS https://jamsync-backend-23ze.onrender.com/actuator/health/readiness
```

### Local Docker Compose Checks

```bash
docker compose ps
curl -sS http://localhost:8080/actuator/health
curl -sS http://localhost:8080/actuator/health/liveness
curl -sS http://localhost:8080/actuator/health/readiness
curl -sS http://localhost:7880
docker compose logs --tail=50 backend | head -n 30
```

### Troubleshooting Playbook

| Symptom | Likely Cause | Diagnostic Action |
| :--- | :--- | :--- |
| **`/actuator/health/readiness` returns `503 DOWN` (`db`)** | Neon PostgreSQL outage, invalid `PGSSLMODE`, wrong credentials, or Hikari saturation | Check Render startup logs for `ProductionSecurityValidator` or Hikari timeout errors; verify Neon branch is active and `PGSSLMODE=require`. |
| **`presenceStore` `DOWN` / `jamsync.redis.up=0` / 500 on join or logout** | Upstash Redis unreachable, wrong password, or TLS mismatch | Confirm `SPRING_DATA_REDIS_SSL=true`, `REDISHOST`/`REDISPORT`/`REDISPASSWORD` match Upstash, and check Upstash quota/command limits. |
| **Container fails immediately on boot in `prod`** | `ProductionSecurityValidator` rejected missing/weak env var or Flyway schema mismatch | Inspect Render deploy logs for `IllegalStateException: Invalid production ...` or Flyway validation error. |
| **Users hear no audio / `Media Failed`** | LiveKit Cloud key/secret/URL mismatch, browser blocked autoplay, or non-Chrome tab-audio restriction | Verify `NEXT_PUBLIC_LIVEKIT_URL` equals `LIVEKIT_PUBLIC_URL` (`wss://...`), ensure host shared a Chrome/Edge tab with audio checked, and confirm listener clicked **Enable Audio Playback**. |
| **Room events or vibes stop updating (`Sync: failed`)** | `CORS_ALLOWED_ORIGINS` mismatch, expired/revoked JWT, or Render backend sleeping | Verify `CORS_ALLOWED_ORIGINS` exactly matches `https://jam-sync-sigma.vercel.app`, inspect `jamsync.websocket.auth.failures`, and verify `/actuator/health` responds `200`. |
| **Co-host demotion or kick does not cut LiveKit audio** | Outbox backlog, `DEAD_LETTER` entry, or Render sleeping before worker poll | Query `livekit_moderation_outbox` in Neon for `PENDING`/`DEAD_LETTER` rows and inspect Render logs for `LiveKitTwirpModerationService` HTTP errors. |
