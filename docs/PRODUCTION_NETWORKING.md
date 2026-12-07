# JamSync Production Networking, HTTPS, CORS & WebSocket Security

This document defines JamSync's complete production networking, TLS/WSS transport, Spring Security CORS, STOMP/WebSocket origin & authorization, Content Security Policy (CSP), and LiveKit Cloud browser networking configuration across **Vercel**, **Railway**, and **LiveKit Cloud**.

> [!IMPORTANT]
> **Preparation Only**: No domains have been purchased, no Railway/Vercel/LiveKit Cloud services provisioned, and no public deployments performed. All production hostnames below are placeholders until provisioning is approved.

---

## 1. Production Architecture Diagram

```mermaid
flowchart LR
  B["Browser (Desktop Chrome / Edge)\ngetDisplayMedia Tab Audio"]
  V["Vercel Next.js Frontend\nhttps://<your-vercel-domain>"]
  R["Railway Spring Boot Backend (1 replica)\nhttps://<railway-backend>.up.railway.app"]
  PG["Railway PostgreSQL 16\npostgres.railway.internal:5432"]
  RD["Railway Redis 7\nredis.railway.internal:6379"]
  LK["LiveKit Cloud SFU + Managed ICE/TURN\nwss://<your-project>.livekit.cloud"]

  B -- "HTTPS Page / Static Assets / CSP + HSTS" --> V
  B -- "HTTPS REST API (Authorization: Bearer JWT)\nCORS allowCredentials=false" --> R
  B -- "WSS / HTTPS SockJS STOMP (/ws, /ws-native)\nJWT on CONNECT" --> R
  B <-- "WebRTC Stereo Opus Audio + ICE/TURN\n(Never routed via Vercel or Railway)" --> LK
  R -- "Private WireGuard Mesh" --> PG
  R -- "Private WireGuard Mesh" --> RD
```

---

## 2. Production Domain Mapping

| Layer | Platform | Production Endpoint (Placeholder) | Local Compose Equivalent |
| :--- | :--- | :--- | :--- |
| Frontend Web App | Vercel | `https://<your-vercel-domain>` (`*.vercel.app` or custom domain) | `http://localhost:3000` |
| Backend REST API | Railway | `https://<railway-backend>.up.railway.app` | `http://localhost:8080` |
| Backend STOMP / SockJS | Railway | `https://<railway-backend>.up.railway.app/ws` *(WSS upgrade)* | `http://localhost:8080/ws` |
| Backend Native WebSocket | Railway | `wss://<railway-backend>.up.railway.app/ws-native` | `ws://localhost:8080/ws-native` |
| Real-Time Audio SFU | LiveKit Cloud | `wss://<your-project>.livekit.cloud` | `ws://localhost:7880` |

Never invent live hostnames or commit real service credentials; replace `<...>` placeholders only when services are provisioned.

---

## 3. HTTPS, WSS & Reverse Proxy Requirements

1. **Client-Side Mixed-Content Enforcement**:
   - [api.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/api.ts) (`resolveApiBaseUrl`): strips trailing `/`, validates `https://`/`http://`, and throws immediately if an HTTPS page resolves an `http://` API base URL.
   - [ws.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/ws.ts) (`resolveSockJsUrl`): strips trailing `/`, normalizes `wss://` → `https://` (`SockJS` requires HTTP/HTTPS schemes), and rejects `http://` or `ws://` on HTTPS pages.
   - [livekit.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/livekit.ts) (`resolveLiveKitServerUrl`): normalizes trailing `/`, prefers backend-supplied `tokenInfo.livekitUrl`, and rejects `ws://` on HTTPS pages.
2. **Railway Trusted Proxy Headers ([application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml))**:
   - Configures `server.forward-headers-strategy: native` with Tomcat `RemoteIpValve` (`x-forwarded-proto`, `x-forwarded-host`, `x-forwarded-port`, `x-forwarded-for`).
   - Only internal private proxy IP ranges (RFC1918 `10/8`, `172.16-31/12`, `192.168/16`, `169.254/16`, carrier-grade NAT `100.64/10`, loopback, and Railway internal IPv6 `fdXX::`) are trusted (`internal-proxies`). Public clients bypassing the proxy cannot spoof `X-Forwarded-Proto` or client IPs for `RateLimitingFilter`.
3. **HSTS (`Strict-Transport-Security`)**:
   - **Backend ([SecurityConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/SecurityConfig.java))**: emits `Strict-Transport-Security: max-age=31536000 ; includeSubDomains` **only** when `request.isSecure()` is `true` (HTTPS / trusted Railway `X-Forwarded-Proto: https`). Plain HTTP `localhost` never receives HSTS.
   - **Frontend ([next.config.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/next.config.ts))**: emits `Strict-Transport-Security: max-age=31536000; includeSubDomains` **only** when `x-forwarded-proto: https` is present, keeping `http://localhost:3000` unpoisoned.

