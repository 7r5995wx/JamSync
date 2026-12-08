# JamSync Security Architecture & Hardening

This document describes JamSync's authentication, authorization, transport security, LiveKit moderation enforcement, data protection controls, and explicit known security limitations.

---

## 1. Security Model Overview

JamSync enforces defense-in-depth across three runtime boundaries:
1. **Browser & Frontend (`frontend/`)**: Strict CSP and browser security headers, HTTPS/WSS origin enforcement in client URL resolvers, and no server secrets in client bundles.
2. **Backend API & STOMP Broker (`backend/`)**: Stateless JWT authentication with Redis revocation, BCrypt password hashing, explicit role checks, per-IP rate limiting, strict non-wildcard CORS, and startup fail-fast validation in `prod`.
3. **Media Plane (`LiveKit Cloud`)**: Short-lived (`300s` default) least-privilege `VideoGrants` tokens, server-side Twirp moderation (`RemoveParticipant`, `UpdateParticipant`, `DeleteRoom`), and a transactional PostgreSQL moderation outbox.

---

## 2. Authentication, Sessions & Rate Limiting

### 2.1 Password & Token Security

- **Password Storage**: Passwords are hashed using `BCryptPasswordEncoder` (`SecurityConfig`). Raw passwords and secrets are never persisted or serialized.
- **Stateless HS256 JWTs (`JwtTokenProvider`)**:
  - Signed with `JWT_SECRET` (minimum 32 bytes; `ProductionSecurityValidator` rejects development defaults or short keys in `prod`).
  - Registered accounts (`UserRole.HOST`, `UserRole.ADMIN`) receive `24h` tokens (`JWT_EXPIRATION_MS: 86400000`) with claims `sub` (`userId`), `username`, `role` (`HOST` or `ADMIN`), `guest=false`, and a UUID `jti`.
  - Guest listeners receive `6h` tokens (`GUEST_JWT_EXPIRATION_MS: 21600000`) with `sub` (`guest:<guestSessionId>`), `guestSessionId`, `username` (display name), `role=LISTENER`, `guest=true`, and `jti`.
- **Logout Revocation (`TokenRevocationStore`)**:
  - Calling `POST /api/v1/auth/logout` stores `jamsync:revoked-jwt:{jti}` in Redis (`RedisTokenRevocationStore`) for the token's remaining lifetime.
  - `JwtAuthenticationFilter` checks revocation status on every HTTP request; `WebSocketAuthChannelInterceptor` checks the JWT on STOMP `CONNECT`.

### 2.2 Per-IP Rate Limiting (`RateLimitingFilter`)

`RateLimitingFilter` applies fixed `60-second` window limits per IP address using `request.getRemoteAddr()`. In `prod`, `application-prod.yml` configures Tomcat's `server.forward-headers-strategy: native` so `remoteAddr` reflects forwarded client IPs from trusted reverse proxies listed in `server.tomcat.remoteip.internal-proxies`:
- `POST /api/v1/auth/login`, `POST /api/v1/auth/register`, `POST /api/v1/auth/guest`: **`30` requests/min** (`jamsync.security.rate-limit.auth-requests-per-minute`)
- `POST /api/v1/rooms/join` and `GET /api/v1/rooms/invitations/**`: **`60` requests/min** (`jamsync.security.rate-limit.join-requests-per-minute`)
- Exceeded windows return HTTP `429 Too Many Requests` (`RATE_LIMIT_EXCEEDED`) with `Retry-After` and `X-Correlation-Id`.

> [!NOTE]
> `RateLimitingFilter` uses an in-memory `ConcurrentHashMap` bucket map on the single Render backend instance, and client IP attribution depends on Render's proxy headers matching Tomcat's configured `internal-proxies`. Moving to multiple backend replicas requires replacing it with a distributed Redis rate limiter.

---

## 3. Authorization & Real-Time Channel Security

### 3.1 HTTP Endpoint Policy (`SecurityConfig`)

- **Publicly Accessible**: `/actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness` (unauthenticated requests return `{"status":"UP"}` only; `details: when_authorized` requires `ROLE_ADMIN`), `/ws/**`, `/ws-native/**`, auth endpoints (`/api/v1/auth/register`, `/api/v1/auth/login`, `/api/v1/auth/guest`), public room discovery (`/api/v1/rooms/public`, `/api/v1/rooms/invitations/**`, `GET /api/v1/rooms/*`, `GET /api/v1/rooms/*/participants`), `POST /api/v1/rooms/join`, and `GET /api/v1/streaming/capabilities`.
- **Private Observability**: `/actuator/**` (including `/actuator/info`, `/actuator/metrics/**`, `/actuator/prometheus`) requires `ROLE_ADMIN`.
- **Authenticated Mutating Operations**: Room creation, start/end, lock, invitations, host transfer, leave, role changes, participant kick, and LiveKit token/broadcast APIs require valid authentication and service-layer room authorization (`HOST`, `CO_HOST`, or active participant checks).

### 3.2 STOMP WebSocket Security (`WebSocketAuthChannelInterceptor`)

- **`CONNECT`**: Requires a valid, non-revoked `Authorization: Bearer <token>` STOMP header.
- **`SUBSCRIBE` (`/topic/rooms/{roomCode}`)**: Verifies that private rooms cannot be subscribed to by users/guests without an active participant record in that room.
- **`SEND` (`/app/rooms/{roomCode}/vibe`)**: Verifies room existence, non-`ENDED` room state, and active participant membership.

---

## 4. Production Transport, TLS & Origin Security

### 4.1 Startup Fail-Fast Validation (`ProductionSecurityValidator`)

