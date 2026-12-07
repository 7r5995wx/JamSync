# JamSync Production Service Integration Blueprint

This document defines JamSync's complete end-to-end production service integration architecture spanning **Vercel (Next.js)**, **Railway (Spring Boot)**, **Railway PostgreSQL**, **Railway Redis**, and **LiveKit Cloud**, alongside verified local integration contracts and remaining manual cloud provisioning steps.

> [!IMPORTANT]
> **Preparation Only (Local Validation Completed; Cloud Not Yet Provisioned)**: No domains have been purchased, no Vercel, Railway, PostgreSQL, Redis, or LiveKit Cloud projects have been provisioned, and no paid subscriptions or public deployments have been started. All production URLs and credentials below use placeholders until cloud provisioning is explicitly approved.

---

## 1. Architecture & Service Responsibilities

| Service | Platform | Responsibility | Scaling & Exposure |
| :--- | :--- | :--- | :--- |
| **`jamsync`** (`frontend/`) | **Vercel** (Next.js 15) | UI rendering, browser tab `getDisplayMedia()` audio capture, `livekit-client` playback, SockJS/STOMP client, REST client | Auto-scaled static/edge + SSR; public HTTPS (`https://<your-vercel-domain>`) |
| **`jamsync-backend`** (`backend/`) | **Railway** (Java 21 / Spring Boot 4.1) | Auth/JWT + guest sessions, role-based room lifecycle, invite URL generation, LiveKit token minting, STOMP/WebSocket signaling | **Single replica (`numReplicas = 1`)** *(required until external STOMP relay + Redis rate limiting replace in-memory broker/counters)*; public HTTPS/WSS (`https://<railway-backend>.up.railway.app`) |
| **`jamsync-postgres`** | **Railway PostgreSQL 16** | Durable system of record (`users`, `listening_rooms`, `room_participants`, `room_invitations`) + Flyway migrations (`V1`, `V2`) | Private WireGuard mesh only (`postgres.railway.internal:5432`); persistent Railway Volume |
| **`jamsync-redis`** | **Railway Redis 7** | Security-critical JWT revocation keys (`jamsync:revoked-jwt:*`) + live room presence & broadcast metadata (`12h` TTL) | Private WireGuard mesh only (`redis.railway.internal:6379`); persistent Volume + AOF + `noeviction` |
| **LiveKit SFU Project** | **LiveKit Cloud** | WebRTC Selective Forwarding Unit + global Edge ICE/TURN media transport (stereo Opus audio directly between browsers) | Managed cloud (`wss://<your-project>.livekit.cloud`); zero audio routed through Railway or Vercel |

---

## 2. Service Dependency Diagram

```mermaid
flowchart TB
  Browser["Browser (Chrome / Edge)\ngetDisplayMedia() Tab Audio + <audio> Playback"]
  Vercel["Vercel: Next.js Frontend\nhttps://<your-vercel-domain>"]
  RailwayBE["Railway: jamsync-backend (1 replica)\nhttps://<railway-backend>.up.railway.app"]
  RailwayPG["Railway: jamsync-postgres\npostgres.railway.internal:5432"]
  RailwayRD["Railway: jamsync-redis\nredis.railway.internal:6379"]
  LiveKit["LiveKit Cloud SFU + Managed TURN\nwss://<your-project>.livekit.cloud"]

  Browser -- "1. HTTPS page & CSP/HSTS headers" --> Vercel
  Browser -- "2. HTTPS REST (Bearer JWT, X-Correlation-Id)\nCORS allowCredentials=false" --> RailwayBE
  Browser -- "3. SockJS/WSS STOMP (/ws, /ws-native)\nJWT on CONNECT" --> RailwayBE
  Browser <-- "4. Direct WebRTC Stereo Audio + Managed ICE/TURN" --> LiveKit
  RailwayBE -- "5. HikariCP + Flyway + SSL JDBC\n(WireGuard internal)" --> RailwayPG
  RailwayBE -- "6. Lettuce RESP + Auth + Revocation\n(WireGuard internal)" --> RailwayRD
  RailwayBE -. "7. Mint HS256 room tokens & HTTP health probe" .-> LiveKit
```

---

## 3. Frontend / Backend Communication Flow

