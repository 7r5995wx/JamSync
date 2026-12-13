# JamSync Architecture

This document explains JamSync's system design, runtime boundaries, authentication model, room lifecycle state machine, real-time audio path, and durable LiveKit moderation architecture.

---

## 1. High-Level System Architecture

JamSync separates **control/state synchronization** (Spring Boot, PostgreSQL, Redis) from **real-time WebRTC audio transport** (LiveKit Cloud). Continuous audio frames flow directly between user browsers and LiveKit Cloud SFU and never pass through Spring Boot or get written to PostgreSQL or Redis.

```mermaid
flowchart TB
    subgraph Clients["Browser Clients (Chrome / Edge Desktop)"]
        Host["Host / Co-Host Browser<br/>getDisplayMedia() Tab Audio + LiveKit SDK"]
        Listener["Listener Browser<br/>LiveKit Audio Subscriber + STOMP Client"]
    end

    subgraph Vercel["Vercel"]
        NextJS["Next.js 15 App Router<br/>TypeScript Studio UI + CSP Headers"]
    end

    subgraph Render["Render (Single Instance)"]
        API["Spring Boot 4.1.1 (Java 21)<br/>REST Controllers + Security + Outbox Worker"]
        STOMP["In-Memory STOMP Broker<br/>/ws (SockJS) & /ws-native"]
    end

    subgraph Data["Managed Data Stores"]
        Neon[("Neon PostgreSQL<br/>Flyway V1-V3<br/>Relational Truth + Outbox")]
        Upstash[("Upstash Redis<br/>Presence, Broadcast 12h TTL,<br/>JWT jti Revocations")]
    end

    LiveKit["LiveKit Cloud<br/>WebRTC SFU + Twirp RoomService API"]

    Host -- "1. Pages / Assets" --> NextJS
    Listener -- "1. Pages / Assets" --> NextJS
    Host -- "2. REST API + STOMP (Bearer JWT)" --> API
    Listener -- "2. REST API + STOMP (Bearer JWT)" --> API
    API --- STOMP
    API -- "3. JPA + JDBC (TLS)" --> Neon
    API -- "4. StringRedisTemplate (TLS)" --> Upstash
    Host -- "5. Publish Opus Stereo Track" --> LiveKit
    Listener <-- "6. Subscribe Opus Audio Stream" --> LiveKit
    API -- "7. Outbox Worker: RemoveParticipant /<br/>UpdateParticipant / DeleteRoom (HTTPS Twirp)" --> LiveKit
```

---

## 2. Component Responsibilities

### 2.1 Frontend (`frontend/`)

- **App Router Pages**: Home/directory (`/`), auth (`/login`, `/register`), invitation join (`/join/[code]`), and live listening room studio (`/rooms/[roomCode]`).
- **Typed API Client (`frontend/src/lib/api.ts`)**: Attaches `Authorization: Bearer <token>` and `X-Correlation-Id` per request, resolves `NEXT_PUBLIC_API_URL` (rejecting insecure `http://` on HTTPS pages), and uses `fetch(..., { keepalive: true })` to send a best-effort broadcast stop signal if a host leaves mid-session.
- **STOMP WebSocket Client (`frontend/src/lib/ws.ts`)**: Connects via SockJS (`NEXT_PUBLIC_WS_URL` or `${NEXT_PUBLIC_API_URL}/ws`), sends `Authorization: Bearer <token>` in the STOMP `CONNECT` header, subscribes to `/topic/rooms/{ROOM_CODE}`, and supports auto-reconnect (`3000ms` delay, `10000ms` heartbeats).
- **LiveKit Client Manager (`frontend/src/lib/livekit.ts`)**: Manages `Room` instances using an epoch/sequence guard (`createDefaultLiveKitRoom` with `adaptiveStream: false`), encodes stereo Opus at `128,000 bps` (`AudioPresets.musicHighQualityStereo`, `dtx: false`, `red: false`) via `resolveAudioPublishOptions()`, hints `RTCRtpReceiver.jitterBufferTarget = 25` ms on subscribed audio receivers (`configureLowLatencyAudioReceiver`), and exposes WebRTC telemetry helpers (`getPublishedAudioTelemetry`, `getSubscribedAudioTelemetry`).
- **Audio Capture (`frontend/src/components/room/AudioShareControl.tsx`, `AudioVisualizer.tsx`, `rooms/[roomCode]/page.tsx`)**: Invokes `getDisplayMedia()` with raw stereo audio constraints (`echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false`, `channelCount: 2`, `sampleRate: 48000` plus `OverconstrainedError` fallback), stops the temporary video track immediately, aligns the UI target readout (`128 kbps`) to `JAMSYNC_AUDIO_TARGET_BITRATE_BPS`, keeps a single `AudioContext({ latencyHint: "interactive" })` per `mediaStream` in `AudioVisualizer`, and applies `BROADCAST_STARTED`/`BROADCAST_STOPPED` STOMP payloads immediately to room state.

