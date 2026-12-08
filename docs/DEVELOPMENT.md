# JamSync Local Development Guide

This guide covers local setup, environment profiles, automated test suites, and common developer troubleshooting for JamSync.

---

## 1. Prerequisites

| Tool | Required Version | Notes |
| :--- | :--- | :--- |
| **Java JDK** | Java 21 (Temurin recommended) | Matches `backend/pom.xml` `<java.version>21</java.version>` and GitHub Actions CI |
| **Maven** | Bundled wrapper (`./mvnw`) | Do not require a global `mvn` install; run `./mvnw` inside `backend/` |
| **Node.js & npm** | Node.js `26.x` | Declared in `frontend/package.json` (`engines.node`) and `frontend/Dockerfile` |
| **Docker & Docker Compose** | Docker Engine + Compose v2 | Required for Option B (full stack), LiveKit/Coturn audio E2E, and backend `./mvnw -B verify` Testcontainers tests |
| **Browser** | Desktop Chrome or Edge | Required for testing `getDisplayMedia()` browser-tab audio capture |

---

## 2. Running Locally

### Option A: Fast Dev Mode (`dev` Profile — No Docker Required)

The backend defaults to `spring.profiles.default=dev` (`backend/src/main/resources/application.yml`), which configures:
- Embedded **H2** database in PostgreSQL compatibility mode (`ddl-auto: create-drop`, Flyway disabled)
- In-memory fallback stores (`InMemoryRoomPresenceStore`, `InMemoryTokenRevocationStore`) via `REDIS_ENABLED=false`
- CORS allowed origins defaulting to `http://localhost:3000,http://127.0.0.1:3000`

Start the backend and frontend in separate terminals:

```bash
# Terminal 1 — Backend (http://localhost:8080)
cd backend
./mvnw spring-boot:run

# Terminal 2 — Frontend (http://localhost:3000)
cd frontend
npm ci
npm run dev
```

Verify the backend is healthy:

```bash
curl -sS http://localhost:8080/actuator/health
```

Expected JSON: `{"status":"UP"}` (unauthenticated requests intentionally hide component details).

> [!NOTE]
> `dev` mode uses H2 + in-memory stores for fast REST/UI iteration. To test Flyway migrations, Redis revocation/presence, or actual WebRTC tab-audio streaming, use Docker Compose (Option B) or point `LIVEKIT_*` and `NEXT_PUBLIC_LIVEKIT_URL` at a running LiveKit instance.

### Option B: Full Stack with Docker Compose (`docker` Profile)

`docker-compose.yml` starts six containers on a shared bridge network:
- `postgres` (`postgres:16-alpine`, port `5432`)
- `redis` (`redis:7-alpine`, port `6379`)
- `livekit` (`livekit/livekit-server:v1.8`, ports `7880`, `7881`, `50000-50100/udp`, config `infra/livekit/livekit.yaml`)
- `coturn` (`coturn/coturn:4.6-alpine`, ports `3478/udp+tcp`, `5349/tcp`, `49152-49252/udp`, config `infra/coturn/turnserver.conf`)
- `backend` (`backend/Dockerfile`, `SPRING_PROFILES_ACTIVE=docker`, `ddl-auto: validate` + Flyway `V1`→`V3`, port `8080`)
- `frontend` (`frontend/Dockerfile`, port `3000`)

```bash
cp .env.example .env
# Edit .env to replace placeholder passwords and secrets before booting
docker compose up --build
```

Services started:
- Web UI: `http://localhost:3000`
- Backend API: `http://localhost:8080`
- Health / Liveness / Readiness: `http://localhost:8080/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness`
- LiveKit SFU: `ws://localhost:7880`

Stop and clean containers:

```bash
docker compose down
# Include -v only if you want to wipe local Postgres/Redis volumes
```

---

## 3. Running Tests & Quality Checks

### Backend Tests (`backend/`)

```bash
cd backend

# Unit tests + H2/MockMvc integration tests (Maven Surefire)
./mvnw -B test

# Full verification: Surefire + Failsafe integration tests (includes PostgresTestcontainersIT & RedisTestcontainersIT)
# Requires a running Docker daemon for Testcontainers
./mvnw -B verify
```

