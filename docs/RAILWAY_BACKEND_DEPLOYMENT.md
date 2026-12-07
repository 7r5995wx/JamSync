# JamSync Spring Boot Backend — Railway Deployment Runbook

This runbook documents the step-by-step production deployment procedure for **`jamsync-backend`** (Java 21 / Spring Boot) on **Railway** once Railway, PostgreSQL, Redis, LiveKit Cloud, and Vercel prerequisites are authorized.

> [!IMPORTANT]
> No Railway service, database, Redis instance, domain, or LiveKit Cloud project has been deployed yet. All steps below await explicit deployment approval, starting with pushing local commits on `main` to GitHub.

---

## 1. Railway Backend Service Creation

1. Ensure `jamsync-postgres` ([RAILWAY_POSTGRESQL.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_POSTGRESQL.md)) and `jamsync-redis` ([RAILWAY_REDIS.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/RAILWAY_REDIS.md)) exist inside Railway project **`JamSync`** on the private network.
2. Click **Create → GitHub Repo** inside **`JamSync`** and name the service **`jamsync-backend`**.

---

## 2. GitHub Repository Connection

- Connect `https://github.com/7r5995wx/JamSync` on branch `main`.
- Wait until all Milestone 15–24 local commits (`main` ahead of `origin/main`) are explicitly approved and pushed to GitHub (`git push origin main`) and GitHub Actions (`JamSync CI`) is green before triggering the first Railway build.

---

## 3. Root Directory and Dockerfile Settings

Configure service **`jamsync-backend` → Settings → Source / Build**:
- **Root Directory**: `backend` *(mandatory — [backend/Dockerfile](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/Dockerfile) and [backend/railway.toml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/railway.toml) require `backend/` as the Docker context; zero files outside `backend/` are needed)*.
- **Config-as-Code**: Automatically reads [backend/railway.toml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/railway.toml):
  - `builder = "DOCKERFILE"`, `dockerfilePath = "Dockerfile"`
  - `healthcheckPath = "/actuator/health"`, `healthcheckTimeout = 120`
  - `restartPolicyType = "ON_FAILURE"`, `restartPolicyMaxRetries = 5`
  - `numReplicas = 1` *(do **not** increase past `1` while STOMP broker and rate limiter remain in-memory)*.

---

## 4. Environment Variable Configuration (Complete Checklist)

| Category | Variable | Required | Format / Allowed Values | Source | Secret | Auto-Supplied by Railway | Needs Reference Expr |
| :--- | :--- | :---: | :--- | :--- | :---: | :---: | :--- |
| App | `SPRING_PROFILES_ACTIVE` | Yes | `prod` | Operator config | No | No | No |
| App | `PORT` | Yes | Integer (`8080`, etc.) | Railway runtime | No | **Yes** | No |
| PostgreSQL | `PGHOST` | Yes | `postgres.railway.internal` (non-loopback) | `jamsync-postgres` | No | No* | `${{jamsync-postgres.PGHOST}}` |
| PostgreSQL | `PGPORT` | Yes | `5432` | `jamsync-postgres` | No | No* | `${{jamsync-postgres.PGPORT}}` |
| PostgreSQL | `PGDATABASE` | Yes | `railway` / DB name | `jamsync-postgres` | No | No* | `${{jamsync-postgres.PGDATABASE}}` |
| PostgreSQL | `PGUSER` | Yes | Postgres username | `jamsync-postgres` | **Yes** | No* | `${{jamsync-postgres.PGUSER}}` |
| PostgreSQL | `PGPASSWORD` | Yes | Postgres password | `jamsync-postgres` | **Yes** | No* | `${{jamsync-postgres.PGPASSWORD}}` |
| PostgreSQL | `PGSSLMODE` | No | `prefer` (default) or `require` | Operator config | No | No | No |
| Redis | `REDISHOST` | Yes | `redis.railway.internal` (non-loopback) | `jamsync-redis` | No | No* | `${{jamsync-redis.REDISHOST}}` |
| Redis | `REDISPORT` | Yes | `6379` (1–65535) | `jamsync-redis` | No | No* | `${{jamsync-redis.REDISPORT}}` |
| Redis | `REDISUSER` | Yes | `default` / ACL username | `jamsync-redis` | No | No* | `${{jamsync-redis.REDISUSER}}` |
| Redis | `REDISPASSWORD` | Yes | Non-empty Redis password | `jamsync-redis` | **Yes** | No* | `${{jamsync-redis.REDISPASSWORD}}` |
| Redis | `SPRING_DATA_REDIS_SSL` | No | `false` inside WireGuard private mesh (`true` only for external `rediss://`) | Operator config | No | No | No |
| Security | `JWT_SECRET` | Yes | Random UTF-8 string `>= 32` bytes (not dev default) | Generated offline | **Yes** | No | No |
| Security | `CORS_ALLOWED_ORIGINS` | Yes | Comma-separated `https://...` origin(s), no `*` | Vercel domain | No | No | No |
| Security | `FRONTEND_BASE_URL` | Yes | Public `https://...` URL (no trailing `/`, non-loopback) | Vercel domain | No | No | No |
| LiveKit | `LIVEKIT_PUBLIC_URL` | Yes | `wss://<project>.livekit.cloud` (no loopback) | LiveKit Cloud | No | No | No |
| LiveKit | `LIVEKIT_URL` | No | `wss://<project>.livekit.cloud` (defaults to `LIVEKIT_PUBLIC_URL`) | LiveKit Cloud | No | No | No |
| LiveKit | `LIVEKIT_API_KEY` | Yes | Non-dev Cloud API key | LiveKit Cloud | **Yes** | No | No |
| LiveKit | `LIVEKIT_API_SECRET` | Yes | Cloud API secret `>= 32` bytes (backend-only) | LiveKit Cloud | **Yes** | No | No |
| LiveKit | `LIVEKIT_TOKEN_TTL_SECONDS` | No | Positive integer (`14400` default = 4h) | Operator config | No | No | No |
| Optional | `LIVEKIT_HEALTH_PROBE_ENABLED` | No | `true` (default in `prod`) | Operator config | No | No | No |
| Optional | `DB_POOL_MAX_SIZE` / `DB_POOL_MIN_IDLE` | No | `10` / `2` defaults | Operator config | No | No | No |
| Optional | `DB_CONNECTION_TIMEOUT_MS` / `DB_CONNECT_TIMEOUT_SECONDS` / `DB_SOCKET_TIMEOUT_SECONDS` | No | `5000` / `5` / `15` defaults | Operator config | No | No | No |
| Optional | `JWT_EXPIRATION_MS` / `GUEST_JWT_EXPIRATION_MS` | No | `86400000` (24h) / `21600000` (6h) defaults | Operator config | No | No | No |

