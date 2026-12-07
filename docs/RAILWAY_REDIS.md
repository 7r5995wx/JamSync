# JamSync Railway Redis Architecture & Operations Guide

This guide documents **JamSync's** production Redis architecture on **Railway**, covering reference variables, ACL authentication, TLS decisions, key inventory/TTLs, persistence vs eviction trade-offs, fail-closed authentication behavior, scaling constraints, and operational recovery.

> [!IMPORTANT]
> No Railway Redis service has been provisioned, exposed publicly, or billed yet. All failure, ACL auth, TTL, concurrency, and restart checks so far ran locally against Redis 7 Testcontainers and Docker Compose.

---

## 1. Redis Architecture

- **Spring Integration** ([RedisConfig.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/RedisConfig.java)): Activated whenever `jamsync.redis.enabled=true` (`docker` and `prod` profiles). Uses `StringRedisTemplate` over Spring Boot's Lettuce client (`spring-boot-starter-data-redis`). Local `dev` and unit `test` profiles default to `InMemoryRoomPresenceStore` / `InMemoryTokenRevocationStore` when Redis is disabled.
- **Role in JamSync**:
  1. **Security-Critical State** ([RedisTokenRevocationStore.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/auth/repository/RedisTokenRevocationStore.java)): Stores revoked JWT IDs (`jti`) across logout until token expiry.
  2. **Transient Live State** ([RedisRoomPresenceStore.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/infrastructure/redis/RedisRoomPresenceStore.java)): Tracks live room participant presence and active audio broadcast metadata with pipelined batch reads (`getBroadcastStates`).

---

## 2. Railway Provisioning Instructions (Manual Approval Required)

1. Open project **`JamSync`** in the Railway Dashboard.
2. Click **Create → Database → Add Redis**.
3. Rename the service to **`jamsync-redis`** so Reference Variables resolve cleanly.
4. Keep **Public Access / TCP Proxy disabled** (internal WireGuard private network only).
5. Ensure a persistent **Railway Volume** is attached at `/data` and keep `--appendonly yes` enabled so revoked JWT entries survive container restarts, without setting `allkeys-lru` eviction (see Section 7).
6. Wire Reference Variables (Section 3) onto `jamsync-backend`.

---

## 3. Reference-Variable Mapping

Railway Redis automatically injects `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD`, and `REDIS_URL`. Wire them onto `jamsync-backend` via Reference Variables:

| Backend Variable | Reference Expression | Default / Format | Purpose |
| :--- | :--- | :--- | :--- |
| `REDISHOST` | `${{jamsync-redis.REDISHOST}}` | `redis.railway.internal` | Private IPv6 hostname |
| `REDISPORT` | `${{jamsync-redis.REDISPORT}}` | `6379` | Redis TCP port |
| `REDISUSER` | `${{jamsync-redis.REDISUSER}}` | `default` | Redis ACL username |
| `REDISPASSWORD` | `${{jamsync-redis.REDISPASSWORD}}` | *(auto-generated)* | Required password (`--requirepass`) |
| `SPRING_DATA_REDIS_SSL` | `false` | `false` (`true` for TLS) | Lettuce TLS flag (keep `false` inside plain internal mesh) |

[application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml) explicitly omits any `localhost` fallback (`host: ${SPRING_DATA_REDIS_HOST:${REDISHOST:}}`) and [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java) rejects missing/loopback `REDISHOST`, invalid `REDISPORT`, and missing `REDISPASSWORD` at startup.

---

## 4. Authentication & TLS Configuration

- **Authentication**: Railway's Redis template enforces `--requirepass "$REDIS_PASSWORD"` with `REDISUSER=default`. JamSync passes both `spring.data.redis.username` and `spring.data.redis.password`.
- **TLS Choice**: Railway's container-to-container private network (`redis.railway.internal`) runs over Railway's WireGuard-encrypted IPv6 mesh while Redis inside the container speaks plain RESP TCP. Leave `SPRING_DATA_REDIS_SSL=false` unless migrating to an external TLS-terminating Redis endpoint (`rediss://`).
- **Timeouts**: `timeout: 3s` (command timeout), `connect-timeout: 3s`, `lettuce.shutdown-timeout: 200ms`.

---

## 5. Redis Key Inventory

All keys are UTF-8 strings (`StringRedisTemplate`) with no Java binary serialization:

| Key Pattern | Redis Type | Fields / Value | TTL | Cleaned Up By |
| :--- | :--- | :--- | :--- | :--- |
| `jamsync:room:presence:<roomId>` | `Hash` | `<participantId> -> <displayName>` | `12h` (`43200s`) refreshed on join/reconnect | `markParticipantOffline`, `endParty`, `RoomCleanupScheduler`, or 12h TTL |
| `jamsync:room:broadcast:<roomId>` | `Hash` | `broadcasting`, `broadcasterParticipantId`, `broadcasterName`, `sourceType`, `sourceLabel`, `updatedAtEpochMs` | `12h` (`43200s`) refreshed on broadcast start | `updateBroadcastState(false)`, broadcaster disconnect/leave/kick/demote, `endParty`, `RoomCleanupScheduler`, or 12h TTL |
| `jamsync:revoked-jwt:<jti>` | `String` | `"1"` | Remaining JWT lifetime (up to `24h` user / `6h` guest) | Automatic Redis TTL expiration |

---

## 6. TTL and Cleanup Behavior

