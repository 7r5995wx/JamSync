# JamSync

**Listen Together. Vibe Together.**

JamSync is a 100% web-based real-time audio sharing and listening party platform built with a **Java 21 / Spring Boot** backend, **LiveKit SFU** + **WebRTC** for low-latency audio transport, **STOMP WebSockets** for real-time room events, **PostgreSQL + Flyway** for relational persistence, **Redis** for live presence & token revocation, and a **Next.js + TypeScript + Tailwind CSS** studio frontend.

Hosts do not upload audio files, paste URLs, or manage playlists — they share audio directly from a browser tab (such as YouTube, Spotify Web, SoundCloud, or any web player) using browser-native WebRTC `getDisplayMedia`, and everyone in the room hears it in real time.

---

## Architecture Overview

```
┌───────────────────────────┐        REST + STOMP WS         ┌─────────────────────────────┐
│   Next.js Web Studio      │◄──────────────────────────────►│   Spring Boot 4.1 (Java 21) │
│   (TypeScript / Tailwind) │                                │   Auth, Rooms, Roles, Tokens │
└─────────────┬─────────────┘                                └──────┬──────────────┬───────┘
              │                                                     │              │
              │ WebRTC Stereo Opus                                  ▼              ▼
              │ (getDisplayMedia + LiveKit)                  ┌────────────┐ ┌────────────┐
              ▼                                              │ PostgreSQL │ │   Redis    │
┌───────────────────────────┐   STUN / TURN (NAT traversal)  │  (Flyway)  │ │ (Presence) │
│       LiveKit SFU         │◄──────────────────────────────►└────────────┘ └────────────┘
└───────────────────────────┘
```

- **Spring Boot** handles authentication, role-based room authorization, lifecycle state transitions (`CREATED → ACTIVE → ENDED`), LiveKit SFU JWT token issuance, invitation links, and WebSocket room events.
- **LiveKit SFU + Coturn** handles all real-time WebRTC audio transport. Continuous audio packets are never routed through Spring Boot REST controllers or persisted in PostgreSQL.

---

## Browser Audio Capture & Known Browser Limitations

JamSync captures broadcast audio directly in the browser using `navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, sampleRate: 48000 } })` and immediately stops the video track so only stereo audio is published to LiveKit.

- **Best Experience (Desktop Chrome / Edge)**: Supports **Browser Tab** audio capture (`Share tab audio`) on macOS, Windows, and Linux, plus **Entire Screen** audio capture where supported by the OS (Windows / ChromeOS).
- **Browser & OS Constraints**:
  - Safari and Firefox restrict tab/screen audio capture via `getDisplayMedia`.
  - macOS browsers restrict arbitrary full-system desktop audio capture via WebRTC; use **Browser Tab** sharing for reliable tab audio on macOS.
  - JamSync validates that an audio track is returned and **never falls back to your microphone**.

---

## Repository Structure

```
JamSync/
├── docker-compose.yml                 # PostgreSQL, Redis, LiveKit, Coturn, Backend, Frontend
├── .env.example                       # Environment variable template
├── infra/
│   ├── livekit/livekit.yaml           # LiveKit SFU server config
│   └── coturn/turnserver.conf         # Coturn STUN/TURN server config
├── backend/                           # Java 21 + Spring Boot Maven project
│   └── src/main/
│       ├── java/com/jamsync/
│       │   ├── config/                # Security, WebSocket, Redis, JPA, LiveKit configs
│       │   ├── auth/                  # Register, Login, Guest sessions, JWT, Logout revocation
│       │   ├── user/                  # User entity & profile endpoints
│       │   ├── room/                  # ListeningRoom, RoomInvitation, State Machine, Mapper
│       │   ├── participant/           # RoomParticipant, Join/Leave, Kick, Role updates
│       │   ├── streaming/             # StreamingProvider, LiveKit tokens, AudioCaptureSource
│       │   ├── websocket/             # STOMP auth interceptor & live room event publisher
│       │   ├── common/                # Global @RestControllerAdvice, DTO envelopes, validators
│       │   └── infrastructure/        # Redis presence/broadcast state & cleanup scheduler
│       └── resources/db/migration/    # Flyway V1__init_schema.sql
└── frontend/                          # Next.js App Router + TypeScript + Tailwind + LiveKit
```

