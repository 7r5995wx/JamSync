# JamSync Railway PostgreSQL Architecture & Operations Guide

This guide documents **JamSync's** production PostgreSQL preparation on **Railway**, including reference variables, JDBC & HikariCP tuning, Flyway migration safety, security controls, and backup/restore procedures.

> [!IMPORTANT]
> No Railway PostgreSQL service has been provisioned, exposed, backed up live, or billed yet. All schema and recovery validations reported so far were executed locally against PostgreSQL 16 Testcontainers and Docker Compose.

---

## 1. Railway PostgreSQL Architecture

- **Service Role (`jamsync-postgres`)**: Persists core application entities ([User.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/user/entity/User.java), [ListeningRoom.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/room/entity/ListeningRoom.java), [RoomParticipant.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/participant/entity/RoomParticipant.java), [RoomInvitation.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/room/entity/RoomInvitation.java)).
- **Supported Versions**: JamSync uses PostgreSQL `16` syntax cleanly (`UUID`, `TIMESTAMPTZ`, partial unique indexes, functional `UPPER`/`LOWER` indexes) and is compatible with Railway's official SSL-enabled PostgreSQL template (`16` / `17` / `18`; **PostgreSQL 16** matches local Docker Compose and Testcontainers parity).
- **Networking**: Runs strictly on Railway's private IPv6 WireGuard mesh (`*.railway.internal`) backed by a persistent Railway Volume. [backend/Dockerfile](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/Dockerfile) uses `eclipse-temurin:21-jre-jammy` (`glibc`) so Java/pgjdbc resolves IPv6 private DNS reliably.

---

## 2. Provisioning Steps (Manual Approval Required)

1. Open the **`JamSync`** Railway project in the Railway Dashboard.
2. Click **Create → Database → Add PostgreSQL** (select SSL-enabled PostgreSQL 16+ template).
3. Rename the service to **`jamsync-postgres`** for deterministic reference variables.
4. Keep **Public Access / TCP Proxy disabled** so the database remains private-network only.
5. Attach Reference Variables (Section 3) to `jamsync-backend`.

---

## 3. Reference-Variable Configuration

On **`jamsync-backend`**, wire PostgreSQL strictly via **Railway Reference Variables** instead of hardcoded values:

| Backend Variable | Reference Expression | Purpose |
| :--- | :--- | :--- |
| `PGHOST` | `${{jamsync-postgres.PGHOST}}` | Internal private IPv6 hostname (`postgres.railway.internal`) |
| `PGPORT` | `${{jamsync-postgres.PGPORT}}` | Port (`5432`) |
| `PGDATABASE` | `${{jamsync-postgres.PGDATABASE}}` | Database name (`railway` default) |
| `PGUSER` | `${{jamsync-postgres.PGUSER}}` | Database role username |
| `PGPASSWORD` | `${{jamsync-postgres.PGPASSWORD}}` | Database password |
| `PGSSLMODE` | `prefer` *(or `require` if enforced)* | PostgreSQL JDBC SSL mode |

Do **not** leave `DATABASE_URL` as a raw `postgresql://` string expecting Spring Boot to parse it automatically; [application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml) explicitly constructs the JDBC URL from `PGHOST`/`PGPORT`/`PGDATABASE`.

---

## 4. JDBC Configuration & Connection Pooling

- **Driver & URL** ([application-prod.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application-prod.yml)):
  ```yaml
  spring:
    datasource:
      url: ${SPRING_DATASOURCE_URL:jdbc:postgresql://${PGHOST:}:${PGPORT:5432}/${PGDATABASE:railway}?sslmode=${PGSSLMODE:prefer}}
      username: ${SPRING_DATASOURCE_USERNAME:${PGUSER:}}
      password: ${SPRING_DATASOURCE_PASSWORD:${PGPASSWORD:}}
      driver-class-name: org.postgresql.Driver
  ```
