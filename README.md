# JamSync

**Listen Together. Vibe Together.**

JamSync is a web-based real-time audio listening party platform where a host shares live browser-tab audio and friends join synchronized listening rooms in real time.

Hosts do not upload audio files, paste media URLs, or manage server-hosted playlists. Instead, JamSync captures stereo browser-tab audio directly via WebRTC `getDisplayMedia()`, distributes low-latency Opus streams through **LiveKit Cloud**, and synchronizes room lifecycle, moderation, presence, and live vibes over **Spring Boot** REST APIs and **STOMP WebSockets**.

---

## Live Production Links

| Component | Platform | URL |
| :--- | :--- | :--- |
| **Web Studio (Frontend)** | Vercel | https://jam-sync-sigma.vercel.app |
| **Backend API** | Render | https://jamsync-backend-23ze.onrender.com |
| **Health Check** | Render (Spring Actuator) | https://jamsync-backend-23ze.onrender.com/actuator/health |
| **Source Repository** | GitHub | https://github.com/7r5995wx/JamSync |

> [!NOTE]
> The backend currently runs on Render, which may experience cold-start latency on initial requests after idle periods.

---

## Key Features

- **Live Browser-Tab Audio Sharing**: Captures stereo audio (`channelCount: 2`, `48 kHz`, processing filters disabled) using `navigator.mediaDevices.getDisplayMedia()` and stops the accompanying video track immediately before publishing to LiveKit. Never falls back to a microphone.
- **Role-Based Room Controls**: Explicit `HOST`, `CO_HOST`, and `LISTENER` room roles (plus `ADMIN` for private Actuator observability endpoints). Only `HOST` and `CO_HOST` receive LiveKit publish permissions.
- **Host Moderation & Lifecycle**: Start/end party (`CREATED → ACTIVE → ENDED` or `CREATED → ENDED`), lock/unlock rooms, transfer host ownership, promote/demote co-hosts, kick participants, and issue expiring private invitation links.
- **Guest & Registered Sessions**: Full user registration/login with BCrypt password hashing and HS256 JWTs (`24h` default TTL), plus frictionless scoped guest sessions (`6h` default TTL) for invitation links.
- **Real-Time Room Sync**: STOMP over SockJS (`/ws`) and native WebSocket (`/ws-native`) deliver participant joins/leaves, role updates, lock state, broadcast start/stop events, and room vibe reactions (`/app/rooms/{roomCode}/vibe`).
- **Production Security & Reliability**:
  - Startup fail-fast validation (`ProductionSecurityValidator`) enforcing TLS for PostgreSQL (`sslmode=require`/`verify-*`) and Redis (`rediss://` / SSL), non-default 32+ byte JWT secret, and explicit HTTPS CORS origins.
  - Redis-backed JWT `jti` revocation on logout and live room presence/broadcast tracking (`12h` TTL).
  - Server-side LiveKit moderation (`RemoveParticipant`, `UpdateParticipant`, `DeleteRoom`) backed by a transactional PostgreSQL moderation outbox (`livekit_moderation_outbox`) with retry and dead-letter handling.

---

## Screenshots

### Landing & Live Room Directory

![JamSync Landing & Live Room Directory](docs/assets/landing-directory.png)

### Host Broadcast Studio

![JamSync Host Broadcast Console](docs/assets/host-studio.png)

### Listener Deck & Room Notes

![JamSync Listener Stage](docs/assets/listener-deck.png)

---

## Architecture & Tech Stack

```mermaid
flowchart LR
    Browser["Browser (Host / Listener)<br/>getDisplayMedia() + LiveKit SDK + STOMP"]
    Vercel["Vercel<br/>Next.js 15 / TypeScript / Tailwind CSS"]
    Render["Render (1 Instance)<br/>Spring Boot 4.1 (Java 21)"]
    Neon[("Neon PostgreSQL<br/>Users, Rooms, Invitations,<br/>Participants, Moderation Outbox")]
    Upstash[("Upstash Redis<br/>Presence, Broadcast State,<br/>JWT jti Revocations")]
    LiveKit["LiveKit Cloud<br/>WebRTC SFU (Opus Audio)"]

    Browser -- "HTTPS Pages" --> Vercel
    Browser -- "REST JSON + STOMP /ws<br/>(Bearer JWT)" --> Render
    Browser <-- "WebRTC Opus Audio<br/>(Short-lived 300s Token)" --> LiveKit
    Render -- "JDBC + TLS (Flyway)" --> Neon
    Render -- "Lettuce + TLS" --> Upstash
    Render -- "Twirp Moderation API (HTTPS)" --> LiveKit
```