Active in `@Profile("prod")`, `ProductionSecurityValidator` halts application startup (`IllegalStateException`) if any production security invariant fails:
- **JWT**: `JWT_SECRET` must be non-blank, >= 32 UTF-8 bytes, and not a dev placeholder.
- **PostgreSQL TLS**: Rejects empty/loopback hosts, rejects `sslmode=disable`/`allow` or `ssl=false`, and requires `PGSSLMODE=require` (`require`, `verify-ca`, or `verify-full`, or explicit `ssl=true`) for external hosts such as Neon (silent `prefer` or omitted `sslmode` is rejected).
- **Redis TLS & Auth**: Requires `rediss://` or `spring.data.redis.ssl.enabled=true` and non-empty password for external Redis hosts (Upstash); rejects insecure `redis://` URIs, localhost, and empty passwords.
- **LiveKit**: Rejects dev keys/secrets (`devkey` or <32 bytes), rejects loopback hosts, requires `wss://` for `LIVEKIT_PUBLIC_URL`, and requires `wss://` or `https://` for `LIVEKIT_URL`.
- **CORS & Invites**: Rejects missing, wildcard (`*`), path-bearing, or non-HTTPS origins in `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL`.
- **TURN/STUN**: Rejects local/loopback `JAMSYNC_TURN_URL` or `JAMSYNC_STUN_URL` in `prod`.

### 4.2 HTTP & Browser Security Headers

- **Backend (`SecurityConfig`)**:
  - Strict CORS matching `sanitizeAllowedOrigins` (wildcards throw at startup). `allowCredentials=false` for REST `/**` (Bearer token auth) and `allowCredentials=true` strictly on explicit origins for `/ws/**` SockJS compatibility.
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, and `Referrer-Policy: strict-origin-when-cross-origin`.
- **Frontend (`frontend/src/lib/securityHeaders.ts`, `frontend/next.config.ts`)**:
  - `Content-Security-Policy` with `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `media-src 'self' blob: mediastream:`, `connect-src` scoped dynamically to `'self'` plus configured API/WS/LiveKit origins, and `upgrade-insecure-requests` in non-local production builds.
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(self)`.

---

## 5. LiveKit Media Security & Durable Moderation

- **Least-Privilege Media Grants (`LiveKitTokenService`)**:
  - Token TTL defaults to `300` seconds (`LIVEKIT_TOKEN_TTL_SECONDS`).
  - `canPublish` is `true` **only** when the caller is currently an active `HOST` or `CO_HOST` in an un-ended room. `LISTENER` participants receive `canPublish=false, canSubscribe=true`.
  - Token `sub` identity binds strictly to the participant's PostgreSQL UUID.
- **Authoritative Server-Side Moderation (`LiveKitTwirpModerationService`)**:
  - When a participant is kicked, leaves, is demoted from `CO_HOST` to `LISTENER` (or transfers host), or when a room ends via `RoomServiceImpl.endParty()`, the backend enqueues authoritative LiveKit Twirp moderation calls (`RemoveParticipant`, `UpdateParticipant` setting `canPublish=false`, `DeleteRoom`). (Scheduled cleanup of stale unstarted `CREATED` rooms in `RoomCleanupScheduler` updates PostgreSQL/Redis and resets WebSocket sequences without enqueueing `DELETE_ROOM`.)
  - Calls are persisted durably in the PostgreSQL outbox (`livekit_moderation_outbox`), ensuring rolled-back DB transactions never kick LiveKit users and transient network faults retry cleanly without stranding permissions.
- **Log Redaction (`SensitiveDataRedactor`)**:
  - Strips `\r`, `\n`, `\t` to defeat log injection, validates correlation IDs (`^[A-Za-z0-9._-]{1,64}$`), and redacts Bearer headers, JWT strings, passwords, API keys/secrets, TURN credentials, and invitation tokens from logs.

---

## 6. Known Security Limitations & Accepted Risks

1. **Browser Token Storage & CSP `'unsafe-inline'`**:
   - The Next.js frontend currently stores the bearer JWT in browser `localStorage` (`jamsync_access_token` in `frontend/src/lib/api.ts`), and `securityHeaders.ts` sets `script-src 'self' 'unsafe-inline'` in production for Next.js runtime compatibility. An XSS vulnerability would expose the stored token; moving to `HttpOnly` cookies and nonce-based CSP would strengthen client isolation in future milestones.
2. **In-Memory Rate Limiting & Single-Instance Broker**:
   - `RateLimitingFilter` counters are per-JVM memory; scaling beyond `1` Render instance requires Redis-backed rate limiting.
3. **Unredeemed LiveKit Tokens & 60-Second Cutoff Behavior**:
   - LiveKit `UpdateParticipant` and `RemoveParticipant` primarily act on connected room participants. When a demoted co-host is already absent (`ALREADY_ABSENT`), `LiveKitTwirpModerationService.demoteParticipantToListener()` calls `RemoveParticipant` as a fallback so LiveKit Cloud can record a token `nbf` revocation cutoff for an unredeemed token issued recently (within its ~60-second cutoff window).
   - This cutoff fallback relies on LiveKit Cloud's server behavior, which has not been independently verified against a live LiveKit Cloud project (unit/integration tests use mocked HTTP responses); keeping `LIVEKIT_TOKEN_TTL_SECONDS` short (`300` s) limits exposure for unredeemed tokens.
4. **LiveKit Cloud Moderation Verification Scope**:
   - Server-side Twirp calls and outbox crash/retry recovery have been verified in automated unit and Testcontainers integration tests with mocked LiveKit HTTP endpoints; live LiveKit Cloud verification should be confirmed against the production LiveKit Cloud project after deployment.
