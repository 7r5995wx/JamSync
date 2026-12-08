package com.jamsync.integration;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.participant.service.ParticipantService;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.service.RoomService;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxRepository;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.streaming.service.StreamingService;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

@SpringBootTest
@ActiveProfiles("test")
class LiveKitModerationTransactionTest {

    @MockitoBean
    private LiveKitRoomModerationService liveKitModerationService;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private RoomService roomService;

    @Autowired
    private ParticipantService participantService;

    @Autowired
    private StreamingService streamingService;

    @Autowired
    private RoomParticipantRepository participantRepository;

    @Autowired
    private LiveKitModerationOutboxRepository outboxRepository;

    @Autowired
    private TransactionTemplate transactionTemplate;

    @Test
    void liveKitModerationExecutesStrictlyAfterCommitAndPreservesDbConsistency() {
        User host = userRepository.save(User.builder()
                .username("tx_host_" + UUID.randomUUID().toString().substring(0, 6))
                .email("tx_host_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hash")
                .role(UserRole.HOST)
                .build());
        User member = userRepository.save(User.builder()
                .username("tx_member_" + UUID.randomUUID().toString().substring(0, 6))
                .email("tx_member_" + UUID.randomUUID() + "@jamsync.io")
                .passwordHash("hash")
                .role(UserRole.LISTENER)
                .build());

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                host.getId(), null, host.getUsername(), UserRole.HOST, false, "jti-h", Instant.now().plusSeconds(600));
        JamSyncUserPrincipal memberPrincipal = new JamSyncUserPrincipal(
                member.getId(), null, member.getUsername(), UserRole.LISTENER, false, "jti-m", Instant.now().plusSeconds(600));

        RoomDetailResponse created = roomService.createRoom(
                host.getId(), new CreateRoomRequest("Tx Moderation Room", RoomVisibility.PUBLIC, 10));
        String roomCode = created.room().roomCode();
        JoinRoomResponse joined = participantService.joinRoom(new JoinRoomRequest(roomCode, null, null), memberPrincipal);
        UUID memberParticipantId = joined.participant().id();

        when(liveKitModerationService.demoteParticipantToListener(anyString(), anyString()))
                .thenAnswer(inv -> {
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive(),
                            "LiveKit HTTP calls must not execute inside an active DB transaction");
                    return LiveKitRoomModerationService.LiveKitSyncResult.applied(1);
                });
        when(liveKitModerationService.removeParticipant(anyString(), anyString()))
                .thenAnswer(inv -> {
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive(),
                            "LiveKit HTTP calls must not execute inside an active DB transaction");
                    return LiveKitRoomModerationService.LiveKitSyncResult.failed(3, "IOException");
                });
        when(liveKitModerationService.deleteRoom(anyString()))
                .thenAnswer(inv -> {
                    assertFalse(TransactionSynchronizationManager.isActualTransactionActive(),
                            "LiveKit HTTP calls must not execute inside an active DB transaction");
                    return LiveKitRoomModerationService.LiveKitSyncResult.applied(1);
                });

        // 1. Promote to CO_HOST and verify publish token, then demote to LISTENER -> LiveKit demote after commit
        participantService.updateParticipantRole(roomCode, memberParticipantId, ParticipantRole.CO_HOST, hostPrincipal);
        assertTrue(streamingService.issueToken(roomCode, memberPrincipal).canPublish());

        participantService.updateParticipantRole(roomCode, memberParticipantId, ParticipantRole.LISTENER, hostPrincipal);
        verify(liveKitModerationService).demoteParticipantToListener(roomCode, memberParticipantId.toString());
        assertEquals(1, outboxRepository.findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
                roomCode, LiveKitModerationOutboxEntry.LiveKitOutboxOperationType.DEMOTE_CO_HOST).size());

        StreamingTokenResponse postDemotionToken = streamingService.issueToken(roomCode, memberPrincipal);
        assertFalse(postDemotionToken.canPublish());

        // 2. Rolled-back transaction must NOT leave an outbox entry or invoke LiveKit removal
        transactionTemplate.executeWithoutResult(status -> {
            participantService.removeParticipant(roomCode, memberParticipantId, hostPrincipal);
            status.setRollbackOnly();
        });
        verify(liveKitModerationService, never()).removeParticipant(roomCode, memberParticipantId.toString());
        assertTrue(outboxRepository.findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
                roomCode, LiveKitModerationOutboxEntry.LiveKitOutboxOperationType.REMOVE_PARTICIPANT).isEmpty());
        assertTrue(participantRepository.findByIdAndRoomIdAndLeftAtIsNull(memberParticipantId, created.room().id()).isPresent());

        // 3. Committed kick keeps DB membership KICKED even when LiveKit returns FAILED (and retains retryable PENDING outbox entry)
        participantService.removeParticipant(roomCode, memberParticipantId, hostPrincipal);
        verify(liveKitModerationService).removeParticipant(roomCode, memberParticipantId.toString());
        assertEquals(ConnectionStatus.KICKED,
                participantRepository.findByIdAndRoomId(memberParticipantId, created.room().id()).orElseThrow().getConnectionStatus());
        var kickOutbox = outboxRepository.findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
                roomCode, LiveKitModerationOutboxEntry.LiveKitOutboxOperationType.REMOVE_PARTICIPANT);
        assertEquals(1, kickOutbox.size());
        assertEquals(LiveKitModerationOutboxEntry.LiveKitOutboxStatus.PENDING, kickOutbox.getFirst().getStatus());
        assertEquals(1, kickOutbox.getFirst().getAttemptCount());

        // Removed participant cannot obtain a replacement LiveKit token
        assertThrows(com.jamsync.common.exception.ForbiddenException.class, () ->
                streamingService.issueToken(roomCode, memberPrincipal));

        // 4. End party creates DELETE_ROOM outbox entry, invokes LiveKit deleteRoom after commit, and idempotently handles repeated endParty
        RoomDetailResponse ended = roomService.endParty(roomCode, hostPrincipal);
        assertEquals(RoomStatus.ENDED, ended.room().status());
        roomService.endParty(roomCode, hostPrincipal);
        verify(liveKitModerationService, times(2)).deleteRoom(roomCode);
        var deleteOutbox = outboxRepository.findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
                roomCode, LiveKitModerationOutboxEntry.LiveKitOutboxOperationType.DELETE_ROOM);
        assertEquals(2, deleteOutbox.size());
        assertEquals(LiveKitModerationOutboxEntry.LiveKitOutboxStatus.SUCCEEDED, deleteOutbox.getFirst().getStatus());
        // Ended room refuses replacement tokens even for the host
        assertThrows(com.jamsync.common.exception.InvalidRoomStateException.class, () ->
                streamingService.issueToken(roomCode, hostPrincipal));
    }
}