1. **API & WS Endpoint Resolution**:
   - Build-time `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` are embedded during Vercel `next build`.
   - On HTTPS pages, [api.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/api.ts), [ws.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/ws.ts), and [livekit.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/livekit.ts) refuse missing/insecure `http://` or `ws://` defaults (`http://localhost:8080`, `ws://localhost:7880`) so production builds never silently fall back to localhost.
2. **Authentication, Revocation & Error Correlation**:
   - Authenticated REST calls attach `Authorization: Bearer <token>` and `X-Correlation-Id`. Responses expose `X-Correlation-Id` and `X-Request-Id` (`formatClientError` formats `(Ref: <id>)` cleanly across studio and join pages).
   - Authenticated requests receiving `401 UNAUTHORIZED` (expired/revoked JWT) clear stale local session credentials cleanly (`clearAuthSession()`).
   - Backend CORS ([SecurityConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/SecurityConfig.java)) enforces exact origin allowlists (`allowCredentials=false` on `/**` REST; `allowCredentials=true` strictly on `/ws/**` for `sockjs-client` cross-origin `/ws/info` probes).
3. **WebSocket Reconnect & Room State Sync**:
   - STOMP client ([ws.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/ws.ts)) sends `Bearer <token>` in `CONNECT` headers, uses `connectionSeq` race guards, halts reconnect loops on STOMP auth rejections, and triggers `refreshRoom()` cleanly upon reconnecting after transient network drops ([rooms/[roomCode]/page.tsx](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/app/rooms/[roomCode]/page.tsx)).
4. **Invitation Links**:
   - Backend builds invitation URLs (`FRONTEND_BASE_URL/join/{token}`) via [RoomMapper.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/room/mapper/RoomMapper.java), avoiding host-header spoofing.

---

## 4. Database Connection Flow (`jamsync-backend` → `jamsync-postgres`)

- **Configuration ([application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml))**:
  - Builds `jdbc:postgresql://${PGHOST:}:${PGPORT:5432}/${PGDATABASE:railway}?sslmode=${PGSSLMODE:prefer}` using Railway Reference Variables (`${{jamsync-postgres.PG*}}`).
  - Uses `jamsync-hikari` (`maximum-pool-size=10`, `minimum-idle=2`, `connection-timeout=5000ms`, `validation-timeout=3000ms`, `connectTimeout=5s`, `socketTimeout=15s`).
  - **Flyway + JPA**: Executes `V1__init_schema.sql` and `V2__performance_indexes.sql` safely with `validate-on-migrate=true`, followed by Hibernate `ddl-auto: validate`. Never edits or deletes prior Flyway migrations.
- **Startup, Outage & Shutdown**:
  - [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java) aborts `prod` startup immediately if `PGHOST` is blank or loopback.
  - Database outages map to HTTP `503 SERVICE_UNAVAILABLE` (`DataAccessException` / `CannotCreateTransactionException` in `GlobalExceptionHandler`), flipping `/actuator/health/readiness` (`db`) to `503 DOWN` while keeping `/actuator/health/liveness` (`200 UP`).
  - `server.shutdown: graceful` (`20s` timeout) drains active requests and closes HikariCP cleanly on container replacement.

---

## 5. Redis Connection & Persistence Requirements (`jamsync-backend` → `jamsync-redis`)

- **Configuration**:
  - Wires `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` via Railway Reference Variables (`${{jamsync-redis.*}}`), with Lettuce timeouts (`timeout=3s`, `connect-timeout=3s`, `shutdown-timeout=200ms`).
  - `SPRING_DATA_REDIS_SSL` defaults to `false` inside Railway's WireGuard-encrypted private mesh (set `true` only if migrating to an external `rediss://` endpoint).
- **State, TTLs & Fail-Closed Auth**:
  - `jamsync:room:presence:<roomId>` (`Hash`, 12h TTL) and `jamsync:room:broadcast:<roomId>` (`Hash`, 12h TTL) hold live session state.
  - `jamsync:revoked-jwt:<jti>` (`String`, token remaining TTL) enforces logout revocation across both REST (`JwtAuthenticationFilter`) and STOMP (`WebSocketAuthChannelInterceptor`).
  - If Redis becomes unreachable, `JwtTokenProvider.parseAndValidate()` **fails closed** (returns empty -> HTTP `401` / STOMP `Unauthorized`), `PresenceStoreHealthIndicator` flips `/actuator/health/readiness` (`presenceStore`) to `503 DOWN`, and `liveness` remains `200 UP` until Redis recovers.
