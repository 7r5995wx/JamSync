# JamSync Vercel Frontend Deployment Guide

This guide documents **JamSync's** Next.js frontend deployment architecture on **Vercel**, integrating with the **Railway Spring Boot backend** and **LiveKit Cloud** while preserving the local Docker Compose workflow.

> [!IMPORTANT]
> No Vercel project, GitHub Vercel integration, custom domain, or paid plan has been created or billed yet. Perform project creation and deployment manually after approving Milestone 24/25+.

---

## 1. Vercel Architecture

- **Frontend Hosting**: Next.js 15 App Router deployed under Vercel project **`jamsync`** with Root Directory **`frontend`**.
- **Backend Coupling**: Browser clients communicate over HTTPS/WSS to **`jamsync-backend`** hosted separately on Railway (`NEXT_PUBLIC_API_URL` & `NEXT_PUBLIC_WS_URL`). Never rely on relative `/api/*` paths in production.
- **Real-Time Audio Path**: Browser clients connect directly via WebRTC (`livekit-client`) to **LiveKit Cloud** (`NEXT_PUBLIC_LIVEKIT_URL` fallback + server-supplied `StreamingTokenResponse.livekitUrl`). Audio never traverses Next.js or Spring Boot.

---

## 2. Project Creation Steps (Manual Approval Required)

1. Sign in to `https://vercel.com/` and click **Add New → Project**.
2. Import GitHub repository `7r5995wx/JamSync`.
3. Set project name to **`jamsync`** and **Root Directory** to `frontend`.
4. Confirm build/install commands match [vercel.json](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/vercel.json) and Node.js version matches `26.x` ([package.json](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/package.json)).

---

## 3. GitHub Repository Connection

- Vercel deploys production builds from **`main`** and isolated preview builds for branches/PRs.
- Push Milestone 15–25 commits (`git push origin main`) only after explicit approval so Vercel builds the audited codebase.

---

## 4. Root Directory Configuration

- **Root Directory**: `frontend`
- Zero files outside `frontend/` are imported by `src/`, `package.json`, `tsconfig.json`, or `next.config.ts`. Both `npm ci` and `npm run build` succeed standalone inside `frontend/`.

---

## 5. Build Settings

| Setting | Value | Source / Behavior |
| :--- | :--- | :--- |
| Framework Preset | `Next.js` | [vercel.json](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/vercel.json) |
| Root Directory | `frontend` | Vercel Project Settings |
| Install Command | `npm ci` | Deterministic lockfile install |
| Build Command | `npm run build` | `next build` |
| Output Directory | Next.js default (`.next`) | Managed by Vercel Next.js builder |
| Node.js Version | `26.x` | Pinned in [package.json](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/package.json) `engines.node` |

---

## 6. Environment Variable Reference Table

All browser-visible Next.js env variables use the `NEXT_PUBLIC_*` prefix and are **inlined into the JavaScript bundle at build time (`next build`)**. Updating any `NEXT_PUBLIC_*` variable in Vercel requires triggering a new build/redeployment to take effect.

| Variable | Required | Purpose | Exposure | Development Value | Production Value | Evaluated When |
| :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | **Yes (Prod)** | Base HTTPS origin of Railway backend | Public | `http://localhost:8080` | `https://<railway-backend>.up.railway.app` (no trailing `/`) | **Build time** |
| `NEXT_PUBLIC_WS_URL` | Recommended | SockJS/STOMP endpoint (`/ws`) | Public | `http://localhost:8080/ws` | `https://<railway-backend>.up.railway.app/ws` *(helper normalizes `wss://` -> `https://` for SockJS)* | **Build time** |
| `NEXT_PUBLIC_LIVEKIT_URL` | Recommended | LiveKit Cloud fallback URL if `token.livekitUrl` is omitted | Public | `ws://localhost:7880` | `wss://<project>.livekit.cloud` | **Build time** |

### Explicitly Prohibited Frontend Variables
**NEVER** define these in Vercel (Preview or Production) or prefix them with `NEXT_PUBLIC_`:
- `LIVEKIT_API_SECRET` and `LIVEKIT_API_KEY` *(LiveKit tokens are minted strictly by Spring Boot)*
- `JWT_SECRET`, `PGPASSWORD`, `POSTGRES_PASSWORD`, `REDISPASSWORD`, `TURN_PASSWORD`

---

## 7. Preview and Production Environment Separation

- **Local Development**: Uses `.env` / Docker Compose defaults (`http://localhost:8080`, `http://localhost:8080/ws`, `ws://localhost:7880`).
- **Vercel Preview (`Preview`)**:
  - Do **not** point Preview deployments at production Railway/LiveKit Cloud resources unless backed by an isolated staging backend + staging CORS whitelist. Until a dedicated staging environment is created, either scope `NEXT_PUBLIC_*` variables to **Production** only (avoiding accidental PR traffic to production DBs) or enable Vercel Deployment Protection.
- **Vercel Production (`Production`)**:
  - Populate `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` under **Production** once Railway backend domain (Milestone 24) and LiveKit Cloud URL (Milestone 20) are available, then trigger a production build.

---

## 8. Railway API Integration

- [api.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/api.ts) uses `resolveApiBaseUrl()` to strip trailing slashes, validate schemes (`https://`/`http://`), reject Mixed Content (`http://` on `https://` pages), send `Authorization: Bearer <token>` and outbound `X-Correlation-Id`, and surface backend `correlationId` (`(Ref: ...)`).
- Railway backend **`jamsync-backend`** must configure:
  - `CORS_ALLOWED_ORIGINS=https://<your-vercel-domain>`
  - `FRONTEND_BASE_URL=https://<your-vercel-domain>`

