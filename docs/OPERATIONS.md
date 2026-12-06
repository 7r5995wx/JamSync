# JamSync Operations & Observability Guide

This guide documents health checks, metrics, structured logging, correlation IDs, and failure troubleshooting for **JamSync Backend** (Spring Boot), **PostgreSQL**, **Redis**, **STOMP WebSockets**, **LiveKit SFU**, and **Coturn**.

---

## 1. Actuator Endpoints & Access Policy

| Endpoint | Access | Purpose |
| :--- | :--- | :--- |
| `GET /actuator/health` | Public (`{"status":"UP"}` only); `ROLE_ADMIN` sees full `components` | Aggregate service status |
| `GET /actuator/health/liveness` | Public (`{"status":"UP"}` only) | Kubernetes/Railway process liveness (`livenessState`, `ping` only) |
| `GET /actuator/health/readiness` | Public (`{"status":"UP"}` only) | Traffic readiness (`readinessState`, `db`, `presenceStore`, `configuration`) |
| `GET /actuator/info` | **Private (`ROLE_ADMIN` only)** | Build/service info |
| `GET /actuator/metrics` & `/actuator/metrics/{name}` | **Private (`ROLE_ADMIN` only)** | Micrometer metric inspection |
| `GET /actuator/prometheus` | **Private (`ROLE_ADMIN` only)** | Prometheus text exposition format |

Never expose `/actuator/metrics`, `/actuator/prometheus`, `/actuator/info`, or `show-details: always` publicly. Unauthenticated callers receive only top-level `status` on `/actuator/health*` without revealing database, Redis, or LiveKit internals.

---

## 2. Health vs. Readiness Semantics

- **Liveness (`/actuator/health/liveness`)** includes `livenessState` and `ping` only. A transient Redis, PostgreSQL, or LiveKit blip does **not** fail liveness or trigger container restart loops.
- **Readiness (`/actuator/health/readiness`)** includes `readinessState`, `db` (PostgreSQL/HikariCP), `presenceStore` (Redis `PING` when `jamsync.redis.enabled=true`), and `configuration` (required JWT/CORS/LiveKit configuration validation).
- **LiveKit (`livekit` health indicator)** validates configured URL/key/secret/STUN parameters and, when `LIVEKIT_HEALTH_PROBE_ENABLED=true` (enabled by default in Docker Compose), performs a 1.2s HTTP probe against `LIVEKIT_URL`. Transient SFU reachability failure marks `livekit` as `DEGRADED` (`reachable: false`) rather than killing the Spring Boot container.

---

## 3. Structured Logging & Correlation IDs

### Profiles & Output Format
- **`dev` / `test`**: Human-readable console logs including `[req=<requestId> corr=<correlationId> user=<userId> room=<roomCode>]`.
- **`docker` / `prod`**: Single-line JSON formatted by `JamSyncStructuredLogFormatter`:
  - `timestamp` (UTC ISO-8601), `level`, `service` (`jamsync-backend`), `environment`, `logger`, `thread`, `message`
  - Request MDC fields (when present): `requestId`, `correlationId`, `httpMethod`, `httpPath`, `httpStatus`, `durationMs`, `userId`, `roomCode`
  - Exception details (when thrown): `exception.type`, `exception.message`

### Correlation ID Flow
1. Incoming `X-Correlation-Id` and `X-Request-Id` headers are validated against `^[A-Za-z0-9._-]{1,64}$`. Invalid or injected headers (newlines, spaces, >64 chars) are rejected, counted via `jamsync.correlation.invalid`, and replaced with generated UUIDs.
2. Both `X-Request-Id` and `X-Correlation-Id` are returned in HTTP response headers (exposed via CORS `Access-Control-Expose-Headers`) and included in JSON `ErrorResponse.correlationId`.
3. The Next.js API client (`frontend/src/lib/api.ts`) attaches `X-Correlation-Id` per request and displays `(Ref: <correlationId>)` on room/studio failures for fast log lookup.
4. `ObservabilityContext.MdcTaskDecorator` and `RoomEventPublisher` propagate MDC correlation context across async tasks and post-commit transaction hooks.
5. `SensitiveDataRedactor` strips control characters and redacts `Bearer` tokens, raw JWTs, passwords, LiveKit secrets, TURN credentials, and invitation tokens before formatting.

---