---

## 4. Backend CORS Configuration

Configured in [SecurityConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/SecurityConfig.java) and startup-validated in [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java):

- **Explicit Origin Allowlist Only**: Both `SecurityConfig` and `WebSocketConfig` use exact origin matching (`setAllowedOrigins(...)`) via `SecurityConfig.sanitizeAllowedOrigins(...)` rather than wildcard origin patterns (`*` or `https://*.vercel.app`). Any wildcard throws `IllegalStateException`.
- **`ProductionSecurityValidator` Guardrails (`prod`)**: Requires at least one non-blank `CORS_ALLOWED_ORIGINS` entry and `FRONTEND_BASE_URL`, each parsed via `java.net.URI` to require exact `https://<host>[:port]` with no `*`, no trailing `/`, no path/query/fragment, and no loopback (`localhost`, `127.0.0.1`, `::1`).
- **REST (`/**`) vs. SockJS (`/ws/**`) Credentials Separation**:
  - **REST (`/**`)**: JamSync authenticates via stateless `Authorization: Bearer <token>` headers from `localStorage`, **not** cookies (`SessionCreationPolicy.STATELESS`), so REST CORS sets **`allowCredentials = false`**.
  - **SockJS (`/ws/**`)**: `sockjs-client`'s `InfoReceiver` (`XHRCorsObject`) sets `xhr.withCredentials = true` by default on cross-origin `/ws/info` and XHR fallback requests. Therefore `/ws/**` sets **`allowCredentials = true`** strictly paired with explicit non-wildcard `allowedOrigins` and `GET, POST, OPTIONS`, while `WebSocketConfig` sets `.setSessionCookieNeeded(false)`.
- **Methods, Headers & Preflight**:
  - Allowed methods (REST): `GET, POST, PUT, PATCH, DELETE, OPTIONS`
  - Explicit allowed headers: `Authorization, Content-Type, Accept, Origin, X-Requested-With, X-Correlation-Id, X-Request-Id, Cache-Control`
  - Exposed headers: `X-Correlation-Id, X-Request-Id`
  - Preflight cache (`Access-Control-Max-Age`): `3600` seconds
- **REST CORS vs. WebSocket Origin Validation**:
  - HTTP `fetch()` calls and `/ws/info` XHR probes are governed by Spring Security `CorsConfigurationSource`.
  - WebSocket HTTP Upgrade handshakes (`/ws` and `/ws-native`) are additionally validated by Spring WebSocket's `OriginHandshakeInterceptor` using exact `allowedOrigins` configured in [WebSocketConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/WebSocketConfig.java), returning `403 Forbidden` for unauthorized origins.

---

## 5. REST API Connectivity

- All REST requests go directly from browser JavaScript (`fetch`) to `${NEXT_PUBLIC_API_URL}/api/v1/...` (no Next.js rewrite proxy).
- Client generates outbound `X-Correlation-Id` (`crypto.randomUUID()`), validates/surfaces backend `correlationId` (`(Ref: ...)`), and never logs or exposes JWTs (`SensitiveDataRedactor`).
- `keepalive: true` on `stopBroadcastKeepalive()` during tab unload resolves via `resolveApiBaseUrl()` and targets `POST /api/v1/streaming/rooms/{roomCode}/broadcast`.

---

## 6. SockJS / STOMP Connectivity

- Client ([ws.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/ws.ts)) connects via `new SockJS(resolveSockJsUrl())` inside `@stomp/stompjs`:
  - Uses `NEXT_PUBLIC_WS_URL` (or `${NEXT_PUBLIC_API_URL}/ws` when omitted), translating `wss://` → `https://` cleanly.
  - Sends `Authorization: Bearer <token>` inside STOMP `CONNECT` headers (`connectHeaders`), never in query strings.
  - Uses `heartbeatIncoming: 10000`, `heartbeatOutgoing: 10000`, `reconnectDelay: 3000`.
  - Guarded by monotonic `connectionSeq` to prevent stale async `deactivate()` callbacks from corrupting newer room state.
  - Explicit auth/permission STOMP `ERROR` frames (`classifyStompErrorMessage`) stop infinite reconnect loops cleanly (`client.deactivate()`).
- Backend ([WebSocketConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/WebSocketConfig.java)) bounds inbound/outbound task executors (`core=4`, `max=16`, `queue=1000`) and WebSocket frame limits (`32 KB` message size, `512 KB` send buffer, `15s` send timeout).

