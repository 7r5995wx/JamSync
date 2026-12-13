# JamSync Performance & Reliability Testing Guide

This document summarizes the local Docker Compose performance baseline, repeatable load & WebSocket concurrency scripts, database/Redis profiling, failure-recovery checks, and remaining scaling constraints.

> [!NOTE]
> All benchmarks below were captured locally on a single macOS developer workstation against Docker Compose containers over loopback. They are local regression baselines, **not** production capacity guarantees.

---

## 1. Test Environment & Limitations

- **Host OS / Hardware**: macOS `27.2.1`, `8` CPU cores (`hw.ncpu`), `8 GiB` host RAM (`8,589,934,592` bytes)
- **Runtime Versions**: Java `21.0.12.1`, Node.js `v20.20.2`, PostgreSQL `16-alpine`, Redis `7-alpine`, LiveKit `v1.8`, Coturn `4.6-alpine`
- **Container Memory Budget**: Docker Desktop VM capped at `3.825 GiB` per container limit
- **Local Constraints**:
  - Load generator, browser Chrome processes, Spring Boot, Postgres, Redis, LiveKit, and Coturn all shared the same 8-core machine over loopback (`0 ms` WAN RTT).
  - `RateLimitingFilter` throttles `/api/v1/auth/*` (`30 req/min`) and `/api/v1/rooms/join` / invitations (`60 req/min`) per source IP; local single-IP load tests isolate steady-state room throughput separately from auth/join burst checks.

---

## 2. Repeatable Benchmark Commands

Ensure Docker Compose is healthy (`docker compose up -d --build`) and run from the repository root:

```bash
# 1. Single-user API + WebSocket baseline
node --experimental-websocket scripts/perf/baseline-and-load.mjs --mode=baseline

# 2. Staged HTTP API load (5, 10, 25, 50 VUs; 6s per stage)
JAMSYNC_VUS="5,10,25,50" JAMSYNC_STAGE_DURATION_MS=6000 \
  node --experimental-websocket scripts/perf/baseline-and-load.mjs --mode=load

# 3. WebSocket/STOMP concurrency, churn, reconnect, and authz suite
node --experimental-websocket scripts/perf/ws-concurrency.mjs
```

Optionally pass `JAMSYNC_ADMIN_TOKEN=<admin-jwt>` to append live `/actuator/prometheus` HikariCP, JVM heap, CPU, active room/WebSocket gauges, and failure counters to each stage output.

Wait ~60s after heavy `/auth/*` tests before running `cd frontend && npm run test:e2e` so the localhost per-IP auth rate-limit window resets cleanly.

---

## 3. Baseline & Staged Load Summary (Local Docker Stack)

### Isolated Baseline (Single VU)
- **Spring Boot startup** (isolated `docker compose restart backend`): `12.491s` app init (`15.77s` container restart to `/actuator/health/readiness` `200`)
- **Health**: `/actuator/health` p50 `6.08 ms` / p95 `10.22 ms`; `/liveness` p50 `2.02 ms`; `/readiness` p50 `2.83 ms`
- **Auth**: `register` p50 `85.62 ms`, `login` p50 `83.66 ms` (BCrypt hashing), `guest` p50 `4.10 ms`
- **Rooms & LiveKit**: `createRoom` p50 `8.90 ms`, `joinRoom` p50 `11.94 ms`, `roomDetails` p50 `6.79 ms`, `livekitToken` p50 `6.24 ms`, `endRoom` p50 `11.18 ms`
- **WebSocket room event propagation** (HTTP broadcast PUT -> STOMP delivery): p50 `15.20 ms` / p95 `43.79 ms`
- **Redis `PING`** (200 samples): p50 `0.187 ms`, p95 `0.858 ms`, p99 `1.378 ms`

### Post-Fix Staged API Load (`5`, `10`, `25`, `50` VUs, `0.00%` error rate across all stages)
| VUs | Requests | RPS | Overall p50 | Overall p95 | Overall p99 | Hikari Pending / DB Failures / Redis Failures |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `5` | `1,200` | `203.55` | `19.85 ms` | `49.23 ms` | `126.88 ms` | `0` / `0` / `0` |
| `10` | `2,577` | `429.27` | `19.27 ms` | `51.15 ms` | `91.55 ms` | `0` / `0` / `0` |
| `25` | `4,251` | `710.44` | `31.92 ms` | `67.41 ms` | `91.63 ms` | `0` / `0` / `0` |
| `50` | `4,477` | `743.99` | `58.94 ms` | `141.77 ms` | `213.83 ms` | `0` / `0` / `0` |

### Post-Fix WebSocket Concurrency (`ws://localhost:8080/ws-native`)
- **Fan-out (`10` / `25` / `50` simultaneous subscribers, 5 broadcasts each)**: `0` missing events, `0` duplicate sequences, `0` out-of-order deliveries; last-subscriber fan-out p50 `9.11 ms` / `11.09 ms` / `14.01 ms` (max `29.94 ms` at 50 clients).
- **Connect/disconnect churn (`30` cycles)**: `jamsync.websocket.connections.active` returned cleanly to baseline (`1 -> 1`), dropping to `0` after room teardown.
- **Reconnect / Authz**: Abrupt socket close auto-reconnected and delivered subsequent `ROOM_LOCKED` events; invalid JWT `CONNECT` and unauthorized private-room `SUBSCRIBE` were both rejected cleanly.

---

## 4. Key Bottlenecks Fixed & Remaining Limits