---

## 9. STOMP/WebSocket Integration

- [ws.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/ws.ts) uses `resolveSockJsUrl()` (preserving SockJS `https://` compatibility even if `wss://` is supplied, rejecting non-TLS URLs on HTTPS pages), guards against stale async `Client.deactivate()` callbacks via `connectionSeq`, and classifies STOMP auth/permission rejections cleanly (`classifyStompErrorMessage`).

---

## 10. LiveKit Cloud Integration

- [livekit.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/livekit.ts) resolves the signaling endpoint via `resolveLiveKitServerUrl(tokenInfo.livekitUrl)` (preferring backend-issued URL, rejecting `ws://` under `https:` pages), uses browser-native `getDisplayMedia()` tab capture, omits `iceServers` when empty for Cloud edge routing, and keeps all audio direct browser ↔ LiveKit Cloud.

---

## 11. Security Configuration

- **Current Headers** ([next.config.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/next.config.ts) & [securityHeaders.ts](file:///Users/vishalkumar/Desktop/Projects/JamSync/frontend/src/lib/securityHeaders.ts)):
  - `Content-Security-Policy` (or `Content-Security-Policy-Report-Only` when `NEXT_CSP_REPORT_ONLY=true`) derived automatically from `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, and `NEXT_PUBLIC_LIVEKIT_URL` with zero `unsafe-eval` or origin wildcards
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` when `x-forwarded-proto: https`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY` *(clickjacking protection)*
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(self)` *(aligns with no-microphone tab audio capture)*
- **HTTPS & Tokens**:
  - Vercel enforces TLS termination (`https://`) automatically.
  - Auth tokens are currently stored in `localStorage` (`jamsync_access_token`) for cross-origin Railway bearer auth; no `dangerouslySetInnerHTML` sinks exist in `frontend/src/`.
- **Production Networking, CORS & CSP Runbook**:
  - See [docs/PRODUCTION_NETWORKING.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_NETWORKING.md) for the complete domain matrix, exact `CORS_ALLOWED_ORIGINS` validation rules, SockJS vs. REST credentials handling, and CSP staged rollout.
  - See [docs/PRODUCTION_INTEGRATION.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_INTEGRATION.md) for cross-service runtime contracts, health readiness, and deployment order across Vercel, Railway, and LiveKit Cloud.

---

## 12. Domain and HTTPS Setup

- Initially deploy with Vercel's assigned `https://<project>.vercel.app` domain (free managed TLS), or attach a custom domain later in **Project Settings → Domains** (configured cleanly in Milestone 26 alongside CORS & CSP).

---

## 13. Deployment and Rollback

- **Deploy**: Set Production env vars before building, deploy from `main`, and verify `/`, `/login`, `/register`, and `/rooms/[roomCode]` console/network logs.
- **Rollback**: In Vercel **Deployments**, click **Instant Rollback** on the previous immutable deployment (keep backend schema backwards-compatible and match `CORS_ALLOWED_ORIGINS`).

---

## 14. Troubleshooting

- **Frontend still hits `http://localhost:8080` in production**: `NEXT_PUBLIC_API_URL` was missing at `next build` time or added *after* the build without triggering a rebuild.
- **Mixed Content blocked (`Insecure http://` / `ws://`)**: Ensure `NEXT_PUBLIC_API_URL` (`https://`), `NEXT_PUBLIC_WS_URL` (`https://`), and `NEXT_PUBLIC_LIVEKIT_URL` (`wss://`) all use TLS in Production.
- **CORS / SockJS handshake rejected**: Verify `CORS_ALLOWED_ORIGINS` on Railway includes the exact Vercel `https://` origin (no trailing `/`).

---

## 15. Current Pricing and Plan Restrictions

Per current official Vercel documentation:
- **Hobby Plan ($0/month)**:
  - **Strictly non-commercial / personal use only** (sites generating revenue, hosting ads, promoting a business, or owned by a company violate Hobby terms).
  - Subject to fair-use monthly allowances (commonly documented around 100 GB bandwidth, 2 build vCPUs / 8 GB RAM, up to 50 custom domains per project, short 1h runtime log retention); deployments may pause/rate-limit upon hitting limits rather than incurring automatic charges.
- **Pro Plan ($20/month per developer seat, includes $20 monthly usage credit)**:
  - Permitted for **commercial / business production launches**.
  - Higher build & function execution ceilings, flat-rate CDN/traffic spike protection, spend management caps, deployment password/SSO protection, and longer log retention. Overage past `$20` credit bills pay-as-you-go.

---

## 16. Exact Manual Steps Requiring Approval

1. Push local `main` commits ahead of `origin/main` to GitHub (`git push origin main`).
2. Sign in to `https://vercel.com/` and choose **Hobby** (personal/non-commercial evaluation only) or **Pro** (commercial launch).
3. Create Vercel project **`jamsync`** connected to `7r5995wx/JamSync` with **Root Directory** = `frontend`.
4. Set Production variables (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_LIVEKIT_URL`) using the deployed Railway & LiveKit Cloud URLs from Milestones 20 & 24, then trigger the production build.
5. Update Railway `CORS_ALLOWED_ORIGINS` and `FRONTEND_BASE_URL` cleanly with the resulting Vercel HTTPS origin (Milestone 26).
