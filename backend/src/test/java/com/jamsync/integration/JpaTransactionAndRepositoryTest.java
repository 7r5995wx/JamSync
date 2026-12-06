package com.jamsync.integration;

import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.service.RoomService;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class JpaTransactionAndRepositoryTest {

    @Autowired
    private TransactionTemplate transactionTemplate;
    @Autowired
    private UserRepository userRepository;
    @Autowired
    private ListeningRoomRepository roomRepository;
    @Autowired
    private RoomParticipantRepository participantRepository;
    @Autowired
    private RoomService roomService;
    @Autowired
    private RoomPresenceStore presenceStore;

    @Test
    void runtimeFailureInsideTransactionShouldRollbackUserAndRoomCreation() {
        String email = "tx_rollback_" + UUID.randomUUID() + "@jamsync.io";
        assertThrows(RuntimeException.class, () ->
                transactionTemplate.executeWithoutResult(status -> {
                    User host = userRepository.saveAndFlush(User.builder()
                            .username("tx_host_" + UUID.randomUUID().toString().substring(0, 6))
                            .email(email)
                            .passwordHash("hashed")
                            .role(UserRole.HOST)
                            .build());
                    roomService.createRoom(host.getId(), new CreateRoomRequest("Rolled Back", RoomVisibility.PUBLIC, 10));
                    throw new RuntimeException("Abort transaction");
                })
        );
        assertTrue(userRepository.findByEmailIgnoreCase(email).isEmpty());
        assertEquals(0, roomRepository.findAll().stream().filter(r -> "Rolled Back".equals(r.getName())).count());
    }

    @Test
    void endingPartyShouldMarkAllParticipantsLeftAndClearPresence() {
        User host = userRepository.save(User.builder()
                .username("cleanup_host_" + UUID.randomUUID().toString().substring(0, 6))
                .email("cleanup_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hashed")
                .role(UserRole.HOST)
                .build());

        RoomDetailResponse created = roomService.createRoom(
                host.getId(), new CreateRoomRequest("Persistent Party", RoomVisibility.PUBLIC, 12));
        UUID roomId = created.room().id();

        assertEquals(1L, participantRepository.countByRoomIdAndLeftAtIsNull(roomId));
        assertEquals(1L, presenceStore.countOnlineParticipants(roomId));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                host.getId(), null, host.getUsername(), UserRole.HOST, false, "jti-c", Instant.now().plusSeconds(600));
        roomService.endParty(created.room().roomCode(), hostPrincipal);

        assertEquals(0L, participantRepository.countByRoomIdAndLeftAtIsNull(roomId));
        assertEquals(0L, presenceStore.countOnlineParticipants(roomId));
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        assertFalse(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, host.getId()).isPresent());
        assertEquals(ConnectionStatus.LEFT,
                participantRepository.findById(created.participants().getFirst().id()).orElseThrow().getConnectionStatus());
    }
}