- **HikariCP Settings (`jamsync-hikari`)**:
  - `maximum-pool-size: ${DB_POOL_MAX_SIZE:10}`
  - `minimum-idle: ${DB_POOL_MIN_IDLE:2}`
  - `connection-timeout: ${DB_CONNECTION_TIMEOUT_MS:5000}`
  - `validation-timeout: 3000`
  - `data-source-properties.connectTimeout: ${DB_CONNECT_TIMEOUT_SECONDS:5}` and `socketTimeout: ${DB_SOCKET_TIMEOUT_SECONDS:15}` *(prevents `pgjdbc` threads from hanging indefinitely during silent TCP blackholes)*
- **Hibernate & JPA**: `spring.jpa.open-in-view: false` ([application.yml](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/application.yml)) and `ddl-auto: validate` in `prod` so Hibernate validates schema integrity without mutating tables outside Flyway.

---

## 5. Flyway Migration Procedure & Audit

- **Migration Files** (immutable once applied; never edit checksummed scripts):
  - [V1__init_schema.sql](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/db/migration/V1__init_schema.sql): `users`, `listening_rooms`, `room_participants`, `room_invitations`, `ON DELETE CASCADE` on room relations, `ON DELETE SET NULL` on creator/user soft refs, `chk_room_participants_identity`, partial unique constraints (`uk_active_room_user`, `uk_active_room_guest`).
  - [V2__performance_indexes.sql](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/resources/db/migration/V2__performance_indexes.sql): Idempotent (`IF NOT EXISTS`) functional & composite indexes (`idx_listening_rooms_upper_room_code`, `idx_users_lower_email`, `idx_users_lower_username`, `idx_room_participants_room_active_joined`).
- **Startup Behavior**:
  - `spring.flyway.enabled=true` and `validate-on-migrate=true`.
  - On a **fresh database**, Flyway applies `V1` then `V2` in transactional order before JPA schema validation.
  - On an **already-migrated database**, Flyway validates checksums and executes `0` migrations cleanly.
  - Future schema changes must always be added as a new `V3__*.sql` migration — never edit `V1` or `V2`.
  - **Destructive migration risk**: Never issue `DROP TABLE`, `DROP COLUMN`, or narrowing type casts in production without backing up first and expanding/contracting across two deploys, since rolling back application binaries does not un-drop deleted columns or data.

---

## 6. Security Controls

- **Private Network Only**: Keep Public Access / TCP Proxy off in `jamsync-postgres`.
- **Backend-Only Secrets**: DB credentials live strictly on `jamsync-backend` (never Vercel or `NEXT_PUBLIC_*`).
- **Startup Validation**: [ProductionSecurityValidator.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/config/ProductionSecurityValidator.java) fails startup in `prod` if `PGHOST` is missing (`jdbc:postgresql://:5432/...`) or points to `localhost` / `127.0.0.1`.
- **Log & Error Redaction**: `SensitiveDataRedactor` strips `password` / connection secrets from logs, and [GlobalExceptionHandler.java](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/src/main/java/com/jamsync/common/exception/GlobalExceptionHandler.java) maps `DataAccessException` and `TransactionException` to sanitized `503 SERVICE_UNAVAILABLE` JSON without SQL fragments or credentials.

---

## 7. Backup Strategy

Railway PostgreSQL stores data on a persistent Volume and supports two complementary backup layers:
1. **Railway Volume Snapshots (Platform Feature)**:
   - Incremental Copy-on-Write (CoW) volume backups configured under **`jamsync-postgres` → Backups**.
   - Recommended production schedules (once on a paid plan): **Daily** (retained **6 days**), **Weekly** (retained **27 days**), and **Monthly** (retained **89 days**).
   - **Plan / Quota Caveat**: Persistent always-on production hosting and practical volume storage/backups typically require Hobby/Pro (paid) plans; workspaces enforce per-volume backup limits (e.g., max 10 active backups per volume, manual backups capped at 50% of volume size). Continuous WAL Point-in-Time Recovery (`pgBackRest`) is documented on Railway Postgres templates when enabled/supported by template setup.
2. **Portable Logical Backups (`pg_dump`)**:
   - Because Railway Volume backups restore only inside the same Railway environment, take periodic `pg_dump -Fc` logical exports before major migrations or schema upgrades using matching PostgreSQL `16` client tooling (e.g., via an internal one-off job or temporary TCP proxy toggled off immediately afterward):
     ```bash
     pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" -Fc --no-owner -f jamsync_backup.dump
     ```