### 2.2 Backend (`backend/src/main/java/com/jamsync/`)

| Package | Responsibility |
| :--- | :--- |
| `auth` | Registration, login (username or email), guest token issuance, stateless HS256 JWT creation/validation (`JwtTokenProvider`), and `jti` logout revocation (`TokenRevocationStore`) |
| `user` | Persistent `users` accounts (`HOST`, `ADMIN`) and `/api/v1/users/me` profile read/update |
| `room` | Room CRUD, invitation tokens, host transfer, lock toggle, pessimistic room locking on joins, `RoomAccessPolicy`, and `RoomLifecycleStateMachine` |
| `participant` | Active membership (`room_participants`), join/leave, kick, co-host promotion/demotion, and connection status updates |
| `streaming` | LiveKit token minting (`LiveKitTokenService`), broadcast state toggling, capture capabilities, ICE config, Twirp moderation client, and PostgreSQL outbox store/worker |
| `websocket` | `WebSocketConfig`, `WebSocketAuthChannelInterceptor`, post-commit `RoomEventPublisher`, and `/app/rooms/{roomCode}/vibe` handler |
| `infrastructure` | `RedisRoomPresenceStore` / `InMemoryRoomPresenceStore`, `PresenceStoreHealthIndicator`, and `RoomCleanupScheduler` |
| `observability` | `RequestCorrelationFilter`, `JamSyncStructuredLogFormatter`, `SensitiveDataRedactor`, `JamSyncMetrics`, and health indicators |

---

## 3. Authentication & Authorization Flow

JamSync supports two identity modes encoded in stateless HS256 JWTs (`JwtTokenProvider`):

1. **Registered Users (`HOST` or `ADMIN`)**:
   - Register via `POST /api/v1/auth/register` or sign in via `POST /api/v1/auth/login` (BCrypt password verification).
   - Default JWT TTL is `86400000 ms` (24 hours), carrying `sub` (`userId`), `username`, `role` (`HOST` or `ADMIN`), `guest=false`, and a unique `jti`.
2. **Scoped Guest Sessions (`guest=true`)**:
   - Issued when joining via `POST /api/v1/rooms/join` (without an existing token) or via `POST /api/v1/auth/guest`.
   - Default JWT TTL is `21600000 ms` (6 hours), carrying `sub` (`guest:<guestSessionId>`), `guestSessionId`, `username` (display name), `role=LISTENER`, `guest=true`, and `jti`.
   - Guests can join allowed rooms, listen, send vibes (`POST`/`SEND` to `/app/rooms/{roomCode}/vibe`), and leave, but cannot create rooms or perform host actions.

```mermaid
sequenceDiagram
    participant U as Client
    participant F as JwtAuthenticationFilter
    participant R as TokenRevocationStore (Redis)
    participant C as Controller / STOMP Interceptor

    U->>F: HTTP / STOMP CONNECT with Bearer JWT
    F->>F: Verify HMAC-SHA256 signature & expiration
    F->>R: isTokenRevoked(jti)?
    alt Token revoked or expired
        R-->>F: true
        F-->>U: 401 Unauthorized / STOMP ERROR
    else Valid active JWT
        R-->>F: false
        F->>C: Populate SecurityContext (JamSyncUserPrincipal)
        C->>C: Enforce role/room access & execute request
    end
```

On `POST /api/v1/auth/logout`, `AuthServiceImpl` stores the caller's `jti` in `TokenRevocationStore` with TTL equal to the token's remaining lifetime so Redis expires it automatically once past `exp`.

---

## 4. Listening Room Lifecycle & Roles

### 4.1 Room State Machine (`RoomLifecycleStateMachine`)

Rooms follow a strict state machine enforced before persisting status changes:

```mermaid
stateDiagram-v2
    [*] --> CREATED: POST /api/v1/rooms
    CREATED --> ACTIVE: POST /api/v1/rooms/{roomCode}/start (Host only)
    CREATED --> ENDED: POST /api/v1/rooms/{roomCode}/end or Stale Cleanup
    ACTIVE --> ENDED: POST /api/v1/rooms/{roomCode}/end (Host only)
```