| Layer | Technology | Hosting / Runtime |
| :--- | :--- | :--- |
| **Frontend** | Next.js 15 (`^15.1.6`), React 19, TypeScript, Tailwind CSS v4, `livekit-client`, `@stomp/stompjs`, `sockjs-client` | **Vercel** (`frontend/`) |
| **Backend** | Java 21, Spring Boot 4.1.1, Spring Security, Spring Data JPA, Spring WebSocket/STOMP, Flyway, Micrometer Prometheus | **Render** (`backend/Dockerfile`) |
| **Relational Database** | PostgreSQL (`V1__init_schema.sql`, `V2__performance_indexes.sql`, `V3__livekit_moderation_outbox.sql`) | **Neon PostgreSQL** |
| **Ephemeral Store** | Redis (room presence, broadcast status, JWT logout revocation) | **Upstash Redis** |
| **Media SFU** | LiveKit WebRTC SFU (`wss://`, 300 s token TTL; local Coturn TURN in Docker Compose) | **LiveKit Cloud** |

For a deep dive into flows, state transitions, and the transactional outbox, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Quick Start (Local Development)

### Option 1: Backend (`dev` H2 profile) + Frontend (Fastest, No Docker Required)

The Spring Boot `dev` profile (active by default) uses embedded H2 in PostgreSQL compatibility mode and in-memory presence/revocation fallbacks (`REDIS_ENABLED=false`).

```bash
# Terminal 1 — Backend (http://localhost:8080)
cd backend
./mvnw spring-boot:run

# Terminal 2 — Frontend (http://localhost:3000)
cd frontend
npm ci
npm run dev
```

> [!TIP]
> Real multi-participant WebRTC audio streaming requires a running LiveKit server (`ws://localhost:7880` by default in dev, or LiveKit Cloud credentials). Use Option 2 below when testing live audio transport end-to-end.

### Option 2: Full Local Stack with Docker Compose

Includes PostgreSQL 16, Redis 7, LiveKit Server v1.8, Coturn STUN/TURN, Spring Boot backend (`docker` profile with Flyway), and Next.js frontend:

```bash
cp .env.example .env
# Edit .env to replace placeholder passwords and secrets before starting
docker compose up --build
```

- **Frontend**: `http://localhost:3000`
- **Backend API**: `http://localhost:8080`
- **Actuator Health**: `http://localhost:8080/actuator/health` (`/liveness`, `/readiness`)
- **Local LiveKit SFU**: `ws://localhost:7880`

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for prerequisite details and troubleshooting.

---

## Environment Configuration Reference

Never commit real secrets or place backend/database/LiveKit API secrets inside `NEXT_PUBLIC_*` frontend variables.

### Backend Variables (`backend/src/main/resources/application.yml`, `application-prod.yml`)

| Variable | Purpose | Production Requirement |
| :--- | :--- | :--- |
| `SPRING_PROFILES_ACTIVE` | Active Spring profile (`dev`, `docker`, `prod`) | `prod` |
| `PORT` / `SERVER_PORT` | HTTP server port (Render injects `PORT`) | Provided by platform (`8080` fallback) |
| `SPRING_DATASOURCE_URL` | JDBC PostgreSQL URL (or derived from `PGHOST`, `PGPORT`, `PGDATABASE`, `PGSSLMODE`) | Required; TLS `sslmode=require` (or `verify-ca`/`verify-full`) |
| `SPRING_DATASOURCE_USERNAME` / `SPRING_DATASOURCE_PASSWORD` | Database credentials (or `PGUSER`, `PGPASSWORD`) | Required |
| `DB_POOL_MAX_SIZE`, `DB_POOL_MIN_IDLE`, `DB_CONNECTION_TIMEOUT_MS`, `DB_CONNECT_TIMEOUT_SECONDS`, `DB_SOCKET_TIMEOUT_SECONDS` | HikariCP & PostgreSQL driver pool/socket timeouts | Optional (`10`, `2`, `5000`, `5`, `15` defaults) |
| `SPRING_DATA_REDIS_HOST`, `SPRING_DATA_REDIS_PORT`, `SPRING_DATA_REDIS_USERNAME`, `SPRING_DATA_REDIS_PASSWORD`, `SPRING_DATA_REDIS_SSL` | Upstash Redis host, port (`6379`), user (`default`), password, TLS (`true`) (also supports `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` or `SPRING_DATA_REDIS_URL`) | Required with TLS enabled and non-empty password |
| `REDIS_COMMAND_TIMEOUT`, `REDIS_CONNECT_TIMEOUT`, `REDIS_ENABLED` | Redis timeouts (`3s` in `prod`) and Redis toggle (`true` in `prod`) | Optional (`true` in `prod`) |
| `JWT_SECRET` | HS256 JWT signing secret (minimum 32 bytes; dev defaults rejected in `prod`) | Required |
| `JWT_EXPIRATION_MS`, `GUEST_JWT_EXPIRATION_MS` | Registered (`86400000` / 24h) and guest (`21600000` / 6h) token TTLs | Optional |
| `LIVEKIT_URL`, `LIVEKIT_PUBLIC_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit Cloud project WSS URL and API credentials | Required (`wss://...livekit.cloud`) |
| `LIVEKIT_TOKEN_TTL_SECONDS`, `LIVEKIT_HEALTH_PROBE_ENABLED` | Short-lived media token TTL (`300` s default) and SFU health probe toggle (`true` in `prod`) | Optional |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed frontend origins (no wildcards `*`) | Required (`https://jam-sync-sigma.vercel.app`) |
| `FRONTEND_BASE_URL` | Base URL used when generating shareable invitation links | Required (`https://jam-sync-sigma.vercel.app`) |
| `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, `JAMSYNC_TURN_PASSWORD` | Optional custom ICE STUN/TURN parameters (LiveKit Cloud supplies built-in TURN in prod) | Optional |

### Frontend Variables (`frontend/`)

| Variable | Purpose | Production Example |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Backend HTTPS base URL for REST calls | `https://jamsync-backend-23ze.onrender.com` |
| `NEXT_PUBLIC_WS_URL` | SockJS/STOMP endpoint URL (defaults to `${NEXT_PUBLIC_API_URL}/ws` if omitted) | `https://jamsync-backend-23ze.onrender.com/ws` |
| `NEXT_PUBLIC_LIVEKIT_URL` | Fallback LiveKit WSS URL | `wss://<project>.livekit.cloud` |
| `NEXT_CSP_REPORT_ONLY` | When `"true"`, serves CSP as `Content-Security-Policy-Report-Only` instead of enforcing | `false` / unset |