- Room termination (`endParty`) and stale-room cleanup (`RoomCleanupScheduler` every 15m) delete both `jamsync:room:presence:<roomId>` and `jamsync:room:broadcast:<roomId>` explicitly.
- Leaving or disconnecting as the last participant calls `HDEL` (Redis automatically removes empty Hash keys), and `12h` TTL guarantees abandoned state never accumulates indefinitely.
- Broadcaster leave/kick/demotion/disconnect clears `jamsync:room:broadcast:<roomId>` synchronously and emits `BROADCAST_STOPPED`.

---

## 7. Persistence and Recovery

Redis persistence serves a different purpose from PostgreSQL backups:
- **PostgreSQL** is the durable system of record (`users`, `listening_rooms`, `room_participants`, `room_invitations`).
- **Transient Room & Broadcast Keys** (`jamsync:room:presence:*`, `jamsync:room:broadcast:*`): Safe to lose across a cold wipe — rooms/members remain in PostgreSQL, participants refresh presence on reconnect, and broadcasts reset cleanly to standby without orphaned live flags.
- **Security-Critical Revocation Keys** (`jamsync:revoked-jwt:*`): Must **not** be discarded silently via `allkeys-lru` eviction or ephemeral memory-only restarts, because cleared revocation entries would allow previously logged-out JWTs until natural expiry. Always mount a Railway persistent Volume at `/data`, keep AOF/RDB persistence enabled (`--appendonly yes`), keep `maxmemory-policy noeviction` (with container `--maxmemory` safely within instance RAM to prevent OOM kills), and consider Railway native Volume Backups for `/data` when operating on an eligible paid plan.

---

## 8. Security Checklist

- [ ] Public TCP Proxy disabled on `jamsync-redis` (`REDIS_PUBLIC_URL` not needed).
- [ ] `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` wired exclusively via Railway Reference Variables on `jamsync-backend`.
- [ ] `ProductionSecurityValidator` active (`SPRING_PROFILES_ACTIVE=prod`).
- [ ] Secrets never placed in `NEXT_PUBLIC_*`, Git commits, or plain logs (`SensitiveDataRedactor` masks password keys).
- [ ] Redis unavailability **fails closed** on JWT revocation checks (`JwtTokenProvider.parseAndValidate` rejects authentication rather than accepting unchecked tokens).

---

## 9. Failure Scenarios & Scaling Limitations

- **Redis Outage After Startup**: `PresenceStoreHealthIndicator` flips `/actuator/health/readiness` to `503 DOWN` (`jamsync.redis.up=0`) while `/actuator/health/liveness` stays `200 UP` (no container restart loop). Token validation fails closed (`401`); Lettuce reconnects automatically when Redis returns.
- **Horizontal Scaling Limitation**: Having shared Redis presence/revocation **does not** make JamSync multi-replica ready today. Spring's simple STOMP broker (`/topic`, `/queue`) and `RateLimitingFilter` (`ConcurrentHashMap`) remain in-memory, so `jamsync-backend` must stay at `numReplicas = 1` until an external STOMP relay and Redis rate limiter are introduced.

---

## 10. Monitoring & Health Checks

- `/actuator/health/readiness` executes `PING` against Redis via [PresenceStoreHealthIndicator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/infrastructure/redis/PresenceStoreHealthIndicator.java) (`presenceStore` component).
- Custom Micrometer metrics (`ROLE_ADMIN` via `/actuator/prometheus`):
  - `jamsync.redis.up` (`1` = healthy, `0` = down)
  - `jamsync.redis.operations` (`operation=presence_write|presence_read|presence_clear|broadcast_write|broadcast_read|broadcast_batch_read|broadcast_clear|token_revoke|token_check`, `outcome=success|failure`)

---

## 11. Pricing & Usage Considerations

Per Railway pricing documentation:
- Free plan (`$0/mo`, `$1` credit) sleeps after ~5–10 minutes of inactivity and caps volumes at `0.5 GB`, breaking continuous Redis JWT revocation availability.
- Hobby (`$5/mo`, includes `$5` credit) / Pro (`$20/mo`, includes `$20` credit) meter RAM (`~$10/GB-mo`), CPU (`~$20/vCPU-mo`), persistent volumes (`$0.15/GB-mo`; up to `5 GB` Hobby / `1 TB` Pro), and external egress (`$0.05/GB`, while internal `*.railway.internal` traffic is `$0`).

---

## 12. Troubleshooting

- **`Invalid production REDISPASSWORD` / `REDISHOST` on startup**: Verify `${{jamsync-redis.REDISHOST}}` and `${{jamsync-redis.REDISPASSWORD}}` on `jamsync-backend`.
- **`WRONGPASS` / auth errors**: Verify both `REDISUSER` (`default`) and `REDISPASSWORD` match `jamsync-redis`.
- **SSL handshake errors on boot**: Ensure `SPRING_DATA_REDIS_SSL=false` when connecting over internal private networking (`redis.railway.internal:6379`).
- **Unexpected `401` across all API requests during healthy DB**: Check `presenceStore` health (`jamsync.redis.up=0`) — fail-closed revocation rejects JWTs whenever Redis cannot respond within `3s`.

---

## 13. Exact Steps Requiring User Approval

1. Approve Railway Hobby/Pro billing or trial usage for non-sleeping Redis hosting.
2. Create **`jamsync-redis`** inside project **`JamSync`** with Public Networking disabled and a persistent `/data` volume attached (`noeviction` + AOF).
3. Wire `REDISHOST`, `REDISPORT`, `REDISUSER`, `REDISPASSWORD` reference variables and `SPRING_DATA_REDIS_SSL=false` onto `jamsync-backend`.