---

## 8. Restore Procedure (Safe Staging Verification First)

Always test restores in an **isolated staging/temporary database** before touching production:

1. **Logical Restore (`pg_restore`) into a fresh target database**:
   ```bash
   pg_restore -h "$STAGE_PGHOST" -p "$STAGE_PGPORT" -U "$STAGE_PGUSER" -d "$STAGE_PGDATABASE" \
     --clean --if-exists --no-owner jamsync_backup.dump
   ```
   *(For plain SQL dumps, use `psql -v ON_ERROR_STOP=1 -f jamsync_backup.sql`.)*
2. **Railway Volume Backup Restore**:
   - In **`jamsync-postgres` → Backups**, choose the target snapshot timestamp and click **Restore**; Railway mounts a restored volume while keeping the previous volume unmounted for safety, then review and click **Deploy**.
3. **Recovery Verification**:
   - Confirm Flyway history (`SELECT version, success FROM flyway_schema_history ORDER BY installed_rank;`).
   - Confirm row counts across `users`, `listening_rooms`, `room_participants`, and `room_invitations`, plus partial unique indexes (`SELECT indexname FROM pg_indexes WHERE tablename IN ('listening_rooms','room_participants','users');`).
   - Confirm `jamsync-backend` `/actuator/health/readiness` returns `200 UP` (`db` `UP`).

---

## 9. Database Health Checks

- `/actuator/health/liveness` excludes `db` so transient DB restarts do not trigger container crash-loops.
- `/actuator/health/readiness` includes `db` (Spring DataSource health indicator). During Postgres unavailability, readiness drops to `503 DOWN`, API DB calls return `503 SERVICE_UNAVAILABLE`, and `jamsync.db.failures` + `hikaricp.connections.pending` record the outage.

---

## 10. Performance Considerations

- `V2` functional indexes eliminate `Seq Scan` penalties on `UPPER(room_code)`, `LOWER(email)`, and `LOWER(username)`, and `idx_room_participants_room_active_joined` speeds active room roster queries.
- Concurrent joins serialize safely on per-room `FOR UPDATE` row locks (`findByRoomCodeForUpdate`), preventing `max_participants` races.
- Keep `DB_POOL_MAX_SIZE=10` tuned below managed PostgreSQL connection limits; scaling beyond single-instance backend or local baselines requires fresh cloud verification.

---

## 11. Pricing and Storage Considerations

- **Volume Sizing**: Free/Trial defaults to `0.5 GB` (services sleep after inactivity on Free), Hobby includes `5 GB`, and Pro starts at `50 GB` (resizable up to `1 TB`).
- **Billing**: Usage-based CPU, RAM, persistent volume GB-minutes, and incremental CoW backup snapshot GB-minutes. Private `*.railway.internal` DB traffic has `$0` egress; enabling a public TCP Proxy incurs `$0.05/GB` external egress.

---

## 12. Troubleshooting

- **`Invalid production PostgreSQL datasource URL` on boot**: Confirm `${{jamsync-postgres.PGHOST}}`, `PGPORT`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD` are wired on `jamsync-backend`.
- **UnknownHostException on `postgres.railway.internal`**: Confirm Private Networking is enabled on both services and [backend/Dockerfile](file:///Users/vishalkumar/Desktop/Projects/JamSync/backend/Dockerfile) uses `eclipse-temurin:21-jre-jammy`.
- **`FlywayValidateException` checksum mismatch**: A previously committed `V1`/`V2` script was altered; restore the original file or add a new `V3__` migration.
- **Hikari `Connection is not available` (`503`)**: Check `jamsync-postgres` health/disk usage and `hikaricp.connections.active` / `pending` metrics.

---

## 13. Exact Steps Requiring User Approval

1. Log in to `https://railway.com/` and approve Hobby/Pro billing or trial usage for persistent database hosting.
2. Create `jamsync-postgres` inside project `JamSync` (keep Public Networking off).
3. Wire `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` reference variables onto `jamsync-backend`.
4. Enable scheduled automated snapshots under `jamsync-postgres` → **Backups** after upgrading to an eligible paid plan.
