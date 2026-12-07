# JamSync Railway Deployment Architecture & Runbook

This guide covers the **JamSync** backend deployment architecture on **Railway** alongside **Vercel** (frontend) and **LiveKit Cloud** (WebRTC SFU). It serves as the architectural overview alongside:
- [docs/RAILWAY_POSTGRESQL.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_POSTGRESQL.md)
- [docs/RAILWAY_REDIS.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_REDIS.md)
- [docs/RAILWAY_BACKEND_DEPLOYMENT.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_BACKEND_DEPLOYMENT.md)
- [docs/VERCEL_DEPLOYMENT.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/VERCEL_DEPLOYMENT.md) *(Next.js frontend hosted separately on Vercel; provides `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL`)*
- [docs/PRODUCTION_NETWORKING.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_NETWORKING.md) *(Domain mapping, HTTPS/HSTS, CORS, STOMP/WebSocket security, CSP, and env matrix)*
- [docs/PRODUCTION_INTEGRATION.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_INTEGRATION.md) *(Cross-service contracts, startup validation, deployment order, and local-vs-cloud boundary)*

> [!IMPORTANT]
> Local validation only has been performed. No Railway project, database, Redis instance, or public domain has been provisioned or deployed without explicit approval.

---

## 1. Architecture Overview

JamSync keeps its existing web-only stack cleanly separated across specialized managed platforms:
- **Vercel**: Hosts `frontend/` (Next.js App Router). Communicates with `jamsync-backend` over HTTPS/WSS (`POST`/`GET`, SockJS/STOMP) and directly with LiveKit Cloud over WebRTC/WSS.
- **Railway (`JamSync` project)**: Hosts `jamsync-backend` (Java 21 / Spring Boot), `jamsync-postgres` (PostgreSQL 16), and `jamsync-redis` (Redis 7).
- **LiveKit Cloud**: External WebRTC Selective Forwarding Unit (`wss://<project>.livekit.cloud`) handling all real-time browser-tab audio media directly between browsers. Audio packets never traverse Spring Boot.

---

## 2. Railway Project and Service Structure

| Service Name | Role | Source / Template | Public Exposure | Replicas |
| :--- | :--- | :--- | :--- | :---: |
| `jamsync-backend` | Java 21 Spring Boot REST + STOMP API | GitHub repo, root directory `backend/` | Yes (`https://<domain>.up.railway.app`) | **1** |
| `jamsync-postgres` | Relational state (users, rooms, participants, invites) + Flyway | Railway PostgreSQL template | Private network only (`*.railway.internal`) | 1 |
| `jamsync-redis` | JWT revocation blocklist + live room/broadcast state | Railway Redis template | Private network only (`*.railway.internal`) | 1 |

Do **not** deploy `frontend/` to Railway.

---

## 3. Service Dependency Diagram

```mermaid
flowchart LR
  B["Browser Clients (Chrome / Edge)"] -- "HTTPS + WSS (REST / STOMP)" --> V["Vercel Frontend (Next.js)"]
  B -- "HTTPS + WSS API / Auth / Room State" --> BE["Railway: jamsync-backend (1 replica)"]
  B <-- "WebRTC Audio + Built-in ICE/TURN (Direct Media)" --> LK["LiveKit Cloud (wss://<project>.livekit.cloud)"]
  BE -- "Private IPv6 Mesh (PGHOST)" --> PG["Railway: jamsync-postgres"]
  BE -- "Private IPv6 Mesh (REDISHOST)" --> RD["Railway: jamsync-redis"]
  BE -- "Sign HS256 Room Tokens + Health Probe" --> LK
```

---

## 4. Backend Build and Start Configuration

- **Railway Config-as-Code** ([railway.toml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/railway.toml)):
  - Uses `"$schema" = "https://railway.com/railway.schema.json"`
  - Builder: `DOCKERFILE` targeting [backend/Dockerfile](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/Dockerfile) (set Railway Service **Root Directory** to `backend`, avoiding bloated context via [backend/.dockerignore](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/.dockerignore))
  - Single-replica pin: `numReplicas = 1`, `restartPolicyType = "ON_FAILURE"`, `restartPolicyMaxRetries = 5`
  - Health probe: `healthcheckPath = "/actuator/health"`, `healthcheckTimeout = 120`
  - *(Note: Official Railway docs note legacy Config-as-Code TOML/JSON works for services while newer Railpack/IaC workflows evolve; keeping `railway.toml` pinned to `DOCKERFILE` preserves deterministic Maven Wrapper + Java 21 builds.)*
