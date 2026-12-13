# JamSync

**Listen Together. Vibe Together.**

JamSync is a real-time listening party platform where a host shares live browser-tab audio over WebRTC and listeners join synchronized listening rooms together.

Hosts do not upload audio files, paste stream URLs, or maintain server-hosted playlists. JamSync captures stereo browser-tab audio via `getDisplayMedia()`, distributes low-latency audio through LiveKit Cloud, and synchronizes room state, moderation, and reactions using Spring Boot and STOMP WebSockets.

---

## Screenshots

### Landing & Room Directory
![JamSync Landing & Live Room Directory](docs/assets/landing-directory.png)

### Host Broadcast Console
![JamSync Host Broadcast Console](docs/assets/host-studio.png)

### Listener Deck & Room Notes
![JamSync Listener Stage](docs/assets/listener-deck.png)

---

## Core Features

- **Browser-Tab Audio Capture**: Captures stereo audio (`channelCount: 2`, `48 kHz`) via `navigator.mediaDevices.getDisplayMedia()` with speech DSP disabled (`echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false`), stops the video track immediately, and encodes stereo Opus at a `128,000 bps` target (`AudioPresets.musicHighQualityStereo`) with `red: false` and `dtx: false`. Never falls back to a microphone.
- **Public & Private Rooms**: Create public directory rooms or private invite-only rooms with configurable capacity limits and explicit lifecycle states (`CREATED -> ACTIVE -> ENDED`, or `CREATED -> ENDED`).
- **Role-Based Controls**: Room roles for `HOST`, `CO_HOST`, and `LISTENER` (plus `ADMIN` for private Actuator endpoints). Only `HOST` and `CO_HOST` receive LiveKit publish grants.
- **Host Moderation**: Start or end sessions, lock room entry, promote or demote co-hosts, transfer host ownership, kick participants, and generate expiring invitation links.
- **Registered & Guest Sessions**: BCrypt-hashed accounts with HS256 JWTs (`24h` default TTL) alongside scoped guest sessions (`6h` default TTL) for quick entry by room code or invite link.
- **Real-Time Room Sync**: STOMP over SockJS (`/ws`) and native WebSockets (`/ws-native`) deliver join/leave events, broadcast state updates, reactions, and room chat.
- **Security & Moderation Reliability**: Production startup validation (`ProductionSecurityValidator`) for PostgreSQL TLS, Redis TLS/auth, non-default secrets, and strict CORS; Redis `jti` token revocation on logout; and a PostgreSQL moderation outbox (`livekit_moderation_outbox`) with retry and dead-letter handling.

---

## Technology Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend** | Next.js 15 (`^15.1.6`), React 19, TypeScript (`^5.7.2`), Tailwind CSS v4, `livekit-client` (`^2.9.1`), `@stomp/stompjs`, `sockjs-client` | Studio UI, browser-tab audio capture, WebRTC playback, STOMP sync |
| **Backend** | Java 21, Spring Boot `4.1.1`, Spring Security, Spring Data JPA, Spring WebSocket/STOMP, Flyway, Micrometer Prometheus | Auth, room lifecycle, moderation outbox, LiveKit token minting, STOMP events |
| **Database** | PostgreSQL (`V1`–`V3` Flyway migrations) | Users, rooms, active participant constraints, invitations, moderation outbox |
| **Cache & Ephemeral State** | Redis | Room presence hashes, active broadcast metadata (`12h` TTL), revoked JWT `jti` keys |
| **Audio Transport** | LiveKit WebRTC SFU (plus Coturn TURN for local Docker Compose) | Low-latency Opus audio distribution |

---

## High-Level Architecture

