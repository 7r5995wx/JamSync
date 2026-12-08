# JamSync Production Deployment Guide

This guide documents JamSync's live multi-cloud deployment architecture, environment configuration, Flyway database migrations, post-deploy verification, and rollback procedures.

---

## 1. Production Infrastructure Topology

| Service | Provider | Configuration Source | Live URL / Endpoint |
| :--- | :--- | :--- | :--- |
| **Frontend** | **Vercel** | `frontend/vercel.json`, Root Directory `frontend` | `https://jam-sync-sigma.vercel.app` |
| **Backend API & STOMP** | **Render** | `backend/Dockerfile`, Root Directory `backend`, `SPRING_PROFILES_ACTIVE=prod` | `https://jamsync-backend-23ze.onrender.com` |
| **PostgreSQL** | **Neon** | Flyway (`V1`–`V3`), `ddl-auto: validate`, TLS `sslmode=require` | Managed Neon connection (`PGHOST` / `SPRING_DATASOURCE_URL`) |
| **Redis** | **Upstash** | Lettuce + TLS (`SPRING_DATA_REDIS_SSL=true` or `rediss://`) | Managed Upstash Redis endpoint |
| **Audio Transport SFU** | **LiveKit Cloud** | WebRTC `wss://` + Twirp HTTPS moderation API | Managed LiveKit Cloud project (`wss://<project>.livekit.cloud`) |

> [!NOTE]
> **Repository Artifact Note**: `backend/railway.toml`, the `PGDATABASE:railway` fallback inside `backend/src/main/resources/application-prod.yml`, and older `docs/RAILWAY_*.md` guides reflect an earlier Railway hosting blueprint. Production currently runs on **Render + Neon + Upstash + Vercel + LiveKit Cloud**. Keep single-instance scaling (`1` backend instance) active on Render because `WebSocketConfig` uses an in-memory STOMP broker and `RateLimitingFilter` is instance-local.

---

## 2. Backend Deployment (Render)

### 2.1 Container & Runtime Configuration

Render builds the Spring Boot backend from **`backend/`** using [`backend/Dockerfile`](../backend/Dockerfile):
- **Builder stage**: `eclipse-temurin:21-jdk-alpine` compiles `./mvnw -B -DskipTests package`
- **Runtime stage**: `eclipse-temurin:21-jre-jammy`, non-root user `jamsync`, exposes `8080`, runs `java -XX:MaxRAMPercentage=75.0 -jar /app/app.jar`
- **Graceful shutdown**: `application.yml` configures `server.shutdown: graceful` with `20s` timeout and `server.port: ${PORT:${SERVER_PORT:8080}}`
- **Reverse proxy headers**: `application-prod.yml` enables `server.forward-headers-strategy: native` so `RateLimitingFilter` and logs respect proxy-forwarded client metadata (`X-Forwarded-For`).

### 2.2 Render Service Settings

- **Root Directory**: `backend`
- **Runtime / Environment**: Docker (`backend/Dockerfile`)
- **Health Check Path**: `/actuator/health`
- **Instance Count**: `1` (required until external STOMP relay and distributed rate limiting are introduced)
- **Active Profile**: `SPRING_PROFILES_ACTIVE=prod`

---

## 3. Frontend Deployment (Vercel)

[`frontend/vercel.json`](../frontend/vercel.json) configures Vercel:
- **Root Directory**: `frontend`
- **Framework**: `nextjs`
- **Install Command**: `npm ci`
- **Build Command**: `npm run build`
- **Node.js Version**: `26.x` (via `frontend/package.json`)

[`frontend/next.config.ts`](../frontend/next.config.ts) injects security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`) using `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` at build/runtime so the browser `connect-src` CSP permits only your configured backend and LiveKit origins.

> [!IMPORTANT]
> Because `NEXT_PUBLIC_*` environment variables are inlined into Next.js client bundles and CSP directives during `npm run build`, redeploy Vercel whenever `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, or `NEXT_PUBLIC_LIVEKIT_URL` changes.

---

## 4. Managed Data & Media Services

### 4.1 Neon PostgreSQL