- **Required Railway Redis Persistence & Eviction Settings**:
  - Mount a persistent **Railway Volume** at `/data` and retain AOF (`--appendonly yes`).
  - Set/confirm `maxmemory-policy noeviction` (never `allkeys-lru`), because silent eviction of `jamsync:revoked-jwt:*` would permit logged-out JWTs prior to expiry. Enable Railway Volume Backups on eligible paid plans.
  - Maintain **`numReplicas = 1`** in [railway.toml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/railway.toml) while Spring's simple STOMP broker and `RateLimitingFilter` remain in-memory.

---

## 6. LiveKit Cloud Token & Audio Flow

1. Host creates & starts listening room (`POST /api/v1/rooms`, `POST /api/v1/rooms/{code}/start`).
2. Participant requests media token (`POST /api/v1/streaming/rooms/{code}/token`) after room membership verification.
3. Spring Boot (`LiveKitTokenService` + `LiveKitStreamingProvider`) mints an HS256 LiveKit JWT scoped strictly to `roomCode`, `participantId` identity, `tokenTtlSeconds` (`14400s`), `canSubscribe=true`, `canPublish=true` (for `HOST` / `CO_HOST`, with `roomAdmin=true` for `HOST` only), or `canPublish=false` (for `LISTENER`), alongside normalized `wss://<your-project>.livekit.cloud` and empty `iceServers` (`connectOptions` omitted so LiveKit Cloud handles global edge ICE/TURN automatically).
4. Host captures browser tab audio via `getDisplayMedia()` (with zero microphone fallback) and publishes directly to LiveKit Cloud (`Track.Source.ScreenShareAudio`, stereo 48kHz Opus).
5. Listeners subscribe directly from LiveKit Cloud and render `<audio>.srcObject` (`AudioListenerDeck`). Spring Boot never handles WebRTC media packets.
6. LiveKit credentials (`LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) remain strictly inside Railway; [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java) rejects dev defaults, `ws://` / loopback LiveKit URLs, and loopback `JAMSYNC_TURN_URL` / `JAMSYNC_STUN_URL` in `prod`.

---

## 7. Complete Environment-Variable Matrix

### Frontend (`Vercel`)

| Variable | Consumed By | Required | Evaluated | Local Dev / Compose | Production Value (Placeholder) | Sensitive |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| `NEXT_PUBLIC_API_URL` | Vercel (`frontend`) | **Yes** | Build time | `http://localhost:8080` | `https://<railway-backend>.up.railway.app` | No |
| `NEXT_PUBLIC_WS_URL` | Vercel (`frontend`) | Recommended | Build time | `http://localhost:8080/ws` | `https://<railway-backend>.up.railway.app/ws` | No |
| `NEXT_PUBLIC_LIVEKIT_URL` | Vercel (`frontend`) | Recommended | Build time | `ws://localhost:7880` | `wss://<your-project>.livekit.cloud` | No |
| `NEXT_CSP_REPORT_ONLY` | Vercel (`next.config.ts`) | Optional | Build/Headers time | `false` | `false` (`true` temporarily for staging CSP audit) | No |

### Backend (`Railway jamsync-backend`)

| Variable | Consumed By | Required | Evaluated | Local Dev / Compose | Production Value (Placeholder) | Sensitive |
| :--- | :--- | :---: | :--- | :--- | :--- | :---: |
| `SPRING_PROFILES_ACTIVE` | Railway (`backend`) | **Yes** | Runtime | `dev` / `docker` | `prod` | No |
| `PORT` | Railway (`backend`) | Auto | Runtime | `8080` | Injected by Railway (`server.port`) | No |
| `PGHOST` | Railway (`backend`) | **Yes** | Runtime | `localhost` / `postgres` | `${{jamsync-postgres.PGHOST}}` | No |
| `PGPORT` | Railway (`backend`) | **Yes** | Runtime | `5432` | `${{jamsync-postgres.PGPORT}}` | No |
| `PGDATABASE` | Railway (`backend`) | **Yes** | Runtime | `jamsync` | `${{jamsync-postgres.PGDATABASE}}` | No |
| `PGUSER` | Railway (`backend`) | **Yes** | Runtime | `jamsync` | `${{jamsync-postgres.PGUSER}}` | **Yes** |
| `PGPASSWORD` | Railway (`backend`) | **Yes** | Runtime | `jamsync_dev_password` | `${{jamsync-postgres.PGPASSWORD}}` | **Yes** |
| `PGSSLMODE` | Railway (`backend`) | Optional | Runtime | `prefer` | `prefer` (or `require`) | No |
| `REDISHOST` | Railway (`backend`) | **Yes** | Runtime | `localhost` / `redis` | `${{jamsync-redis.REDISHOST}}` | No |
| `REDISPORT` | Railway (`backend`) | **Yes** | Runtime | `6379` | `${{jamsync-redis.REDISPORT}}` | No |
| `REDISUSER` | Railway (`backend`) | **Yes** | Runtime | `default` | `${{jamsync-redis.REDISUSER}}` | No |
| `REDISPASSWORD` | Railway (`backend`) | **Yes** | Runtime | *(optional locally)* | `${{jamsync-redis.REDISPASSWORD}}` | **Yes** |
| `SPRING_DATA_REDIS_SSL` | Railway (`backend`) | Optional | Runtime | `false` | `false` (WireGuard internal mesh; `true` for external `rediss://`) | No |
| `JWT_SECRET` | Railway (`backend`) | **Yes** | Runtime | Dev string (32B+) | Random secret `>= 32` bytes (stored in Railway only) | **Yes** |
| `CORS_ALLOWED_ORIGINS` | Railway (`backend`) | **Yes** | Runtime | `http://localhost:3000,http://127.0.0.1:3000` | `https://<your-vercel-domain>` *(comma-separated exact origins, no `*`)* | No |
| `FRONTEND_BASE_URL` | Railway (`backend`) | **Yes** | Runtime | `http://localhost:3000` | `https://<your-vercel-domain>` *(no trailing `/`)* | No |
| `LIVEKIT_URL` | Railway (`backend`) | **Yes** *(or `LIVEKIT_PUBLIC_URL`)* | Runtime | `ws://localhost:7880` / `ws://livekit:7880` | `wss://<your-project>.livekit.cloud` | No |
| `LIVEKIT_API_KEY` | Railway (`backend`) | **Yes** | Runtime | `devkey` | `<livekit-cloud-api-key>` | **Yes** |
| `LIVEKIT_API_SECRET` | Railway (`backend`) | **Yes** | Runtime | Local 32B+ secret | `<livekit-cloud-api-secret>` *(never put in Vercel)* | **Yes** |

Leave `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, and `JAMSYNC_TURN_PASSWORD` unset on Railway `prod`. Both `application-prod.yml` and `.env.example` contain placeholders only—never real secrets.

---

## 8. Recommended Cloud Deployment Order

1. **Push Approved Code**: Push local `main` commits to `origin/main` (`git push origin main`) and confirm `.github/workflows/ci.yml` passes cleanly.
2. **LiveKit Cloud**: Create LiveKit Cloud project (`Build` or paid), obtain `wss://<project>.livekit.cloud`, API Key, and API Secret ([LIVEKIT_CLOUD.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/LIVEKIT_CLOUD.md)).
3. **Railway Infrastructure**: Create project `JamSync`, provision private `jamsync-postgres` (PostgreSQL 16 + Volume) and private `jamsync-redis` (Redis 7 + Volume `/data`, AOF, `noeviction`) ([RAILWAY_POSTGRESQL.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_POSTGRESQL.md), [RAILWAY_REDIS.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_REDIS.md)).
4. **Railway Backend (`jamsync-backend`)**: Deploy `backend/` using temporary placeholder/expected Vercel origin initially or update right after Step 5, generate `https://<railway-backend>.up.railway.app`, and verify `/actuator/health` + `/actuator/health/readiness` return `200 UP` ([RAILWAY_BACKEND_DEPLOYMENT.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_BACKEND_DEPLOYMENT.md)).
5. **Vercel Frontend (`jamsync`)**: Import `7r5995wx/JamSync` with Root Directory `frontend/`, set `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` under Production, trigger build, and note `https://<your-vercel-domain>` ([VERCEL_DEPLOYMENT.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/VERCEL_DEPLOYMENT.md)).
6. **Bind Final Origins**: Set `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL` on Railway to the exact live `https://<your-vercel-domain>` origin (no trailing `/`, no `*`), wait for Railway rolling restart (`numReplicas = 1`), and verify CSP/CORS/STOMP/LiveKit smoke checks ([PRODUCTION_NETWORKING.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_NETWORKING.md)).

---

## 9. Health Check & Contract Verification

- **`GET /actuator/health`**: Public Railway health check (`healthcheckPath = "/actuator/health"`); returns `{"groups":["liveness","readiness"],"status":"UP"}` without component internals.
- **`GET /actuator/health/liveness`**: `livenessState,ping` only (prevents restart loops during transient dependency outages).
- **`GET /actuator/health/readiness`**: Requires `readinessState`, `db` (PostgreSQL/HikariCP), `presenceStore` (Redis `PING`), and `configuration` (JWT, CORS, LiveKit config).
- **`GET /actuator/metrics` & `/actuator/prometheus`**: Require `ROLE_ADMIN` bearer token.

---

## 10. Local Validation vs. Untested Live Cloud Matrix

| Area | Tested Locally (Before Provisioning) | Requires Live Cloud Provisioning (Not Yet Run) |
| :--- | :--- | :--- |
| PostgreSQL 16 + Flyway + Hikari | Tested via `PostgresTestcontainersIT` & Compose | First boot on managed Railway Postgres + Volume snapshot test |
| Redis 7 + ACL + Revocation + Outage | Tested via `RedisTestcontainersIT` & Compose | Live Railway private IPv6 WireGuard mesh + `/data` Volume `noeviction` verification |
| Spring Boot `prod` Config | Verified `application-prod.yml` placeholders & `ProductionSecurityValidator` | Live boot in Railway container with `${{...}}` references |
| LiveKit Token + SFU Audio | Verified token claims & two-browser Chrome `getDisplayMedia()` E2E via Compose LiveKit+Coturn | Real browser audio + managed ICE/TURN against `wss://<project>.livekit.cloud` |
| Vercel + CORS + CSP + WSS | Verified `next build`, unit CSP/URL guards, MockMvc CORS/HSTS/WS origin checks | Real cross-origin Chrome session across Vercel HTTPS ↔ Railway HTTPS/WSS ↔ LiveKit Cloud |

---

## 11. Troubleshooting Quick Reference

- **Railway startup aborted (`Invalid production ...`)**: Inspect deploy logs; `ProductionSecurityValidator` caught missing/loopback `PGHOST`, `REDISHOST`, `REDISPASSWORD`, `CORS_ALLOWED_ORIGINS`, `FRONTEND_BASE_URL`, `LIVEKIT_PUBLIC_URL`, `JWT_SECRET`, or dev keys.
- **Readiness returns `503` while Liveness returns `200`**: Database (`db`) or Redis (`presenceStore`) unreachable or misconfigured (`WRONGPASS` / `NOAUTH`); check Private Networking and reference variables.
- **Frontend throws `Missing NEXT_PUBLIC_API_URL` or CSP block**: `NEXT_PUBLIC_*` variables were missing at `next build` time; update Vercel Production env vars and trigger a fresh build.
- **CORS / SockJS handshake rejected (`403`)**: Verify `CORS_ALLOWED_ORIGINS` matches exact Vercel `https://` origin without trailing `/` or wildcard `*`.

---

## 12. Remaining Manual Provisioning Steps

1. Approve git push (`git push origin main`).
2. Approve LiveKit Cloud account/project creation and copy credentials cleanly to Railway.
3. Approve Railway plan + provisioning of PostgreSQL, Redis, and `jamsync-backend`.
4. Approve Vercel plan + project creation for `frontend/` with Production `NEXT_PUBLIC_*` vars.
5. Update Railway `CORS_ALLOWED_ORIGINS` / `FRONTEND_BASE_URL` with Vercel domain and proceed to **Milestone 28/32 — Production Smoke Testing**.