*\*Railway creates `PG*` and `REDIS*` variables automatically on the database service, not on `jamsync-backend`; reference expressions wire them securely onto `jamsync-backend`.*

---

## 5. PostgreSQL Reference Variables

Ensure `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD` are wired via `${{jamsync-postgres.*}}` so [application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml) constructs `jdbc:postgresql://${PGHOST:}:${PGPORT:5432}/${PGDATABASE:railway}?sslmode=${PGSSLMODE:prefer}`. Leave `JAMSYNC_TURN_*` / `JAMSYNC_STUN_URL` unset in `prod`.

---

## 6. Redis Reference Variables

Ensure `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` are wired via `${{jamsync-redis.*}}` and `SPRING_DATA_REDIS_SSL=false` inside Railway's WireGuard private network.

---

## 7. LiveKit Cloud Configuration

Configure `LIVEKIT_PUBLIC_URL`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` from LiveKit Cloud (`Settings → Keys`). Never place `LIVEKIT_API_SECRET` or `JWT_SECRET` in Vercel or `NEXT_PUBLIC_*`.

---

## 8. Build and Startup Behavior

1. **Docker Build**: `eclipse-temurin:21-jdk-alpine` installs Maven and runs `./mvnw -B -DskipTests package`; runtime image `eclipse-temurin:21-jre-jammy` executes as non-root `jamsync` with `-XX:MaxRAMPercentage=75.0`.
2. **Spring Startup Ordering**:
   1. **HikariCP (`jamsync-hikari`)** connects to PostgreSQL (`connectionTimeout=5s`, `connectTimeout=5s`, `socketTimeout=15s`).
   2. **Flyway** validates & executes `V1__init_schema.sql` + `V2__performance_indexes.sql`.
   3. **Hibernate JPA** validates schema (`ddl-auto: validate`).
   4. **Redis (`Lettuce`)** configures authenticated connectivity (`timeout=3s`, `connect-timeout=3s`).
   5. **`ProductionSecurityValidator`** verifies `JWT_SECRET`, `PGHOST`, `REDISHOST`, `REDISPORT`, `REDISPASSWORD`, `CORS_ALLOWED_ORIGINS`, `FRONTEND_BASE_URL`, `LIVEKIT_PUBLIC_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, and `LIVEKIT_TOKEN_TTL_SECONDS`. Missing/insecure values abort startup immediately.
   6. **Tomcat** binds `0.0.0.0:${PORT}` with `server.shutdown: graceful` (`20s` drain timeout) and `forward-headers-strategy: native` (`RemoteIpValve` trusting internal proxy IPs). See [PRODUCTION_NETWORKING.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_NETWORKING.md) for full CORS, HSTS, and WebSocket configuration.