1. **PostgreSQL `TransactionException` mapped as HTTP `500`**: `CannotCreateTransactionException` during Postgres unavailability bypassed `DataAccessException` and returned `500` without incrementing `jamsync.db.failures`. Fixed in [GlobalExceptionHandler.java](../backend/src/main/java/com/jamsync/common/exception/GlobalExceptionHandler.java) (returns `503 SERVICE_UNAVAILABLE`, plus `404` for `NoResourceFoundException`).
2. **Case-insensitive query sequential scans**: `EXPLAIN (ANALYZE, BUFFERS)` on `5,000` rooms showed `UPPER(room_code)` performing `Seq Scan` (`1.143 ms`, `116` buffers). Added Flyway [V2__performance_indexes.sql](../backend/src/main/resources/db/migration/V2__performance_indexes.sql) (`idx_listening_rooms_upper_room_code`, `idx_users_lower_email`, `idx_users_lower_username`, `idx_room_participants_room_active_joined`) and aligned `@Query` predicates — reducing lookup execution time to `0.043 ms` (`Index Scan`, `3` buffers).
3. **Sequential N+1 Redis `HGETALL` in room list mapping**: Added pipelined `getBroadcastStates(Collection<UUID>)` in [RedisRoomPresenceStore.java](../backend/src/main/java/com/jamsync/infrastructure/redis/RedisRoomPresenceStore.java) and wired it into [RoomServiceImpl.java](../backend/src/main/java/com/jamsync/room/service/RoomServiceImpl.java).
4. **WebSocket executor bounds, reconnect race guard & stale room sequence cleanup**: Added bounded inbound/outbound STOMP channel pools (`core=4`, `max=16`, `queue=1000`) in [WebSocketConfig.java](../backend/src/main/java/com/jamsync/config/WebSocketConfig.java), generation-token guard (`connectionSeq`) in [ws.ts](../frontend/src/lib/ws.ts), and `RoomEventPublisher.resetSequence` cleanup for auto-closed stale rooms in [RoomCleanupScheduler.java](../backend/src/main/java/com/jamsync/infrastructure/scheduler/RoomCleanupScheduler.java).

### Remaining Production Scaling Limits
- **Single-instance in-memory STOMP broker & rate-limit counters**: `WebSocketConfig` uses Spring's single-node simple broker (`/topic`, `/queue`) and `RateLimitingFilter` uses an in-process `ConcurrentHashMap`; horizontal backend scaling beyond a single Render instance requires an external broker relay and Redis-backed rate limiting.
- **HikariCP & Tomcat concurrency ceilings**: Default `DB_POOL_MAX_SIZE=10` and pessimistic room-row locks (`FOR UPDATE` in `joinRoom`) serialize concurrent joins targeting the same viral room; tune `DB_POOL_MAX_SIZE` cautiously within managed PostgreSQL connection limits.
- **Audio SFU scale**: Audio fan-out capacity depends on **LiveKit Cloud** infrastructure rather than Spring Boot; local WebRTC testing proves 1-to-2 browser media flow and UI/track lifecycle correctness only.

---

## 5. JamSync 2.0 Audio Encoding & Latency Baseline (Local Chrome + LiveKit v1.14.0)

Captured locally over loopback against `livekit-server` v1.14.0, Spring Boot (`dev` profile), Next.js (`next start`), and headless Google Chrome (`audio-e2e.mjs` plus synthetic pulse-burst harnesses; Safari, Firefox, Edge, and LiveKit Cloud WAN conditions were not measured live).

### 128 kbps Stereo Opus Bandwidth Impact (`red: true` vs `red: false`)
- **Previous (`red: true`, `AudioPresets.musicHighQualityStereo`, `forceStereo: true`, `dtx: false`)**: Measured host `outbound-rtp` bitrate reached `258.57 kbps` (`258,571 bps`, payload type `63` RFC 2198 redundancy ahead of Opus `111`).
- **Updated (`red: false`)**: Measured host `outbound-rtp` bitrate dropped to `128.30–128.98 kbps` (`~50%` reduction) with `audio/opus` (`48000 Hz`, `channels: 2`, `stereo=1;useinbandfec=1`), `RTCRtpSender.encodings[0].maxBitrate = 128000`, verified L/R channel separation across two listeners, and `0` lost packets.

### End-to-End Pulse Latency (`RTCRtpReceiver.jitterBufferTarget = 25 ms`, STOMP Sync, Persistent `AudioContext`)

| Metric | Before | After |
|---|---:|---:|
| Host capture → Listener L1 median | 70 ms | 58 ms |
| Host capture → Listener L1 p95 | 70 ms | 59 ms |
| Host capture → Listener L2 median | 70 ms | 70 ms |
| Host capture → Listener L2 p95 | 81 ms | 75 ms |
| Source tab → Listener L1 | 141 ms | 133 ms |
| Source tab → Listener L2 | 143 ms | 145 ms |

Listener L1/L2 cumulative WebRTC deltas after optimization measured `avgJitterBufferTargetDelayMs = 25.00 ms`, `avgJitterBufferMinDelayMs = 20.00 ms`, `avgPlayoutDelayMs = 42.06 ms`, `packetsLost = 0`, `concealedSamples = 0`, and `rxKbps = 128.36–128.37 kbps`. Real-world production delay over LiveKit Cloud depends additionally on WAN RTT, jitter, TURN relays, OS capture loopback, and external speaker/Bluetooth output buffering.