---

## Key Backend Features

- **Authentication & Security**: BCrypt password hashing, stateless HS256 JWTs, Redis-backed logout token revocation (`jti`), scoped guest sessions for joining rooms, and STOMP WebSocket `CONNECT` authentication via `WebSocketAuthChannelInterceptor`.
- **Role-Based Authorization**: `HOST`, `CO_HOST`, `LISTENER`, and `ADMIN`. Host-only operations (start/end party, lock/unlock, kick participants, transfer host, generate invitations) are strictly enforced. Only `HOST` and `CO_HOST` receive LiveKit publish permissions.
- **Room Lifecycle State Machine**: Explicit `RoomLifecycleStateMachine` enforcing `CREATED → ACTIVE → ENDED` (and `CREATED → ENDED`) while rejecting invalid transitions with `409 Conflict`.
- **Normalized PostgreSQL Schema + Flyway**:
  - `users`, `listening_rooms`, `room_participants`, `room_invitations`
  - Partial unique indexes (`uk_active_room_user`, `uk_active_room_guest`) preventing duplicate active participation at the database level alongside pessimistic locking on room joins.
- **Web Audio Capture Capabilities**: `AudioCaptureSource` and `AudioSourceType` (`BROWSER_TAB_AUDIO`, `BROWSER_SYSTEM_AUDIO`) advertise supported browser capture options via `/api/v1/streaming/capabilities`.

---

## Running Locally

### Option 1: Full Stack with Docker Compose (Recommended)

Includes PostgreSQL 16, Redis 7, LiveKit SFU, Coturn TURN server, Spring Boot Backend, and Next.js Frontend:

```bash
cp .env.example .env
# Edit .env and replace placeholder passwords/keys before booting
docker compose up --build
```

- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:8080
- **Actuator Health / Probes**: http://localhost:8080/actuator/health (`/liveness`, `/readiness`)
- **LiveKit SFU**: ws://localhost:7880
- **Operations & Observability Guide**: [docs/OPERATIONS.md](docs/OPERATIONS.md)
- **Performance & Reliability Guide**: [docs/PERFORMANCE.md](docs/PERFORMANCE.md)
- **LiveKit Cloud Setup Guide**: [docs/LIVEKIT_CLOUD.md](docs/LIVEKIT_CLOUD.md)
- **Railway Deployment Guide**: [docs/RAILWAY_DEPLOYMENT.md](docs/RAILWAY_DEPLOYMENT.md)
- **Vercel Frontend Deployment Guide**: [docs/VERCEL_DEPLOYMENT.md](docs/VERCEL_DEPLOYMENT.md)
- **Production Networking, CORS, CSP & WebSocket Guide**: [docs/PRODUCTION_NETWORKING.md](docs/PRODUCTION_NETWORKING.md)
- **Production Service Integration Blueprint**: [docs/PRODUCTION_INTEGRATION.md](docs/PRODUCTION_INTEGRATION.md)

### Option 2: Backend & Frontend Dev Mode (No Docker Required)

The Spring Boot `dev` profile automatically uses embedded H2 (PostgreSQL compatibility mode) and an in-memory presence/revocation fallback when Redis is not running:

```bash
# Terminal 1 — Backend
cd backend
./mvnw spring-boot:run

# Terminal 2 — Frontend
cd frontend
npm install
npm run dev
```

---

## Running Tests

```bash
# Backend unit & integration tests
cd backend
./mvnw -B test

# Frontend unit tests, typecheck & production build
cd frontend
npm test
npx tsc --noEmit
npm run build
```

Integration tests in `JamSyncApiIntegrationTest` verify registration, login, guest invitation joining, duplicate participation prevention, role-based authorization (`403 Forbidden`), LiveKit token claims, host transfer, room lifecycle state machine (`409 Conflict` on invalid transitions), and JWT logout revocation. `PostgresTestcontainersIT` validates the Flyway PostgreSQL schema and partial unique indexes against a real PostgreSQL container when Docker is available.

