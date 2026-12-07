package com.jamsync.integration;

import com.jamsync.auth.security.JamSyncUserPrincipal;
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
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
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

import java.time.Instant;
import java.util.UUID;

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
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("spring.flyway.enabled", () -> "true");
        registry.add("spring.flyway.validate-on-migrate", () -> "true");
        registry.add("jamsync.redis.enabled", () -> "false");
    }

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
}