Notable test suites in `backend/src/test/java/com/jamsync/`:
- `integration/JamSyncApiIntegrationTest`: End-to-end API, roles, state machine (`409 Conflict`), invitation join, host transfer, logout revocation
- `integration/PostgresTestcontainersIT` & `integration/RedisTestcontainersIT`: Real PostgreSQL Flyway migrations (`V1`–`V3`) and Redis presence/revocation store behavior
- `integration/LiveKitModerationTransactionTest` & `streaming/LiveKitModerationOutboxTest`: Outbox rollback guarantees, `FOR UPDATE SKIP LOCKED`, exponential backoff, dead-letter transitions, mocked Twirp HTTP handling
- `config/ProductionSecurityValidatorTest` & `config/NetworkingAndCorsIntegrationTest`: Production TLS checks, CORS origin enforcement, WebSocket auth

### Frontend Checks (`frontend/`)

```bash
cd frontend

# Unit tests (Node test runner + compiled TypeScript tests)
npm test

# TypeScript type checking
npx tsc --noEmit

# Production Next.js build (also validates next.config.ts headers/CSP)
npm run build
```

*(Note: `frontend/package.json` defines `"lint": "next lint"`, but ESLint is not configured/installed in `frontend/` and CI runs `npm test`, `npx tsc --noEmit`, and `npm run build`.)*

### Two-Browser Chrome WebRTC Audio E2E

With the Docker Compose stack running (`docker compose up -d --build`):

```bash
cd frontend
npm run test:e2e
```

`frontend/tests/e2e/audio-e2e.mjs` launches Chrome instances, tests Web Audio synthesis capture over `getDisplayMedia()`, LiveKit SFU + Coturn transport, audio energy at listeners, co-host playback, late joiners, tab close, and reconnect recovery.

---

## 4. API & WebSocket Endpoint Map

### REST Endpoints (`/api/v1`)

| Prefix | Controller | Key Operations |
| :--- | :--- | :--- |
| `/api/v1/auth` | `AuthController` | `POST /register`, `POST /login`, `POST /guest`, `POST /logout`, `GET /me` |
| `/api/v1/users` | `UserController` | `GET /me`, `PATCH /me` |
| `/api/v1/rooms` | `RoomController` | `POST /` (create), `GET /public`, `GET /mine`, `GET /{roomCode}`, `GET /invitations/{token}`, `POST /{roomCode}/start`, `POST /{roomCode}/end`, `POST /{roomCode}/lock`, `POST /{roomCode}/invitations`, `POST /{roomCode}/transfer-host` |
| `/api/v1/rooms` | `ParticipantController` | `POST /join`, `POST /{roomCode}/leave`, `GET /{roomCode}/participants`, `DELETE /{roomCode}/participants/{participantId}`, `PATCH /{roomCode}/participants/{participantId}/role`, `PATCH /{roomCode}/connection-status` |
| `/api/v1/streaming` | `StreamingController` | `POST /rooms/{roomCode}/token`, `POST /rooms/{roomCode}/broadcast`, `GET /rooms/{roomCode}/broadcast`, `GET /capabilities`, `GET /ice-servers` |

### STOMP WebSockets

- **SockJS Endpoint**: `/ws` (plus raw WebSocket endpoint `/ws-native`)
- **Subscribe Topic**: `/topic/rooms/{ROOM_CODE}`
- **Send Destination**: `/app/rooms/{ROOM_CODE}/vibe`

---

## 5. Development Troubleshooting

- **`./mvnw -B verify` fails on Testcontainers**: Ensure Docker Desktop / Docker Engine is running locally before invoking `verify`. Use `./mvnw -B test` when running without Docker.
- **`frontend` build or dependency issues on older Node versions**: `frontend/package.json` specifies Node `26.x`. Switch with `nvm` or your Node version manager before running `npm ci`.
- **Browser audio share button fails or offers no tab audio**: Ensure you are testing in **Desktop Chrome** or **Desktop Edge** over `http://localhost:3000` (a secure context) or `https://`, and select a **Browser Tab** with **Share tab audio** enabled. Safari and Firefox restrict `getDisplayMedia()` tab/system audio capture.
- **CORS or STOMP handshake blocked locally**: Keep frontend and backend origins consistent (for example `http://localhost:3000` matches default `CORS_ALLOWED_ORIGINS`). Opening the frontend on `http://127.0.0.1:3000` is also permitted by the default `application.yml` list.
- **Mixed content errors in frontend**: `resolveApiBaseUrl()` and `resolveSockJsUrl()` reject `http://` backend URLs when loaded from an `https://` page. Use `http://localhost` consistently for local development.
