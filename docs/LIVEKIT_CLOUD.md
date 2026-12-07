# JamSync LiveKit Cloud Setup & Preparation Guide

This guide describes how JamSync separates **local self-hosted LiveKit/Coturn** from **production LiveKit Cloud**, what credentials are required, and the manual steps to provision a LiveKit Cloud project safely when approved. See [PRODUCTION_INTEGRATION.md](file:///Users/vishalkumar/Desktop/Projects/JamSync/docs/PRODUCTION_INTEGRATION.md) for the complete end-to-end backend, frontend, and SFU integration blueprint.

> [!IMPORTANT]
> No LiveKit Cloud project has been provisioned or billed yet. Perform project creation manually in the LiveKit Cloud Dashboard when ready for cloud deployment.

---

## 1. Local vs. Production Separation

| Concern | Local Development (Docker Compose) | Production (LiveKit Cloud + Railway + Vercel) |
| :--- | :--- | :--- |
| Media SFU Server | Self-hosted `livekit/livekit-server:v1.8` (`jamsync-livekit`) | LiveKit Cloud managed project (`wss://<project>.livekit.cloud`) |
| NAT Traversal / TURN | Self-hosted `coturn/coturn:4.6-alpine` (`turn:localhost:3478`) | Managed automatically by LiveKit Cloud Edge + built-in TURN/ICE |
| Spring Boot `LIVEKIT_URL` | `ws://livekit:7880` (Docker network) / `ws://localhost:7880` | `wss://<project>.livekit.cloud` (falls back to `LIVEKIT_PUBLIC_URL`) |
| Browser `LIVEKIT_PUBLIC_URL` | `ws://localhost:7880` | `wss://<project>.livekit.cloud` (TLS required in `prod`) |
| Frontend `NEXT_PUBLIC_LIVEKIT_URL` | `ws://localhost:7880` | `wss://<project>.livekit.cloud` (public URL fallback only) |
| Custom `JAMSYNC_STUN_URL` / `TURN_*` | Configured (`stun.l.google.com:19302` + Coturn creds) | Left empty/unset (`iceServers` omitted so Cloud edge routing works) |
| Signing Secret (`LIVEKIT_API_SECRET`) | Local `.env` / [livekit.yaml](file:///Users/vishalkumar/Desktop/Projects/JamSync/infra/livekit/livekit.yaml) | Railway backend secret store ONLY (never on Vercel/frontend) |

---

## 2. Environment Variables & Secret Storage

### Backend (`SPRING_PROFILES_ACTIVE=prod`)
- `LIVEKIT_PUBLIC_URL=wss://<your-project>.livekit.cloud` (required; validated on startup by [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java))
- `LIVEKIT_URL=wss://<your-project>.livekit.cloud` (optional if identical to `LIVEKIT_PUBLIC_URL`; defaults to `LIVEKIT_PUBLIC_URL` in [application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml))
- `LIVEKIT_API_KEY=<cloud-api-key>` (required; dev defaults `devkey`/`testkey` are rejected)
- `LIVEKIT_API_SECRET=<cloud-api-secret>` (required; minimum 32 bytes; dev secrets rejected; used strictly in Spring Boot [LiveKitTokenService.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/streaming/livekit/LiveKitTokenService.java))
- `LIVEKIT_TOKEN_TTL_SECONDS=14400` (optional override; default 4 hours)
- `LIVEKIT_HEALTH_PROBE_ENABLED=true` (probes Cloud HTTP endpoint with a 1.2s timeout and reports `DEGRADED` on transient blips without restarting the app)
- Leave `JAMSYNC_STUN_URL`, `JAMSYNC_TURN_URL`, `JAMSYNC_TURN_USER`, `JAMSYNC_TURN_PASSWORD` **unset** in LiveKit Cloud production.

### Frontend (Vercel / Next.js)
- `NEXT_PUBLIC_LIVEKIT_URL=wss://<your-project>.livekit.cloud` (public endpoint only; browser primarily uses the `livekitUrl` returned per-join/token request by Spring Boot)
- **Never** set `LIVEKIT_API_KEY` or `LIVEKIT_API_SECRET` in Vercel environment variables or any `NEXT_PUBLIC_*` variable.

### Safe Storage Practices
- Store Cloud secrets only in an untracked local `.env` / `.env.local` file (gitignored) during local Cloud testing, or directly in Railway encrypted environment variables for production.
- Never paste `LIVEKIT_API_SECRET` into chat logs, commit it to Git, or log it (`SensitiveDataRedactor` masks `apiKey` / `apiSecret` / JWTs).

---

## 3. Manual LiveKit Cloud Setup Steps (When Approved)

1. Sign in to the **LiveKit Cloud Dashboard** (`https://cloud.livekit.io/`).
2. Create a new project on the **Build** (free) tier unless production traffic warrants upgrading (no payment card required for initial Build prototyping; review current plan limits in the dashboard).
3. Copy the project WebSocket URL (`wss://<project-subdomain>.livekit.cloud`).
4. Open **Settings → Keys**, create a dedicated JamSync API Key, and copy the **API Key** and **API Secret** immediately (LiveKit Cloud shows the secret only once upon creation).
5. Enter `LIVEKIT_PUBLIC_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` directly into Railway backend secrets (Milestone 21) and `NEXT_PUBLIC_LIVEKIT_URL` into Vercel (Milestone 22).
6. To test Cloud locally against your Docker Compose or Spring Boot `prod`/`dev` config without committing secrets:
   - Place credentials only in untracked `.env`, set `LIVEKIT_PUBLIC_URL` & `LIVEKIT_URL` to `wss://<project>.livekit.cloud` and unset custom `JAMSYNC_STUN_URL`/`TURN_*`, then run a two-browser session and verify real audio delivery.

---

## 4. Documented Plan Limits & Pricing Notes

Per official LiveKit Cloud documentation and pricing overview:
- **Build plan ($0/month)**: Designed for prototyping and testing without requiring a credit card; enforces **hard quota caps** (requests/connections fail rather than auto-billing once monthly allowances such as ~50 GB downstream bandwidth / participant/concurrency caps are reached). Upstream traffic to LiveKit Cloud is typically unmetered while downstream bandwidth & participant connection minutes count toward quota.
- **Ship ($50/month) / Scale ($500/month) / Enterprise (Custom)**: Provide higher concurrent participant limits, monthly data transfer allowances, and usage-based overage billing. Always confirm current quotas, pricing rates, and region availability in `https://cloud.livekit.io` before going live, because free-tier allowances apply collectively across projects and exact participant/bandwidth quotas can change over time.
- **Built-in ICE/TURN**: LiveKit Cloud includes global edge WebRTC routing and managed TURN relays, avoiding self-hosted `coturn` maintenance in production.