---

## 7. WebSocket & STOMP Authorization

Enforced unconditionally by [WebSocketAuthChannelInterceptor.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/websocket/interceptor/WebSocketAuthChannelInterceptor.java):

- **`CONNECT`**: Requires valid non-revoked JWT (`JwtTokenProvider.parseAndValidate`, backed by `RedisTokenRevocationStore` in `prod`). Missing, malformed, expired, or revoked tokens reject the session (`UnauthorizedException`).
- **`SUBSCRIBE`**: Re-validates the active session JWT, rejects wildcards (`*`, `#`), restricts destinations to `/user/queue/*` or single-segment `/topic/rooms/{roomCode}`, and checks `RoomAccessPolicy.hasRoomAccess(...)` for `PRIVATE` rooms.
- **`SEND`**: Re-validates the active session JWT, restricts client destinations to `/app/rooms/{roomCode}/vibe`, rejects `ENDED` rooms, and requires active room participation.
- **Disconnect & Sequencing**: `RoomEventPublisher` assigns monotonic per-room event sequence numbers (cleaned up by `RoomCleanupScheduler`); `WebSocketLifecycleListener` records `SessionConnectedEvent`/`SessionDisconnectEvent` metrics (`jamsync.websocket.connections.active`) cleanly without leaking tokens.

---

## 8. Content Security Policy (CSP) & Security Headers

Security headers are generated centrally in [securityHeaders.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/securityHeaders.ts) and wired in [next.config.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/next.config.ts):

| Header | Value / Behavior | Purpose |
| :--- | :--- | :--- |
| `Content-Security-Policy` *(or `Content-Security-Policy-Report-Only` when `NEXT_CSP_REPORT_ONLY=true`)* | `default-src 'self'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; object-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: mediastream:; worker-src 'self' blob:; connect-src 'self' https://<railway-backend> wss://<railway-backend> wss://<project>.livekit.cloud https://<project>.livekit.cloud; upgrade-insecure-requests` | Derived from `NEXT_PUBLIC_*` at build time; **no `unsafe-eval`** in production, **no wildcard `*`**, and `upgrade-insecure-requests` enabled only for non-localhost HTTPS builds. |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` *(when `x-forwarded-proto: https`)* | Enforces HTTPS on Vercel without breaking local `http://localhost:3000`. |
| `X-Content-Type-Options` | `nosniff` | Prevents MIME-type sniffing. |
| `X-Frame-Options` | `DENY` | Clickjacking protection (paired with `frame-ancestors 'none'`). |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Limits referrer leakage of room/invitation URLs. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), display-capture=(self)` | Blocks camera/mic/geolocation hardware prompts while allowing first-party `getDisplayMedia()` browser tab audio capture. |

> [!NOTE]
> **Custom Domain CSP Rollout Tip**: When first attaching a brand-new custom domain or verifying LiveKit Cloud region redirects, deploy initially with `NEXT_CSP_REPORT_ONLY=true` in Vercel build settings if you want non-blocking browser violation observation, then remove `NEXT_CSP_REPORT_ONLY` to enforce hard CSP cleanly once console checks pass.

---

## 9. LiveKit Cloud Networking

- **Signaling Transport**: Browser connects to `wss://<your-project>.livekit.cloud` (`LIVEKIT_PUBLIC_URL` from `POST /api/v1/streaming/rooms/{code}/token` or `NEXT_PUBLIC_LIVEKIT_URL` fallback). Both [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java) and [livekit.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/livekit.ts) require `wss://` in HTTPS/production.
- **Managed ICE/TURN**: Leave `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, and `JAMSYNC_TURN_PASSWORD` **unset** in Railway `prod`. `LiveKitStreamingProvider` returns an empty `iceServers` list (`connectOptions = undefined`), letting `livekit-client` negotiate directly with LiveKit Cloud's managed global edge + TURN relays. `ProductionSecurityValidator` rejects any accidental `localhost` / `127.0.0.1` `JAMSYNC_TURN_URL` in `prod`.
- **Media & Privacy**: Real-time stereo Opus audio (`AudioPresets.musicHighQualityStereo`, `ScreenShareAudio`, `getDisplayMedia()` with zero microphone fallback) flows strictly between Chrome/Edge and LiveKit Cloud over WebRTC SRTP/ICE — never through Railway or Vercel. `LIVEKIT_API_SECRET` stays backend-only.

---

## 10. Consolidated Environment Variable Matrix

| Variable | Service | Purpose | Required | Evaluated | Local Development | Vercel Preview | Production Value (Placeholder) |
| :--- | :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Vercel (`frontend`) | Base URL of Railway Spring Boot REST API | **Yes** | Build time | `http://localhost:8080` | Scope to **Production** only (or staging backend) | `https://<railway-backend>.up.railway.app` |
| `NEXT_PUBLIC_WS_URL` | Vercel (`frontend`) | SockJS/STOMP WebSocket endpoint | Recommended | Build time | `http://localhost:8080/ws` | Scope to **Production** only (or staging backend) | `https://<railway-backend>.up.railway.app/ws` |
| `NEXT_PUBLIC_LIVEKIT_URL` | Vercel (`frontend`) | Fallback LiveKit signaling WebSocket URL | Recommended | Build time | `ws://localhost:7880` | Scope to **Production** only (or staging project) | `wss://<your-project>.livekit.cloud` |
| `CORS_ALLOWED_ORIGINS` | Railway (`backend`) | Explicit browser `Origin` allowlist for REST CORS & WebSocket handshakes | **Yes** | Runtime | `http://localhost:3000,http://127.0.0.1:3000` | Omit arbitrary preview patterns; use explicit staging URL if created | `https://<your-vercel-domain>` *(comma-separated exact origins if custom domain + `.vercel.app` both active)* |
| `FRONTEND_BASE_URL` | Railway (`backend`) | Base origin used when minting room invitation URLs | **Yes** | Runtime | `http://localhost:3000` | Staging origin (if staging exists) | `https://<your-vercel-domain>` *(no trailing `/`)* |