- **Migrations**: Managed by Flyway on application startup (`backend/src/main/resources/db/migration/`):
  1. `V1__init_schema.sql`: Core schema (`users`, `listening_rooms`, `room_participants`, `room_invitations`, partial unique active participant indexes)
  2. `V2__performance_indexes.sql`: Query indexes for public rooms, participants, and cleanup scheduler
  3. `V3__livekit_moderation_outbox.sql`: `livekit_moderation_outbox` table and active-operation unique index (`uk_livekit_outbox_active_op`)
- **Hibernate Validation**: `application-prod.yml` sets `spring.jpa.hibernate.ddl-auto=validate` — startup aborts if migrations have not applied cleanly or schema drifts.
- **TLS Enforcement**: `ProductionSecurityValidator` rejects loopback hosts, `sslmode=disable`/`allow`/`prefer`, and omitted `sslmode` on external PostgreSQL hosts. Configure `PGSSLMODE=require` (or `sslmode=require` / `verify-full` in `SPRING_DATASOURCE_URL`).
- **Connection Pool Defaults (`application-prod.yml`)**: `DB_POOL_MAX_SIZE=10`, `DB_POOL_MIN_IDLE=2`, `DB_CONNECTION_TIMEOUT_MS=5000`, `DB_CONNECT_TIMEOUT_SECONDS=5`, `DB_SOCKET_TIMEOUT_SECONDS=15`.

### 4.2 Upstash Redis

- Used for live participant presence (`jamsync:room:presence:{roomId}`), active broadcast state (`jamsync:room:broadcast:{roomId}`), and logged-out JWT `jti` revocations (`jamsync:revoked-jwt:{jti}`).
- `application-prod.yml` sets `jamsync.redis.enabled=true` and `SPRING_DATA_REDIS_SSL=true`.
- `ProductionSecurityValidator` enforces non-empty authentication (`REDISPASSWORD` / `SPRING_DATA_REDIS_PASSWORD`) and TLS (`rediss://` or `spring.data.redis.ssl.enabled=true`).

### 4.3 LiveKit Cloud

- Create a LiveKit Cloud project and supply `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `wss://<project>.livekit.cloud` (`LIVEKIT_PUBLIC_URL` and `LIVEKIT_URL`).
- `ProductionSecurityValidator` requires `wss://` for `LIVEKIT_PUBLIC_URL` (and `wss://` or `https://` for `LIVEKIT_URL`) and rejects development defaults (`devkey`) or secrets under 32 bytes.
- LiveKit Cloud includes managed ICE/TURN infrastructure; leave `JAMSYNC_TURN_URL` unset in Render unless operating a separate custom TURN service.

---

## 5. Production Environment Variable Checklist

Never commit credential values or place server secrets (`JWT_SECRET`, `LIVEKIT_API_SECRET`, database/Redis passwords) into Vercel `NEXT_PUBLIC_*` variables.

### Backend (Render Environment Variables)

| Variable | Required | Value / Guidance |
| :--- | :---: | :--- |
| `SPRING_PROFILES_ACTIVE` | Yes | `prod` |
| `SPRING_DATASOURCE_URL` | Yes* | `jdbc:postgresql://<neon-host>:5432/<db>?sslmode=require` *(or provide `PGHOST`, `PGPORT`, `PGDATABASE`, `PGSSLMODE=require`)* |
| `SPRING_DATASOURCE_USERNAME` / `PGUSER` | Yes | Neon database role username |
| `SPRING_DATASOURCE_PASSWORD` / `PGPASSWORD` | Yes | Neon database password |
| `SPRING_DATA_REDIS_HOST` / `REDISHOST` | Yes | Upstash Redis hostname |
| `SPRING_DATA_REDIS_PORT` / `REDISPORT` | Yes | Upstash TLS port (`6379`) |
| `SPRING_DATA_REDIS_USERNAME` / `REDISUSER` | Recommended | `default` |
| `SPRING_DATA_REDIS_PASSWORD` / `REDISPASSWORD` | Yes | Upstash Redis password / token |
| `SPRING_DATA_REDIS_SSL` | Yes | `true` (unless configuring `SPRING_DATA_REDIS_URL=rediss://...`) |
| `JWT_SECRET` | Yes | Cryptographically random secret, >= 32 bytes |
| `LIVEKIT_URL` | Yes | `wss://<project>.livekit.cloud` (or `https://<project>.livekit.cloud` for server Twirp calls; `LiveKitTwirpModerationService` normalizes `wss://` to `https://`) |
| `LIVEKIT_PUBLIC_URL` | Yes | `wss://<project>.livekit.cloud` |
| `LIVEKIT_API_KEY` | Yes | LiveKit Cloud API key |
| `LIVEKIT_API_SECRET` | Yes | LiveKit Cloud API secret (>= 32 bytes) |
| `LIVEKIT_TOKEN_TTL_SECONDS` | Optional | Default `300` (5 minutes) |
| `LIVEKIT_HEALTH_PROBE_ENABLED` | Optional | Default `true` in `prod` |
| `CORS_ALLOWED_ORIGINS` | Yes | `https://jam-sync-sigma.vercel.app` |
| `FRONTEND_BASE_URL` | Yes | `https://jam-sync-sigma.vercel.app` |
| `JAMSYNC_STUN_URL` | Optional | Override default Google STUN if needed |