```mermaid
flowchart LR
    Browser["Browser (Host / Listener)<br/>getDisplayMedia() + LiveKit SDK + STOMP"]
    Vercel["Vercel<br/>Next.js 15 Frontend"]
    Render["Render (1 Instance)<br/>Spring Boot 4.1.1 (Java 21)"]
    Neon[("Neon PostgreSQL<br/>Relational State + Outbox")]
    Upstash[("Upstash Redis<br/>Presence, Broadcasts, Revoked JWTs")]
    LiveKit["LiveKit Cloud<br/>WebRTC SFU + Twirp API"]

    Browser -- "HTTPS Pages" --> Vercel
    Browser -- "REST + STOMP /ws (Bearer JWT)" --> Render
    Browser <-- "WebRTC Opus Audio (300s Token)" --> LiveKit
    Render -- "JDBC + TLS (Flyway)" --> Neon
    Render -- "Lettuce + TLS" --> Upstash
    Render -- "HTTPS Twirp Moderation" --> LiveKit
```

- **Spring Boot (`backend/`)** acts as the authoritative control plane for authentication, room permissions, LiveKit token minting, STOMP events, and transactional LiveKit moderation.
- **PostgreSQL** stores durable relational records (`users`, `listening_rooms`, `room_participants`, `room_invitations`, `livekit_moderation_outbox`).
- **Redis** stores transient room presence (`jamsync:room:presence:*`), active broadcast state (`jamsync:room:broadcast:*`), and logged-out JWT revocations (`jamsync:revoked-jwt:*`).
- **LiveKit Cloud** routes live WebRTC audio directly between participant browsers; audio streams do not pass through Spring Boot, PostgreSQL, or Redis.
- **Next.js (`frontend/`)** renders the Listening Lounge studio and handles browser-tab audio capture and playback controls.

---

## Production Deployment

| Component | Hosting | URL |
| :--- | :--- | :--- |
| **Frontend** | Vercel | https://jam-sync-sigma.vercel.app |
| **Backend API** | Render | https://jamsync-backend-23ze.onrender.com |
| **Health Endpoint** | Render (Spring Actuator) | https://jamsync-backend-23ze.onrender.com/actuator/health |
| **Database** | Neon PostgreSQL | Managed (`sslmode=require`, `ddl-auto: validate`) |
| **Cache** | Upstash Redis | Managed (`SPRING_DATA_REDIS_SSL=true`) |
| **Audio SFU** | LiveKit Cloud | Managed (`wss://`, `300s` token TTL) |

---

## Local Development

### Prerequisites

- **Java 21** (uses bundled `./mvnw` inside `backend/`)
- **Node.js `26.x`** (for `frontend/`)
- **Docker & Docker Compose** (optional for full-stack Docker setup and backend Testcontainers integration tests)
- **Desktop Chrome or Edge** (required when testing browser-tab audio sharing)

### Option 1: Fast Dev Mode (`dev` Profile, No Docker Required)

The backend defaults to `dev` (`H2` in-memory PostgreSQL mode and in-memory presence/revocation stores when `REDIS_ENABLED=false`):

```bash
# Terminal 1 — Backend (http://localhost:8080)
cd backend
./mvnw spring-boot:run

# Terminal 2 — Frontend (http://localhost:3000)
cd frontend
npm ci
npm run dev
```

### Option 2: Full Stack with Docker Compose

Starts PostgreSQL 16, Redis 7, LiveKit Server v1.8, Coturn TURN, Spring Boot (`docker` profile with Flyway), and Next.js:

```bash
cp .env.example .env
# Replace placeholder passwords and secrets in .env before starting
docker compose up --build
```

- Frontend: `http://localhost:3000`
- Backend API & Health: `http://localhost:8080` (`/actuator/health`)
- Local LiveKit SFU: `ws://localhost:7880`

---

## Environment Configuration

Never commit `.env` files with real credentials or place server secrets inside `NEXT_PUBLIC_*` variables.

### Backend (`backend/src/main/resources/application.yml`, `application-prod.yml`)