---

## 9. Health and Readiness Checks

- **`GET /actuator/health`**: Railway deployment check (`healthcheckPath = "/actuator/health"`, timeout `120s`). Unauthenticated callers receive `{"groups":["liveness","readiness"],"status":"UP"}` without component internals.
- **`GET /actuator/health/liveness`**: `livenessState,ping` only (shields against restart loops on transient dependency blips).
- **`GET /actuator/health/readiness`**: `readinessState,db,presenceStore,configuration`.
- **`GET /actuator/metrics`, `/actuator/prometheus`, `/actuator/info`**: Locked behind `ROLE_ADMIN`.

---

## 10. Flyway First Deployment

- On initial empty Postgres boot, Flyway applies `V1` and `V2` cleanly in order before HTTP traffic switches over.
- On subsequent redeploys, `validate-on-migrate=true` verifies checksums and executes zero pending SQL scripts.

---

## 11. Public Backend Domain Configuration

- Generate a Railway public domain on `jamsync-backend` (`Settings → Networking → Generate Domain`, e.g., `https://<service>.up.railway.app`).
- No hardcoded port is needed; Railway routes external HTTPS/WSS `:443` cleanly to internal `$PORT`.

---

## 12. WebSocket Endpoint

- Browser clients connect over TLS (`wss://<backend-domain>/ws` SockJS or `/ws-native`) passing JWT authentication in STOMP `CONNECT` headers.
- Ensure `CORS_ALLOWED_ORIGINS` matches Vercel's exact `https://` origin so preflight & SockJS handshakes succeed.
- Audio streams directly from browser WebRTC (`getDisplayMedia()` tab capture) to LiveKit Cloud — Spring Boot handles signaling, room state, permissions, and token minting only.

---

## 13. Logs and Troubleshooting

- `prod` emits single-line redacted JSON via `JamSyncStructuredLogFormatter` (`timestamp`, `level`, `correlationId`, `requestId`, `httpPath`, `httpStatus`, `durationMs`, `userId`, `roomCode`).
- Check startup errors cleanly in Railway **Deploy Logs**:
  - `Invalid production ...` → `ProductionSecurityValidator` blocked missing/default env var or `localhost` reference.
  - `UnknownHostException` → verify Private Networking is enabled on all 3 Railway services.
  - `WRONGPASS` / `NOAUTH` → verify `${{jamsync-redis.REDISUSER}}` and `${{jamsync-redis.REDISPASSWORD}}`.

---

## 14. Rollback Procedure

1. Select the previous healthy deployment in Railway **`jamsync-backend` → Deployments** and click **Redeploy**.
2. Never delete persistent Railway PostgreSQL or Redis volumes during a backend rollback.
3. Because `V2` is additive (indexes only), backward-compatible rollback works cleanly between Milestone 19–24 commits without altering database tables.

---

## 15. Cost Considerations

- **Free Plan (`$0/mo`, `$1` credit)**: Sleeps inactive containers (~5–10 min), incompatible with always-on Postgres, Redis JWT revocation, and active WebSocket rooms.
- **Hobby (`$5/mo`, includes `$5` credit) / Pro (`$20/mo`, includes `$20` credit)**: Billed per second on CPU/RAM/Volume plus `$0.05/GB` external egress; keep `jamsync-postgres` and `jamsync-redis` strictly on private `*.railway.internal` networking (`$0` egress).

---

## 16. Security Checklist

- [ ] `SPRING_PROFILES_ACTIVE=prod` enabled (`ProductionSecurityValidator` active).
- [ ] Random `>= 32`-byte `JWT_SECRET` and LiveKit Cloud `LIVEKIT_API_SECRET` stored exclusively in Railway backend variables.
- [ ] Postgres & Redis exposed privately only (Public TCP proxies off).
- [ ] Explicit `https://` Vercel URL(s) in `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL` (no wildcard `*`).
- [ ] `/actuator/metrics` and `/actuator/prometheus` restricted to `ROLE_ADMIN`.
- [ ] Replica count pinned to `1` until distributed STOMP relay & Redis rate limiting exist.

---

## 17. Exact Manual Steps Requiring Approval

1. Approve pushing local commits ahead of `origin/main` to GitHub (`git push origin main`).
2. Approve Railway billing plan (Hobby/Pro) and create project `JamSync`.
3. Provision `jamsync-postgres` and `jamsync-redis` privately.
4. Provision LiveKit Cloud project (`Build` tier or paid) and obtain `wss://` URL + API Key/Secret.
5. Create `jamsync-backend` service pointing to `backend/`, populate Section 4 variables & `${{...}}` references, deploy, generate domain, and verify live `/actuator/health` & `/readiness`.