## 4. Key Micrometer / Prometheus Metrics

All JamSync custom metrics use bounded tags only (never `userId`, `roomCode`, or tokens).

### Application & JVM
- `http.server.requests` (built-in count, latency histogram, status/method/uri tags)
- `jamsync.http.errors` (`status_family=4xx|5xx`)
- `jamsync.correlation.invalid`
- `jvm.memory.used`, `jvm.threads.live`, `jvm.gc.pause` (built-in Micrometer JVM binders)

### Database & Redis
- `hikaricp.connections.active`, `hikaricp.connections.idle`, `hikaricp.connections.pending`, `hikaricp.connections.acquire`, `hikaricp.connections.timeout`
- `jamsync.db.failures` (`operation`)
- `jamsync.redis.up` (`1` = up, `0` = down)
- `jamsync.redis.operations` (`operation`, `outcome=success|failure`)

### JamSync Business & Real-Time
- `jamsync.rooms.active` (gauge: `CREATED` + `ACTIVE` rooms)
- `jamsync.participants.active` (gauge: active participants with `leftAt IS NULL`)
- `jamsync.broadcasts.active` (gauge: active audio broadcasts)
- `jamsync.rooms.created` (`visibility=PUBLIC|PRIVATE`)
- `jamsync.rooms.ended` (`reason=host_ended|stale_cleanup`)
- `jamsync.rooms.join.failures` (`reason=not_found|ended|locked|full|private_forbidden|kicked|invalid_invitation`)
- `jamsync.broadcasts.events` (`action=start|stop|auto_stop`)
- `jamsync.livekit.tokens` (`role=HOST|CO_HOST|LISTENER`, `outcome=success|failure`) & `jamsync.livekit.token.duration`
- `jamsync.websocket.connections.active` (gauge) & `jamsync.websocket.connections` (`event=connected|disconnected`)
- `jamsync.websocket.auth.failures` (`command=CONNECT|SUBSCRIBE|SEND`, `reason=...`)
- `jamsync.websocket.events.published` (`outcome=success|failure`)
- `jamsync.cleanup.runs`, `jamsync.cleanup.invitations.removed`, `jamsync.cleanup.rooms.closed`

---

## 5. Safe Operational Checks & Troubleshooting

### Local Docker Compose Checks
```bash
docker compose ps
curl -sS http://localhost:8080/actuator/health
curl -sS http://localhost:8080/actuator/health/liveness
curl -sS http://localhost:8080/actuator/health/readiness
curl -sS http://localhost:7880
docker compose logs --tail=50 backend | head -n 30
```

### Troubleshooting Common Failures
- **PostgreSQL / Readiness `DOWN` (`db`)**:
  - Check `jamsync-postgres` health (`docker compose logs postgres`) or Railway PostgreSQL `PGHOST`/`PGPORT`/`PGDATABASE` env vars.
  - Look for `jamsync.db.failures` or `hikaricp.connections.pending > 0` indicating pool saturation.
- **Redis Failures (`presenceStore` `DOWN`, `jamsync.redis.up=0`, logout/join errors)**:
  - Check `jamsync-redis` connectivity (`docker exec jamsync-redis redis-cli ping`) or Railway `REDISHOST`/`REDISPORT`/`REDISPASSWORD`/`SPRING_DATA_REDIS_SSL`.
  - Search structured logs for `Redis unavailable` or `Redis failure` with the `correlationId` shown in the UI.
- **LiveKit Connectivity (`Media Failed` / `livekit` `DEGRADED`)**:
  - Verify `LIVEKIT_PUBLIC_URL` (`ws://localhost:7880` locally, `wss://<project>.livekit.cloud` in prod) matches browser reachability and `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` match [infra/livekit/livekit.yaml](file:///Users/vishalkumar/Desktop/Projects/JamSync/infra/livekit/livekit.yaml).
  - Verify UDP media ports (`50000-50100/udp`) and Coturn (`3478/tcp+udp`, `49152-49252/udp`) are reachable when testing across NAT.
- **WebSocket Sync Failures (`Sync: failed`)**:
  - Check `jamsync.websocket.auth.failures` for expired/revoked JWTs or private room access rejections (`SUBSCRIBE`/`SEND` denied).
  - Confirm `CORS_ALLOWED_ORIGINS` includes the exact frontend origin so SockJS/STOMP handshakes succeed.