---

## Testing & Verification

```bash
# Backend unit and H2 integration tests (Surefire)
cd backend && ./mvnw -B test

# Backend full verification including Failsafe Testcontainers ITs (requires Docker)
cd backend && ./mvnw -B verify

# Frontend unit tests (LiveKit lifecycle, validation, observability)
cd frontend && npm test

# Frontend TypeScript check and production Next.js build
cd frontend && npx tsc --noEmit && npm run build
```

With the full Docker Compose stack running (`docker compose up -d --build`), the automated two-browser Chrome WebRTC E2E test suite can be run via:

```bash
cd frontend && npm run test:e2e
```

GitHub Actions CI (`.github/workflows/ci.yml`) runs `./mvnw -B verify` on the backend (Java 21) and `npm ci && npm test && npx tsc --noEmit && npm run build` on the frontend (Node.js 26).

---

## Documentation

| Document | Audience & Scope |
| :--- | :--- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System architecture, auth/room flows, state machine, browser tab audio, and moderation outbox |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Prerequisites, local H2 & Docker Compose setup, test commands, and local troubleshooting |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Render, Vercel, Neon PostgreSQL, Upstash Redis, LiveKit Cloud setup, Flyway migrations, and rollbacks |
| [docs/SECURITY.md](docs/SECURITY.md) | Auth, RBAC, TLS validation, CORS/CSP, LiveKit least-privilege grants, outbox reliability, and limitations |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Actuator health/readiness probes, Prometheus metrics, JSON logs, outbox dead-letter recovery, and runbooks |

Additional historical/reference guides in `docs/` (`LIVEKIT_CLOUD.md`, `VERCEL_DEPLOYMENT.md`, `PERFORMANCE.md`, `PRODUCTION_NETWORKING.md`, `PRODUCTION_INTEGRATION.md`, `RAILWAY_*.md`) include earlier Railway target blueprints; use the five core guides above as the authoritative documentation for the current Render + Neon + Upstash + Vercel + LiveKit Cloud deployment.

---

## Browser Support & Known Limitations

- **Browser Tab Audio Capture**: Works best on **Desktop Chrome** and **Desktop Edge** via **Share tab audio**. Safari and Firefox restrict tab/screen audio capture through `getDisplayMedia()`, and macOS browsers do not allow arbitrary full-system desktop audio capture via WebRTC.
- **Single-Instance Backend Scaling**: Real-time STOMP delivery uses Spring's in-memory simple message broker (`RoomEventPublisher` sequence counters and `RateLimitingFilter` counters are also per-instance), so Render backend scaling is constrained to `1` instance unless replaced with an external STOMP broker relay and distributed rate limiter.
- **Render Cold Starts & Sleeping Schedulers**: On Render's free tier, idle sleep introduces cold-start latency on the first incoming request and pauses background `@Scheduled` jobs (`RoomCleanupScheduler`, `LiveKitModerationOutboxWorker`) until the instance receives traffic.
- **LiveKit Moderation Verification Scope**: Server-side moderation Twirp calls and transactional outbox recovery are verified in automated unit and Testcontainers integration tests using mocked HTTP responses; live LiveKit Cloud verification must be exercised against the deployed cloud project.

---

## License

Copyright (c) 2026 JamSync. All rights reserved.

JamSync is proprietary software. Although this repository is publicly accessible for viewing, public availability does not grant permission to use, copy, modify, distribute, sublicense, or commercially exploit the software or any portion of it.

No license or other rights are granted except where expressly authorized in writing by the copyright holder. See [LICENSE](LICENSE) for full terms.