### Frontend (Vercel Environment Variables)

| Variable | Required | Value / Guidance |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_API_URL` | Yes | `https://jamsync-backend-23ze.onrender.com` |
| `NEXT_PUBLIC_WS_URL` | Recommended | `https://jamsync-backend-23ze.onrender.com/ws` |
| `NEXT_PUBLIC_LIVEKIT_URL` | Yes | `wss://<project>.livekit.cloud` |
| `NEXT_CSP_REPORT_ONLY` | Optional | `false` or unset in production (enforce CSP) |

---

## 6. Post-Deployment Verification Checklist

Run these non-destructive checks after every Render or Vercel release:

1. **Backend Health & Readiness**:
   ```bash
   curl -fsS https://jamsync-backend-23ze.onrender.com/actuator/health
   curl -fsS https://jamsync-backend-23ze.onrender.com/actuator/health/readiness
   ```
   Both must return HTTP `200` with `{"status":"UP"}` (note: first request after Render Free idle sleep may take tens of seconds due to cold start).
2. **CORS & Security Headers Check**:
   - Confirm preflight `OPTIONS` from `https://jam-sync-sigma.vercel.app` to `/api/v1/rooms/public` returns `Access-Control-Allow-Origin: https://jam-sync-sigma.vercel.app`.
   - Confirm `https://jam-sync-sigma.vercel.app` returns `Content-Security-Policy` including Render API/WSS origins and LiveKit Cloud WSS origin in `connect-src`.
3. **End-to-End Functional Smoke Test**:
   - Open `https://jam-sync-sigma.vercel.app` in Desktop Chrome.
   - Sign in or register -> Create Room -> **Start Listening Party** -> verify WebSocket sync stays `connected` -> **Share Browser Tab Audio** -> verify LiveKit audio publishes cleanly -> open invite link in a second Incognito Chrome window -> click **Enable Audio Playback** -> verify real-time audio and vibe events -> test co-host demotion / kick / **End Party** to confirm moderation enforcement.

---

## 7. Rollback & Migration Safety Notes

- **Flyway Forward-Only Discipline**: Never edit `V1__init_schema.sql`, `V2__performance_indexes.sql`, or `V3__livekit_moderation_outbox.sql` after they have run against Neon, because Flyway checksum validation will halt startup (`validate-on-migrate: true`). Always resolve schema changes via a new versioned migration (`V4__...`).
- **Application Rollback**:
  - **Vercel**: Promote the previous passing deployment directly from the Vercel Deployments dashboard.
  - **Render**: Roll back to the prior commit/build in Render only if its code remains compatible with the already-applied Neon Flyway schema (`V3` is additive — `livekit_moderation_outbox` is an independent table — so rolling back application code without dropping `V3` remains non-breaking because Hibernate `validate` does not fail on unmapped extra tables).
- **Render Cold-Start Behavior**: On Render's free tier, idle instances spin down, causing cold starts on initial requests and pausing `@Scheduled` workers (`LiveKitModerationOutboxWorker`, `RoomCleanupScheduler`) while sleeping. Any pending outbox items or stale rooms are processed once the service wakes up and receives requests.