- **Dockerfile** ([backend/Dockerfile](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/Dockerfile)):
  - Build stage (`eclipse-temurin:21-jdk-alpine`) runs `apk add --no-cache maven && ./mvnw -B -DskipTests package`.
  - Runtime stage (`eclipse-temurin:21-jre-jammy`, Debian `glibc`) runs as non-root `jamsync` with `-XX:MaxRAMPercentage=75.0` and avoids Alpine `musl` IPv6 DNS issues against Railway's `*.railway.internal` WireGuard mesh.
- **Dynamic Port & Reverse Proxy**:
  - [application.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application.yml) binds `server.port: ${PORT:${SERVER_PORT:8080}}` cleanly without hardcoding a public port.
  - [application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml) enables `server.forward-headers-strategy: native` (Tomcat `RemoteIpValve` trusting internal private proxy IPs only) for Railway's HTTPS reverse proxy.

---

## 5. Environment Variable Reference Table (`jamsync-backend`)

Use **Railway Reference Variables** (`${{Service.VAR}}`) for database/Redis bindings instead of copying hostnames or passwords manually:

| Variable | Value / Railway Reference | Required | Purpose & Consumption |
| :--- | :--- | :---: | :--- |
| `SPRING_PROFILES_ACTIVE` | `prod` | Yes | Activates [application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml) and `ProductionSecurityValidator` |
| `PORT` | *(Injected automatically by Railway)* | Auto | HTTP listen port (`server.port`) |
| `PGHOST` | `${{jamsync-postgres.PGHOST}}` | Yes | Private PostgreSQL hostname (`postgres.railway.internal`) |
| `PGPORT` | `${{jamsync-postgres.PGPORT}}` | Yes | PostgreSQL port (`5432`) |
| `PGDATABASE` | `${{jamsync-postgres.PGDATABASE}}` | Yes | Database name (`railway` default) |
| `PGUSER` | `${{jamsync-postgres.PGUSER}}` | Yes | PostgreSQL user |
| `PGPASSWORD` | `${{jamsync-postgres.PGPASSWORD}}` | Yes | PostgreSQL password |
| `PGSSLMODE` | `prefer` | No | SSL mode appended to JDBC URL (`prefer` default) |
| `REDISHOST` | `${{jamsync-redis.REDISHOST}}` | Yes | Private Redis hostname (`redis.railway.internal`) |
| `REDISPORT` | `${{jamsync-redis.REDISPORT}}` | Yes | Redis port (`6379`) |
| `REDISUSER` | `${{jamsync-redis.REDISUSER}}` | Yes | Redis ACL user (`default` fallback) |
| `REDISPASSWORD` | `${{jamsync-redis.REDISPASSWORD}}` | Yes | Redis auth password |
| `SPRING_DATA_REDIS_SSL` | `false` (private mesh) / `true` (if TLS required) | No | Enables Redis SSL (`false` default) |
| `JWT_SECRET` | `<random-secret-min-32-bytes>` | Yes | HS256 backend auth token signing key (fail-fast if default/short) |
| `JWT_EXPIRATION_MS` | `86400000` | No | Registered user JWT TTL (24h default) |
| `GUEST_JWT_EXPIRATION_MS` | `21600000` | No | Guest JWT TTL (6h default) |
| `CORS_ALLOWED_ORIGINS` | `https://<your-app>.vercel.app` | Yes | Strict HTTPS origin whitelist (no `*`) |
| `FRONTEND_BASE_URL` | `https://<your-app>.vercel.app` | Yes | Used when generating shareable invitation URLs |
| `LIVEKIT_PUBLIC_URL` | `wss://<your-project>.livekit.cloud` | Yes | Browser WebRTC signaling URL |
| `LIVEKIT_URL` | `wss://<your-project>.livekit.cloud` | No | Server-side LiveKit health probe URL (defaults to `LIVEKIT_PUBLIC_URL`) |
| `LIVEKIT_API_KEY` | `<livekit-cloud-api-key>` | Yes | LiveKit Cloud key (`devkey`/`testkey` rejected) |
| `LIVEKIT_API_SECRET` | `<livekit-cloud-api-secret>` | Yes | Backend-only HS256 signing secret (`>= 32` bytes) |
| `LIVEKIT_TOKEN_TTL_SECONDS` | `14400` | No | Room media token expiry (4h default) |
| `LIVEKIT_HEALTH_PROBE_ENABLED` | `true` | No | 1.2s SFU probe (`DEGRADED` on unreachable) |
| `DB_POOL_MAX_SIZE` | `10` | No | HikariCP max connections (keep bounded for small managed PG) |
| `DB_POOL_MIN_IDLE` | `2` | No | HikariCP minimum idle connections |
| `DB_CONNECTION_TIMEOUT_MS` | `5000` | No | HikariCP borrow timeout |