Invalid transitions (for example, starting an `ENDED` room or publishing/joining an `ENDED` room) throw `InvalidRoomStateException` and return HTTP `409 Conflict`.

### 4.2 Participant Roles & Permissions (`ParticipantRole`)

| Action | `HOST` | `CO_HOST` | `LISTENER` |
| :--- | :---: | :---: | :---: |
| Start / End Party | Yes | No | No |
| Lock / Unlock Room | Yes | No | No |
| Transfer Host | Yes | No | No |
| Promote / Demote `CO_HOST` | Yes | No | No |
| Create Invitation Links | Yes | No | No |
| Kick Participant (`CO_HOST` or `LISTENER`; `HOST` cannot be kicked) | Yes | No | No |
| Publish Audio (LiveKit `canPublish`) | Yes | Yes | No |
| Subscribe Audio (`canSubscribe`) | Yes | Yes | Yes |
| Send Room Vibes (STOMP) | Yes | Yes | Yes |

### 4.3 Background Room Cleanup (`RoomCleanupScheduler`)

Enabled via `@EnableScheduling` (`JpaConfig`), `RoomCleanupScheduler` runs every `15 minutes` (`PT15M`):
1. Deletes expired `room_invitations` (`expires_at < now`).
2. Automatically ends stale `CREATED` rooms older than `jamsync.room.stale-created-room-hours` (`24` hours default), updating their PostgreSQL status (`ENDED`) and participant records (`LEFT`), clearing their Redis presence and broadcast state, and resetting `RoomEventPublisher` WebSocket sequences. (`DELETE_ROOM` LiveKit moderation is enqueued by the normal `RoomServiceImpl.endParty()` room-ending flow, not by `RoomCleanupScheduler`.)

---

## 5. Audio Capture & LiveKit Streaming Flow

```mermaid
sequenceDiagram
    participant H as Host Browser
    participant B as Spring Boot Backend
    participant R as Upstash Redis
    participant L as LiveKit Cloud SFU
    participant S as Listener Browser

    H->>B: POST /api/v1/streaming/rooms/{code}/token
    B-->>H: LiveKit JWT (TTL 300s, canPublish=true)
    H->>B: POST /api/v1/streaming/rooms/{code}/broadcast (broadcasting=true)
    B->>R: Set jamsync:room:broadcast:{roomId} (TTL 12h)
    B-->>S: STOMP BROADCAST_STARTED (afterCommit)
    H->>H: navigator.mediaDevices.getDisplayMedia() -> stop video track
    H->>L: Connect & Publish Stereo Opus Track
    S->>B: POST /api/v1/streaming/rooms/{code}/token
    B-->>S: LiveKit JWT (TTL 300s, canSubscribe=true, canPublish=false)
    S->>L: Connect & Subscribe to Audio Track
```

- **Token Issuance (`LiveKitTokenService`)**: Signs short-lived HS256 LiveKit access tokens (`300s` default via `LIVEKIT_TOKEN_TTL_SECONDS`) scoped to exact room code (`video.room`), participant UUID identity (`sub`), and `canPublish` based on active PostgreSQL role (`HOST`/`CO_HOST`).
- **Opus 128 kbps Stereo & Jitter-Buffer Tuning**: Publishing configures `AudioPresets.musicHighQualityStereo` (`128,000 bps`), `dtx: false`, `red: false` (eliminating RFC 2198 redundant-packet bandwidth doubling), and adaptive stereo (`forceStereo: false` when `channelCount === 1`). `GET /api/v1/streaming/capabilities` advertises `"Opus Stereo (48kHz)"` and `128` kbps (`StreamingServiceImpl`). Subscribers hint `RTCRtpReceiver.jitterBufferTarget = 25` ms where supported without disabling adaptive jitter buffering.
- **ICE Servers (`/api/v1/streaming/ice-servers`)**: Supplies configured STUN (`jamsync.ice.stun-url`) and optional TURN credentials when configured (for local Docker Coturn; LiveKit Cloud manages production WebRTC relay natively).

---

## 6. Data Storage Responsibilities (PostgreSQL vs. Redis)