### GitHub Actions CI

`.github/workflows/ci.yml` runs on pushes to `main` and development branches as well as pull requests targeting `main`:
- **Backend**: Java 21 (Temurin) + Maven cache → `cd backend && ./mvnw -B verify` (Surefire + Postgres/Redis Testcontainers)
- **Frontend**: Node.js 20 + npm cache (`frontend/package-lock.json`) → `npm ci`, `npm test`, `npx tsc --noEmit`, and `npm run build`

### Two-Browser End-to-End Audio Verification

When the full Docker Compose stack is running (`docker compose up -d --build`), you can execute the automated two-browser Chrome WebRTC audio E2E suite:

```bash
cd frontend
npm run test:e2e
```

This launches independent Chrome sessions using a local Web Audio synthesizer tab, verifies real `getDisplayMedia()` browser-tab capture through LiveKit SFU and Coturn TURN relay, measures non-silent audio energy at the listener `<audio>` element, and validates Co-Host playback, late joiner autoplay unlock, tab-close `onended`, refresh recovery, and error guards.

For final human audible playback verification:

1. **Host (Chrome / Edge Window 1)**: Register/sign in, create a listening room, click **Start Listening Party**, open a YouTube/Spotify Web tab in the same browser, click **Share Browser Tab Audio**, choose that tab in the picker with **Share tab audio** checked, and confirm **TRANSMITTING LIVE**.
2. **Listener (Chrome / Edge Incognito Window 2)**: Open the generated invitation link, join with a display name, and click **Enable Audio Playback** if the browser blocks autoplay.
3. **Verify**: Host audio is audible on speakers/headphones with zero duplicate playback; volume slider and mute toggle work; a third listener joining late hears the active stream; clicking **Stop Sharing Audio** (or stopping via the browser bar) returns the listener UI to **Host stopped sharing**; and network reconnect does not attach duplicate `<audio>` streams.

---

## Production Deployment Architecture

| Component | Platform | Configuration |
| :--- | :--- | :--- |
| Frontend (`frontend/`) | **Vercel** | Root directory `frontend`, Next.js App Router |
| Backend (`backend/`) | **Railway** | Root directory `backend`, Dockerfile + `backend/railway.toml`, `SPRING_PROFILES_ACTIVE=prod` |
| Database | **Railway PostgreSQL** | Flyway migrations (`V1__init_schema.sql`, `V2__performance_indexes.sql`), `ddl-auto: validate` |
| Cache & Presence | **Railway Redis** | `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD`, optional `SPRING_DATA_REDIS_SSL` |
| Real-Time Audio | **LiveKit Cloud** | `wss://<project>.livekit.cloud`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |

### Railway Backend Environment Variables (`SPRING_PROFILES_ACTIVE=prod`)

- `SPRING_PROFILES_ACTIVE=prod`
- `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` (or `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD`)
- `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` (plus `SPRING_DATA_REDIS_SSL=true` if TLS is enabled)
- `JWT_SECRET` (random secret, minimum 32 bytes; `ProductionSecurityValidator` rejects dev defaults in `prod`)
- `LIVEKIT_PUBLIC_URL` (`wss://<your-project>.livekit.cloud`), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
- `CORS_ALLOWED_ORIGINS` (`https://<your-app>.vercel.app`)
- `FRONTEND_BASE_URL` (`https://<your-app>.vercel.app`)

### Vercel Frontend Environment Variables

- `NEXT_PUBLIC_API_URL` (`https://<your-backend>.up.railway.app`)
- `NEXT_PUBLIC_WS_URL` (`https://<your-backend>.up.railway.app/ws` — defaults to `${NEXT_PUBLIC_API_URL}/ws` if omitted)
- `NEXT_PUBLIC_LIVEKIT_URL` (`wss://<your-project>.livekit.cloud`)

Never expose `JWT_SECRET`, `LIVEKIT_API_SECRET`, database passwords, or Redis passwords via `NEXT_PUBLIC_*`.