> [!WARNING]
> **Railway does not auto-translate `postgresql://` `DATABASE_URL` into JDBC (`jdbc:postgresql://`)**. Always wire `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` (as above) so `application-prod.yml` builds a valid `jdbc:postgresql://...` string automatically.

---

## 6. PostgreSQL Configuration

See [docs/RAILWAY_POSTGRESQL.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_POSTGRESQL.md) for the full provisioning, backup, restore, and migration runbook.

- `application-prod.yml` builds `jdbc:postgresql://${PGHOST}:${PGPORT:5432}/${PGDATABASE:railway}?sslmode=${PGSSLMODE:prefer}`.
- **HikariCP**: Named `jamsync-hikari`, `maximum-pool-size=10`, `minimum-idle=2`, `connection-timeout=5000`, `validation-timeout=3000`.
- **Flyway + Hibernate**: `ddl-auto: validate` with automatic Flyway migrations (`V1__init_schema.sql`, `V2__performance_indexes.sql`).
- **Outage & Recovery**: `CannotCreateTransactionException` and `DataAccessException` map cleanly to `503 SERVICE_UNAVAILABLE` (`jamsync.db.failures` metric incremented) while `/actuator/health/liveness` remains `200` and `/actuator/health/readiness` drops to `503` until Postgres recovers.

---

## 7. Redis Configuration

See [docs/RAILWAY_REDIS.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_REDIS.md) for the full provisioning, ACL/TLS, key inventory, persistence, and failure-handling guide.

- `application-prod.yml` reads `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD`, `timeout: 3s`, `connect-timeout: 3s`, `ssl.enabled: ${SPRING_DATA_REDIS_SSL:false}` with `jamsync.redis.enabled: true`.
- **Presence & Cleanup**: Presence/broadcast hashes carry 12h TTLs, batched `getBroadcastStates` pipelining for room listings, explicit deletion on `endParty()`, and scheduled cleanup via `RoomCleanupScheduler`.
- **Fail-Closed Auth**: Token revocation (`RedisTokenRevocationStore`) rejects validation cleanly when Redis is unavailable rather than permitting potentially revoked tokens.

---

## 8. LiveKit Cloud Integration

- Configure `LIVEKIT_PUBLIC_URL`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` on `jamsync-backend` per [docs/LIVEKIT_CLOUD.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/LIVEKIT_CLOUD.md).
- Leave `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, and `JAMSYNC_TURN_PASSWORD` unset; `LiveKitStreamingProvider` omits custom `iceServers` so LiveKit Cloud Edge + built-in TURN handles NAT traversal.

---

## 9. Health-Check Configuration

- **Railway Deployment Healthcheck**: `GET /actuator/health` (`healthcheckTimeout = 120`s) returns `200 {"status":"UP"}` without exposing internal component details unauthenticated.
- **Probe Separation**: `/actuator/health/liveness` (`livenessState,ping`) avoids cascading restarts during transient dependency blips; `/actuator/health/readiness` (`readinessState,db,presenceStore,configuration`) reflects DB, Redis, and config readiness; `/actuator/metrics` and `/actuator/prometheus` require `ROLE_ADMIN`.