Never define `JWT_SECRET`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `PGPASSWORD`, or `REDISPASSWORD` in Vercel or prefix them with `NEXT_PUBLIC_`.

---

## 11. Preview vs. Production Isolation

- Vercel generates ephemeral per-commit preview URLs (`https://<git-branch>-<team>.vercel.app`).
- **Never** add wildcard patterns (`https://*.vercel.app`) to `CORS_ALLOWED_ORIGINS`: JamSync explicitly blocks wildcards in both `SecurityConfig` and `ProductionSecurityValidator` because any third-party Vercel site would otherwise match `*.vercel.app`.
- Scope production `NEXT_PUBLIC_*` environment variables in Vercel strictly to **Production** (or pair **Preview** with Vercel Deployment Protection + an isolated staging Railway/LiveKit backend + staging origin).

---

## 12. Troubleshooting

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| `Blocked loading mixed active content` / `Insecure ws://` error | Non-TLS `http://` or `ws://` URL leaked into Vercel `https://` build | Set `NEXT_PUBLIC_API_URL` (`https://`), `NEXT_PUBLIC_WS_URL` (`https://`), `NEXT_PUBLIC_LIVEKIT_URL` (`wss://`) and rebuild Vercel |
| `CORS header 'Access-Control-Allow-Origin' missing` | `CORS_ALLOWED_ORIGINS` missing exact origin, or includes trailing `/` | Set exact `https://<your-vercel-domain>` without trailing `/` and restart Railway |
| SockJS `/ws/info` rejected cross-origin (`403` or credentials error) | Untrusted origin or missing SockJS credentials allowance | Confirm `CORS_ALLOWED_ORIGINS` includes the exact origin cleanly; `/ws/**` requires exact origin matching (no `*`) |
| STOMP `CONNECT` / `SUBSCRIBE` rejected (`Sync failed`) | Missing/revoked JWT or subscribing to `PRIVATE` room without joining | Check Redis health (`presenceStore`), verify room membership, sign in / rejoin room |
| CSP blocks LiveKit signaling or Railway endpoint | `NEXT_PUBLIC_*` variables added after `next build` or typo in host | Trigger a fresh Vercel production build so [securityHeaders.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/securityHeaders.ts) embeds final origins |

---

## 13. Exact Manual Steps Requiring Approval

1. Obtain approval to push local commits on `main` (`git push origin main`).
2. Provision LiveKit Cloud (`Build` or paid), Railway (`jamsync-postgres`, `jamsync-redis`, `jamsync-backend`), and Vercel (`jamsync` project, root `frontend`).
3. Record assigned public domains (`https://<railway-backend>.up.railway.app`, `https://<your-vercel-domain>`, `wss://<your-project>.livekit.cloud`).
4. Configure the Section 10 environment-variable matrix on Vercel (`NEXT_PUBLIC_*`) and Railway (`CORS_ALLOWED_ORIGINS`, `FRONTEND_BASE_URL`, `LIVEKIT_*`), then trigger fresh builds on both platforms.
5. Verify live HTTPS REST requests, `/ws/info`, WSS STOMP subscription, `Strict-Transport-Security`, CSP headers, and two-browser Chrome tab audio streaming end-to-end.