| Variable | Purpose | Production Requirement |
| :--- | :--- | :--- |
| `SPRING_PROFILES_ACTIVE` | Active profile (`dev`, `docker`, `prod`) | `prod` |
| `PORT` / `SERVER_PORT` | HTTP listen port (`8080` fallback) | Platform-injected |
| `SPRING_DATASOURCE_URL` | PostgreSQL JDBC URL (or `PGHOST`, `PGPORT`, `PGDATABASE`, `PGSSLMODE`) | Required; `sslmode=require` (or `verify-ca`/`verify-full`) |
| `SPRING_DATASOURCE_USERNAME` / `SPRING_DATASOURCE_PASSWORD` | Database credentials (or `PGUSER`, `PGPASSWORD`) | Required |
| `SPRING_DATA_REDIS_HOST`, `SPRING_DATA_REDIS_PORT`, `SPRING_DATA_REDIS_USERNAME`, `SPRING_DATA_REDIS_PASSWORD`, `SPRING_DATA_REDIS_SSL` | Redis host, port, username, password, TLS toggle (or `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` / `SPRING_DATA_REDIS_URL`) | Required with TLS enabled and non-empty password |
| `JWT_SECRET` | HS256 JWT signing key (minimum 32 bytes; dev defaults rejected in `prod`) | Required |
| `JWT_EXPIRATION_MS`, `GUEST_JWT_EXPIRATION_MS` | Registered (`86400000`) and guest (`21600000`) token TTLs | Optional |
| `LIVEKIT_URL`, `LIVEKIT_PUBLIC_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | LiveKit Cloud WSS URL and API credentials | Required (`wss://...`) |
| `LIVEKIT_TOKEN_TTL_SECONDS`, `LIVEKIT_HEALTH_PROBE_ENABLED` | LiveKit token TTL (`300` s default) and SFU health probe toggle (`true` in `prod`) | Optional |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowed frontend origins (no wildcards `*`) | Required (`https://jam-sync-sigma.vercel.app`) |
| `FRONTEND_BASE_URL` | Base origin used when generating invitation links | Required (`https://jam-sync-sigma.vercel.app`) |
| `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, `JAMSYNC_TURN_PASSWORD` | Custom ICE STUN/TURN settings (for local Docker Coturn) | Optional |

### Frontend (`frontend/`)

| Variable | Purpose | Production Example |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Backend base HTTPS URL | `https://jamsync-backend-23ze.onrender.com` |
| `NEXT_PUBLIC_WS_URL` | SockJS/STOMP endpoint URL (defaults to `${NEXT_PUBLIC_API_URL}/ws`) | `https://jamsync-backend-23ze.onrender.com/ws` |
| `NEXT_PUBLIC_LIVEKIT_URL` | Fallback LiveKit WSS URL | `wss://<project>.livekit.cloud` |
| `NEXT_CSP_REPORT_ONLY` | Serves CSP in report-only mode when `"true"` | Unset / `false` |

---

## JamSync 2.0 Audio Encoding & Latency Improvements

### Audio Encoding Configuration