---

## 10. Deployment Procedure (When Approved in Milestone 22+)

1. Provision `jamsync-postgres` and `jamsync-redis` inside the `JamSync` Railway project (private networking enabled; avoid enabling public TCP proxies unnecessarily to prevent `$0.05/GB` egress charges).
2. Add `jamsync-backend` from GitHub repo `7r5995wx/JamSync` (`main`), set **Root Directory** to `backend`, and confirm `railway.toml` + `Dockerfile` are detected.
3. Configure all reference variables and secrets from Section 5 on `jamsync-backend`.
4. Trigger first deploy, verify Flyway `V1` and `V2` succeed in JSON logs, generate a public HTTPS domain on `jamsync-backend`, and verify `GET /actuator/health` and `GET /actuator/health/readiness`.

---

## 11. Security Checklist

- [ ] `SPRING_PROFILES_ACTIVE=prod` is active (`ProductionSecurityValidator` rejects default secrets, loopback URLs, and wildcard CORS).
- [ ] `JWT_SECRET` and `LIVEKIT_API_SECRET` are strong random `>= 32`-byte secrets stored only in Railway environment variables.
- [ ] No backend secrets exist in Vercel or `NEXT_PUBLIC_*`.
- [ ] `jamsync-postgres` and `jamsync-redis` communicate strictly via Railway private networking (`*.railway.internal`).
- [ ] Unauthenticated callers cannot read `/actuator/metrics`, `/actuator/prometheus`, `/actuator/info`, or `/actuator/health` component details.

---

## 12. Known Scaling Limitations

- **Single Backend Replica (`numReplicas = 1`)**:
  - Spring's WebSocket STOMP broker (`enableSimpleBroker("/topic", "/queue")`) stores room subscriptions in-process.
  - `RateLimitingFilter` tracks per-IP request windows in an in-memory `ConcurrentHashMap`.
  - Scaling `jamsync-backend` beyond `1` replica later requires an external STOMP broker relay (e.g., RabbitMQ/Redis pub-sub adapter) and Redis-backed distributed rate limiting.

---

## 13. Cost and Billing Considerations

Per current official Railway documentation:
- **Free Trial**: 30-day one-time **$5 credit** without requiring a card; deployments pause once exhausted.
- **Free Plan ($0/mo)**: **$1 monthly usage credit**, strict caps (up to 3 services, 0.5 GB RAM / 1 vCPU max per service, 0.5 GB volume), and services **sleep after ~5–10 minutes of inactivity** (unsuitable for always-on Postgres/Redis/WebSocket traffic).
- **Hobby Plan ($5/mo)** *(includes $5 usage credit)* & **Pro Plan ($20/mo)** *(includes $20 usage credit)*: Usage-based per-second billing for CPU/RAM/volume + `$0.05/GB` **public** egress beyond included credits; private `*.railway.internal` traffic is free.
- **Chargeable Actions Requiring Approval**: Upgrading beyond free trial, adding a payment method, selecting Hobby/Pro plans, leaving always-on databases/containers running past trial credits, or enabling public database TCP egress proxies.

---

## 14. Rollback Procedure

1. In Railway **Deployments** for `jamsync-backend`, click **Redeploy** / **Rollback** on the last known healthy image deployment.
2. Never run `docker volume rm`, drop Postgres tables, or manually delete `flyway_schema_history`. Flyway schema changes (`V1`, `V2`) are forward-only and additive (indexes only in `V2`).
3. If an env var misconfiguration blocks startup (`ProductionSecurityValidator`), fix the variable and redeploy; Railway preserves existing healthy traffic until the new deployment passes `/actuator/health`.

---

## 15. Exact Manual Steps Requiring Your Account Access

1. Sign in to `https://railway.com/` and approve plan/billing (or verify trial eligibility).
2. Create project **`JamSync`**.
3. Provision **`jamsync-postgres`** and **`jamsync-redis`** (private networking on).
4. Connect GitHub repository `7r5995wx/JamSync` (branch `main`, root directory `backend`) to service **`jamsync-backend`**.
5. Add all environment variables & `${{...}}` reference variables (Section 5) and generate the public domain when ready in Milestone 22+.