| Data Domain | Store | Key / Table | Persistence & Behavior |
| :--- | :--- | :--- | :--- |
| **Users & Credentials** | PostgreSQL | `users` | Durable accounts with unique email/username |
| **Listening Rooms** | PostgreSQL | `listening_rooms` | Room metadata, unique `room_code`, visibility (`PUBLIC`/`PRIVATE`), `is_locked`, status |
| **Participants** | PostgreSQL | `room_participants` | Membership history; partial unique indexes `uk_active_room_user` and `uk_active_room_guest` where `left_at IS NULL` prevent duplicate active joins |
| **Invitations** | PostgreSQL | `room_invitations` | Expiring invite tokens linked to rooms |
| **Moderation Outbox** | PostgreSQL | `livekit_moderation_outbox` | Durable LiveKit moderation queue with partial unique active-op index `uk_livekit_outbox_active_op` |
| **Live Room Presence** | Redis | `jamsync:room:presence:{roomId}` | Hash of `participantId -> displayName` with `12h` TTL |
| **Active Broadcast State** | Redis | `jamsync:room:broadcast:{roomId}` | JSON state (`participantId`, `displayName`, `sourceType`, `sourceLabel`, `startedAt`) with `12h` TTL |
| **Revoked JWTs** | Redis | `jamsync:revoked-jwt:{jti}` | Key stored with remaining JWT lifetime TTL until expiry |

In `dev` profile (`jamsync.redis.enabled=false`), `InMemoryRoomPresenceStore` and `InMemoryTokenRevocationStore` act as automatic single-process fallbacks.

---

## 7. Transactional LiveKit Moderation Outbox

Simply updating PostgreSQL when kicking a user, demoting a co-host, or ending a room is insufficient if an already-issued LiveKit participant keeps streaming audio. Direct synchronous HTTP calls inside a database transaction would also risk either rolling back DB state on transient network failure or kicking a user on a rolled-back transaction.

JamSync solves this with a transactional PostgreSQL outbox (`V3__livekit_moderation_outbox.sql`):

1. **Enqueue Atomically**: Inside the same DB transaction as the kick, role demotion, host transfer, room end, or room leave (`ParticipantServiceImpl`, `RoomServiceImpl`), `LiveKitModerationOutboxStore.enqueue(...)` inserts or coalesces a row in `livekit_moderation_outbox` (`REMOVE_PARTICIPANT`, `DEMOTE_CO_HOST`, or `DELETE_ROOM`) guarded by `uk_livekit_outbox_active_op`.
2. **Post-Commit Trigger**: `LiveKitModerationOutboxDispatcher` registers a `TransactionSynchronization.afterCompletion(STATUS_COMMITTED)` hook via `LiveKitRoomModerationService.runAfterCommit(...)`, then performs the initial `dispatchEntryById` execution synchronously on the committing request thread after PostgreSQL commits. Rolled-back transactions leave zero outbox entries and trigger zero LiveKit API calls.
3. **Durable Retry & Lease Recovery**:
   - `LiveKitModerationOutboxWorker` polls every `5000ms` (and also handles immediate post-commit dispatches) using PostgreSQL `FOR UPDATE SKIP LOCKED` (`lockDueEntries`, `lockDueEntryById`) with a `30000ms` lease (`locked_until`).
   - Transient network or Twirp `5xx`/`429` errors trigger exponential backoff (`5000ms` base up to `300000ms` max) up to `8` attempts before moving the entry to `DEAD_LETTER`.
   - `404` / not-found LiveKit responses are treated idempotently as `ALREADY_ABSENT` (completed).

---

## 8. Architectural Tradeoffs & Current Constraints

- **Single-Instance Backend Assumption**:
  - `WebSocketConfig` configures Spring's in-memory `enableSimpleBroker("/topic", "/queue")` rather than an external STOMP relay broker.
  - `RoomEventPublisher` sequence numbers (`ConcurrentHashMap`) and `RateLimitingFilter` counters (`ConcurrentHashMap`) live in JVM memory.
  - Deploying more than one Render backend replica requires switching to an external STOMP broker relay and Redis-backed rate limiting.
- **Transient Room Event Delivery**: STOMP room events (`RoomEventPublisher.publish`) fire in `afterCommit()` and are delivered to currently connected subscribers; clients resynchronize full room/participant state via REST `GET` endpoints after reconnects.
- **Auth Token Storage**: The frontend stores JWTs in browser `localStorage` (`jamsync_access_token`) for cross-origin Authorization header authentication rather than SameSite cookies.
- **SFU WAN Transit**: All real-time audio currently transits LiveKit SFU (`Host -> SFU -> Listeners`); direct local Wi-Fi audio streaming without internet is planned for a future JamSync 2.0 milestone rather than implemented in v2.0 Milestones 1–2.