- **Opus Stereo at 128 kbps**: Host publishing uses `AudioPresets.musicHighQualityStereo` (`128,000 bps` target maximum bitrate) and aligns `GET /api/v1/streaming/capabilities` (`recommendedBitrateKbps: 128`) and the Host Broadcast Console banner (`Opus Stereo (48kHz) · 128 kbps`) to the actual encoder configuration.
- **Stereo Preservation & Fallback**: Requests stereo capture (`channelCount: 2`, `sampleRate: 48000`) with echo cancellation, noise suppression, auto-gain control, and DTX disabled (`dtx: false`). `resolveAudioPublishOptions()` preserves `forceStereo: true` where supported (or when channel count is unreported) and adapts gracefully to `forceStereo: false` if a captured source reports `channelCount === 1`, with an `OverconstrainedError` fallback during capture.
- **Opus RED Disabled (`red: false`)**: Explicitly enabling RFC 2198 Opus RED alongside `forceStereo: true` and `128,000 bps` caused Chrome and LiveKit Server to negotiate redundant payload type `63` ahead of primary Opus (`111`), roughly doubling transmitted wire bitrate to `258.57 kbps`. Disabling RED (`red: false`, matching LiveKit's stereo default) eliminates duplicate RTP frame overhead and brings measured outgoing bitrate cleanly to `128.30–128.98 kbps` (`~50%` bandwidth reduction).

### End-to-End Latency Optimizations

- **Receiver Jitter-Buffer Target (`25 ms`)**: Subscribed `RemoteAudioTrack` receivers configure `RTCRtpReceiver.jitterBufferTarget = 25` ms where supported (`configureLowLatencyAudioReceiver()`), guiding Chromium's adaptive NetEq buffer toward a low-latency music floor while retaining adaptive expansion and `useinbandfec=1` loss resilience.
- **Audio-Only Room Setup**: Disabled unused video `adaptiveStream: false` in `createDefaultLiveKitRoom()`.
- **Immediate STOMP Broadcast Sync**: Updated `/rooms/[roomCode]` to apply `BROADCAST_STARTED` and `BROADCAST_STOPPED` STOMP payloads (and host `updateBroadcastState()` session responses) directly into room state rather than waiting on a sequential `refreshRoom()` REST round-trip before flipping the listener UI.
- **Persistent Visualizer `AudioContext`**: `AudioVisualizer` now initializes a single `AudioContext({ latencyHint: "interactive" })` per `mediaStream` lifecycle instead of tearing down and recreating it on `active` state toggles.

### Measured Local Results (Milestone 2)

Measured locally using `livekit-server` v1.14.0 (`127.0.0.1`), Spring Boot (`dev`), Next.js (`next start`), and Google Chrome sharing synthetic `1000 Hz` / `1500 Hz` stereo bursts every `2.2 s` across one host and two concurrent listeners on loopback (`0–3 ms` ICE pair RTT, no speaker/Bluetooth downstream sink):

| Metric | Before | After |
|---|---:|---:|
| Host capture → Listener L1 median | 70 ms | 58 ms |
| Host capture → Listener L1 p95 | 70 ms | 59 ms |
| Host capture → Listener L2 median | 70 ms | 70 ms |
| Host capture → Listener L2 p95 | 81 ms | 75 ms |
| Source tab → Listener L1 | 141 ms | 133 ms |
| Source tab → Listener L2 | 143 ms | 145 ms |

Observed latency varies by listener and measurement run (for example, Listener L2 median remained `70 ms` and Source tab → Listener L2 measured `145 ms` vs `143 ms` while L2 p95 tightened from `81 ms` to `75 ms`). On the optimized run, WebRTC `inbound-rtp` and `media-playout` reported `avgJitterBufferTargetDelayMs = 25.00 ms`, `avgPlayoutDelayMs = 42.06 ms`, `0` lost packets, and `0` concealed samples across both listeners at `128.36–128.37 kbps`.

> [!NOTE]
> These measurements reflect **local loopback LiveKit SFU** behavior in Google Chrome only. Production LiveKit Cloud WAN RTT, network jitter, TURN relays, OS audio loopback, and external Bluetooth A2DP sinks add downstream latency outside local loopback measurements; production LiveKit Cloud latency was not measured here, and the previously reported 1–2 second real-world production delay is not claimed to have been eliminated.

---

## Testing & Verification Summary

Latest local verification runs completed on JamSync 2.0:

- **Frontend unit tests (`cd frontend && npm test`)**: `35/35` passed
- **Frontend TypeScript check (`cd frontend && npx tsc --noEmit`)**: passed
- **Frontend production build (`cd frontend && npm run build`)**: passed
- **Audio E2E suite (`cd frontend && npm run test:e2e`, against local `livekit-server` v1.14.0, Spring Boot `dev`, and `next start`)**: `18/18` passed
- **Backend Maven unit/integration suite (`cd backend && ./mvnw -B test`)**: `90/90` passed
- **Backend full Testcontainers verification (`cd backend && ./mvnw -B verify`)**: not run (Docker was unavailable in the local test environment)

## Testing Commands

```bash
# Backend unit & integration tests (Surefire)
cd backend && ./mvnw -B test

# Backend full verification including PostgreSQL/Redis Testcontainers (requires Docker)
cd backend && ./mvnw -B verify

# Frontend unit tests
cd frontend && npm test

# Frontend TypeScript check and production build
cd frontend && npx tsc --noEmit && npm run build
```

With Docker Compose running (`docker compose up -d --build`), run the local Chrome WebRTC audio E2E suite:

```bash
cd frontend && npm run test:e2e
```

---

## Additional Documentation

- [Architecture](docs/ARCHITECTURE.md) — system boundaries, auth flows, room state machine, browser-tab audio pipeline, and outbox design
- [Development](docs/DEVELOPMENT.md) — local setup, test suites, endpoint map, and troubleshooting
- [Deployment](docs/DEPLOYMENT.md) — Vercel, Render, Neon, Upstash, LiveKit Cloud configuration, Flyway migrations, and rollback notes
- [Security](docs/SECURITY.md) — authentication, RBAC, rate limiting, `ProductionSecurityValidator`, CORS/CSP, and known security limitations
- [Operations](docs/OPERATIONS.md) — Actuator endpoints, Prometheus metrics, structured JSON logs, outbox dead-letter recovery, and runbooks
- [Performance](docs/PERFORMANCE.md) — local Docker Compose benchmark baseline and load test scripts (`scripts/perf/`)

---

## Known Limitations

- **Browser Tab-Audio Compatibility & Test Coverage**: `getDisplayMedia()` browser-tab audio capture is supported on Desktop Chrome and Desktop Edge. Google Chrome was used for live browser verification; Safari, Firefox, and Edge were not fully verified live (`safaridriver` requires enabling Remote Automation, and Edge and Firefox were not installed on the local verification host). Safari and Firefox also restrict tab/system audio capture under `getDisplayMedia()`.
- **Cloud WAN & Production Latency Unverified**: Audio latency benchmarks were conducted only over local loopback (`livekit-server` v1.14.0). LiveKit Cloud WAN RTT, jittery public internet conditions, and TURN-relayed production latency were not measured live.
- **Direct Local Wi-Fi Transport Not Yet Implemented**: Audio currently traverses the LiveKit WebRTC SFU even when host and listeners are on the same local network; local Wi-Fi streaming without internet is a planned future JamSync 2.0 milestone.
- **Single-Instance Backend Scaling**: STOMP brokering (`enableSimpleBroker`), sequence tracking, and per-IP `RateLimitingFilter` counters run in JVM memory, limiting the backend to `1` Render instance until replaced with an external STOMP broker relay and Redis-backed rate limiting.
- **Render Cold Starts & Sleeping Schedulers**: On Render's free tier, idle instances spin down, introducing cold-start latency on initial requests and pausing scheduled background jobs (`RoomCleanupScheduler`, `LiveKitModerationOutboxWorker`) until woken by traffic.
- **LiveKit Cloud Moderation Verification Scope**: Server-side LiveKit Twirp moderation (`RemoveParticipant`, `UpdateParticipant`, `DeleteRoom`) and unredeemed-token `nbf` cutoff fallback behavior are verified in unit and Testcontainers tests using mocked HTTP responses, not independently verified against live LiveKit Cloud.

---

## License

Copyright (c) 2026 JamSync. All rights reserved.

JamSync is proprietary software. Although this repository is publicly accessible for viewing, public availability does not grant permission to use, copy, modify, distribute, sublicense, or commercially exploit the software or any portion of it.

No license or other rights are granted except where expressly authorized in writing by the copyright holder. See [LICENSE](LICENSE) for full terms.
