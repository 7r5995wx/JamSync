package com.jamsync.integration;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ConflictException;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.participant.service.ParticipantService;
import com.jamsync.room.dto.CreateInvitationRequest;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.dto.RoomInvitationResponse;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import com.jamsync.room.service.RoomService;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxRepository;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxStore;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxWorker;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class PostgresTestcontainersIT {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("jamsync")
            .withUsername("jamsync")
            .withPassword("jamsync");

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.datasource.hikari.connection-timeout", () -> "1500");
        registry.add("spring.datasource.hikari.validation-timeout", () -> "1000");
        registry.add("spring.datasource.hikari.data-source-properties.connectTimeout", () -> "2");
        registry.add("spring.datasource.hikari.data-source-properties.socketTimeout", () -> "2");
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("spring.flyway.enabled", () -> "true");
        registry.add("spring.flyway.validate-on-migrate", () -> "true");
        registry.add("jamsync.redis.enabled", () -> "false");
    }

    @Autowired
    private DataSource dataSource;
    @Autowired
    private Flyway flyway;
    @Autowired
    private JdbcTemplate jdbcTemplate;
    @Autowired
    private TransactionTemplate transactionTemplate;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private ListeningRoomRepository roomRepository;
    @Autowired
    private RoomParticipantRepository participantRepository;
    @Autowired
    private RoomInvitationRepository invitationRepository;
    @Autowired
    private RoomService roomService;
    @Autowired
    private ParticipantService participantService;
    @Autowired
    private LiveKitModerationOutboxRepository outboxRepository;
    @Autowired
    private LiveKitModerationOutboxStore outboxStore;

    @Test
    void flywayHistoryAndPartialUniqueConstraintsShouldHoldInPostgres() {
        Integer appliedMigrations = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE version IN ('1', '2') AND success = TRUE",
                Integer.class
        );
        assertEquals(2, appliedMigrations);

        Integer perfIndexes = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM pg_indexes WHERE indexname IN ('idx_listening_rooms_upper_room_code', 'idx_users_lower_email', 'idx_users_lower_username', 'idx_room_participants_room_active_joined')",
                Integer.class
        );
        assertEquals(4, perfIndexes);

        User host = userRepository.save(User.builder()
                .username("tc_host_" + UUID.randomUUID().toString().substring(0, 8))
                .email("tc_host_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hashed")
                .role(UserRole.HOST)
                .build());

        User listener = userRepository.save(User.builder()
                .username("tc_listener_" + UUID.randomUUID().toString().substring(0, 8))
                .email("tc_listener_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hashed")
                .role(UserRole.LISTENER)
                .build());

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                host.getId(), null, host.getUsername(), UserRole.HOST, false, "jti-h", Instant.now().plusSeconds(600));
        JamSyncUserPrincipal listenerPrincipal = new JamSyncUserPrincipal(
                listener.getId(), null, listener.getUsername(), UserRole.LISTENER, false, "jti-l", Instant.now().plusSeconds(600));

        // 1. Private room creation, private code block, and invite-based join
        RoomDetailResponse roomDetail = roomService.createRoom(
                host.getId(), new CreateRoomRequest("Postgres Vinyl Room", RoomVisibility.PRIVATE, 15));
        UUID roomId = roomDetail.room().id();
        String roomCode = roomDetail.room().roomCode();

        assertThrows(ForbiddenException.class, () ->
                participantService.joinRoom(new JoinRoomRequest(roomCode, null, null), listenerPrincipal));

        RoomInvitationResponse invitation = roomService.createInvitation(
                roomCode, new CreateInvitationRequest(12), hostPrincipal);

        JoinRoomResponse guestJoin = participantService.joinRoom(
                new JoinRoomRequest(null, invitation.invitationToken(), "PG Guest"), null);
        assertTrue(guestJoin.participant().guest());

        // Partial unique index uk_active_room_guest must prevent duplicate active guest rows
        assertThrows(DataIntegrityViolationException.class, () ->
                participantRepository.saveAndFlush(RoomParticipant.builder()
                        .roomId(roomId)
                        .guestSessionId(guestJoin.guestAuth().guestSessionId())
                        .displayName("PG Guest Dup")
                        .role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now())
                        .connectionStatus(ConnectionStatus.CONNECTED)
                        .build())
        );

        // Partial unique index uk_active_room_user prevents duplicate active user rows,
        // but allows rejoining once left_at IS NOT NULL
        participantService.joinRoom(new JoinRoomRequest(null, invitation.invitationToken(), null), listenerPrincipal);
        assertThrows(DataIntegrityViolationException.class, () ->
                participantRepository.saveAndFlush(RoomParticipant.builder()
                        .roomId(roomId)
                        .userId(listener.getId())
                        .displayName(listener.getUsername())
                        .role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now())
                        .connectionStatus(ConnectionStatus.CONNECTED)
                        .build())
        );

        participantService.leaveRoom(roomCode, listenerPrincipal);
        JoinRoomResponse rejoined = participantService.joinRoom(
                new JoinRoomRequest(null, invitation.invitationToken(), null), listenerPrincipal);
        assertEquals(ConnectionStatus.CONNECTED, rejoined.participant().connectionStatus());

        // Check constraint: participant must carry either user_id or guest_session_id
        assertThrows(DataIntegrityViolationException.class, () ->
                participantRepository.saveAndFlush(RoomParticipant.builder()
                        .roomId(roomId)
                        .displayName("Orphan")
                        .role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now())
                        .connectionStatus(ConnectionStatus.CONNECTED)
                        .build())
        );

        // End party leaves all active participants cleanly in Postgres
        roomService.endParty(roomCode, hostPrincipal);
        assertEquals(0L, participantRepository.countByRoomIdAndLeftAtIsNull(roomId));
        assertTrue(invitationRepository.findByInvitationToken(invitation.invitationToken()).isPresent());

        // Cascade delete cleanup removes participants & invitations on room removal
        roomRepository.deleteById(roomId);
        roomRepository.flush();
        assertTrue(invitationRepository.findByInvitationToken(invitation.invitationToken()).isEmpty());
    }

    @Test
    void transactionalRollbackShouldRevertInsertedEntitiesOnPostgres() {
        String tempEmail = "rollback_" + UUID.randomUUID() + "@jamsync.io";
        assertThrows(IllegalStateException.class, () ->
                transactionTemplate.executeWithoutResult(status -> {
                    userRepository.saveAndFlush(User.builder()
                            .username("rb_" + UUID.randomUUID().toString().substring(0, 8))
                            .email(tempEmail)
                            .passwordHash("hashed")
                            .role(UserRole.LISTENER)
                            .build());
                    throw new IllegalStateException("Simulated rollback trigger");
                })
        );
        assertTrue(userRepository.findByEmailIgnoreCase(tempEmail).isEmpty());
    }

    @Test
    void flywayIncrementalUpgradeAndIdempotencyShouldSucceedOnPostgres() {
        // 1. Validate existing migrated database idempotently
        assertDoesNotThrow(flyway::validate);
        assertEquals(0, flyway.migrate().migrationsExecuted);

        // 2. Simulate clean V1 install followed by upgrade to latest (V2 + V3) on an isolated schema
        jdbcTemplate.execute("CREATE SCHEMA IF NOT EXISTS flyway_upgrade_check");
        try {
            Flyway v1Only = Flyway.configure()
                    .dataSource(dataSource)
                    .schemas("flyway_upgrade_check")
                    .locations("classpath:db/migration")
                    .target("1")
                    .load();
            assertEquals(1, v1Only.migrate().migrationsExecuted);

            Flyway upgradeToLatest = Flyway.configure()
                    .dataSource(dataSource)
                    .schemas("flyway_upgrade_check")
                    .locations("classpath:db/migration")
                    .validateOnMigrate(true)
                    .load();
            assertEquals(2, upgradeToLatest.migrate().migrationsExecuted);
            assertDoesNotThrow(upgradeToLatest::validate);
            assertEquals(0, upgradeToLatest.migrate().migrationsExecuted);
        } finally {
            jdbcTemplate.execute("DROP SCHEMA IF EXISTS flyway_upgrade_check CASCADE");
        }
    }

    @Test
    void concurrentRoomJoinsAndDatabaseInterruptionRecoveryShouldBeConsistent() throws Exception {
        User host = userRepository.save(User.builder()
                .username("pg_host_" + UUID.randomUUID().toString().substring(0, 8))
                .email("pg_host_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hashed")
                .role(UserRole.HOST)
                .build());
        RoomDetailResponse detail = roomService.createRoom(
                host.getId(), new CreateRoomRequest("PG Capacity Test", RoomVisibility.PUBLIC, 3));
        String roomCode = detail.room().roomCode();
        UUID roomId = detail.room().id();

        int contenders = 6;
        List<JamSyncUserPrincipal> users = new ArrayList<>();
        for (int i = 0; i < contenders; i++) {
            User u = userRepository.save(User.builder()
                    .username("pg_u" + i + "_" + UUID.randomUUID().toString().substring(0, 6))
                    .email("pg_u" + i + "_" + UUID.randomUUID() + "@jamsync.io")
                    .passwordHash("hashed")
                    .role(UserRole.LISTENER)
                    .build());
            users.add(new JamSyncUserPrincipal(u.getId(), null, u.getUsername(), UserRole.LISTENER, false, "jti-" + i, Instant.now().plusSeconds(600)));
        }

        ExecutorService pool = Executors.newFixedThreadPool(contenders);
        CountDownLatch ready = new CountDownLatch(contenders);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger joinedCount = new AtomicInteger();
        AtomicInteger conflictCount = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();

        for (JamSyncUserPrincipal p : users) {
            futures.add(pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                try {
                    participantService.joinRoom(new JoinRoomRequest(roomCode, null, p.username()), p);
                    joinedCount.incrementAndGet();
                } catch (ConflictException ex) {
                    conflictCount.incrementAndGet();
                }
                return null;
            }));
        }

        assertTrue(ready.await(5, TimeUnit.SECONDS));
        start.countDown();
        for (Future<?> f : futures) {
            f.get(10, TimeUnit.SECONDS);
        }
        pool.shutdownNow();

        // 1 host + 2 joined = maxParticipants (3); remaining 4 must receive ConflictException
        assertEquals(2, joinedCount.get());
        assertEquals(4, conflictCount.get());
        assertEquals(3L, participantRepository.countByRoomIdAndLeftAtIsNull(roomId));

        // Simulate transient Postgres pause & verify automatic pool recovery
        POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
        try {
            assertThrows(Exception.class, () -> roomRepository.findByRoomCodeIgnoreCase(roomCode));
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        assertTrue(roomRepository.findByRoomCodeIgnoreCase(roomCode).isPresent());
    }

    @Test
    void postgresFlywayOutboxAndConcurrentWorkersRespectSkipLockedWithoutDuplicates() throws Exception {
        Integer outboxMigrationCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM flyway_schema_history WHERE version = '3' AND success = TRUE",
                Integer.class
        );
        assertEquals(1, outboxMigrationCount);

        outboxRepository.deleteAll();
        int totalTasks = 8;
        for (int i = 0; i < totalTasks; i++) {
            outboxStore.enqueue(
                    LiveKitModerationOutboxEntry.LiveKitOutboxOperationType.REMOVE_PARTICIPANT,
                    "JAM-SKIP0" + i,
                    "identity-" + i
            );
        }

        java.util.Set<String> executedKeys = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
        AtomicInteger executionCount = new AtomicInteger(0);
        LiveKitRoomModerationService recordingModeration = new LiveKitRoomModerationService() {
            @Override
            public LiveKitSyncResult removeParticipant(String roomCode, String participantIdentity) {
                assertFalse(org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive());
                executionCount.incrementAndGet();
                executedKeys.add(roomCode + ":" + participantIdentity);
                try {
                    Thread.sleep(25);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                }
                return LiveKitSyncResult.applied(1);
            }

            @Override
            public LiveKitSyncResult demoteParticipantToListener(String roomCode, String participantIdentity) {
                return LiveKitSyncResult.applied(1);
            }

            @Override
            public LiveKitSyncResult deleteRoom(String roomCode) {
                return LiveKitSyncResult.applied(1);
            }
        };

        LiveKitModerationOutboxWorker worker1 =
                new LiveKitModerationOutboxWorker(outboxStore, recordingModeration, "pg-worker-1", 2, false);
        LiveKitModerationOutboxWorker worker2 =
                new LiveKitModerationOutboxWorker(outboxStore, recordingModeration, "pg-worker-2", 2, false);

        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        Future<Integer> f1 = pool.submit(() -> {
            ready.countDown();
            start.await(5, TimeUnit.SECONDS);
            return worker1.processDueEntries();
        });
        Future<Integer> f2 = pool.submit(() -> {
            ready.countDown();
            start.await(5, TimeUnit.SECONDS);
            return worker2.processDueEntries();
        });

        assertTrue(ready.await(5, TimeUnit.SECONDS));
        start.countDown();
        int processed1 = f1.get(15, TimeUnit.SECONDS);
        int processed2 = f2.get(15, TimeUnit.SECONDS);
        pool.shutdownNow();

        // FOR UPDATE SKIP LOCKED guarantees zero duplicate execution across concurrent Postgres workers
        assertEquals(totalTasks, processed1 + processed2);
        assertEquals(totalTasks, executionCount.get());
        assertEquals(totalTasks, executedKeys.size());
    }
}
