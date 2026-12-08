package com.jamsync.participant;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.service.AuthService;
import com.jamsync.common.exception.BadRequestException;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.ResourceNotFoundException;
import com.jamsync.infrastructure.redis.InMemoryRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.dto.ParticipantResponse;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.participant.service.ParticipantServiceImpl;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.mapper.RoomMapper;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ParticipantServiceImplTest {

    @Mock
    private ListeningRoomRepository roomRepository;
    @Mock
    private RoomInvitationRepository invitationRepository;
    @Mock
    private RoomParticipantRepository participantRepository;
    @Mock
    private UserRepository userRepository;
    @Mock
    private AuthService authService;
    @Mock
    private RoomEventPublisher eventPublisher;
    @Mock
    private LiveKitRoomModerationService liveKitModerationService;

    private RoomPresenceStore presenceStore;
    private ParticipantServiceImpl participantService;

    private UUID roomId;
    private UUID hostUserId;
    private ListeningRoom activeRoom;

    @BeforeEach
    void setUp() {
        presenceStore = new InMemoryRoomPresenceStore();
        participantService = new ParticipantServiceImpl(
                roomRepository,
                invitationRepository,
                participantRepository,
                userRepository,
                authService,
                new RoomMapper(),
                presenceStore,
                eventPublisher,
                liveKitModerationService
        );

        roomId = UUID.randomUUID();
        hostUserId = UUID.randomUUID();
        activeRoom = ListeningRoom.builder()
                .id(roomId)
                .roomCode("JAM-PART01")
                .name("Reconnect Lounge")
                .hostId(hostUserId)
                .visibility(RoomVisibility.PUBLIC)
                .status(RoomStatus.ACTIVE)
                .maxParticipants(20)
                .build();
    }

    @Test
    void hostLeavingWhileBroadcastingShouldClearBroadcastStateAndPublishStop() {
        UUID hostParticipantId = UUID.randomUUID();
        RoomParticipant hostParticipant = RoomParticipant.builder()
                .id(hostParticipantId)
                .roomId(roomId)
                .userId(hostUserId)
                .displayName("DJ_Host")
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        presenceStore.setBroadcastState(roomId, new RoomPresenceStore.BroadcastState(
                true, hostParticipantId, "DJ_Host", "BROWSER_SYSTEM_AUDIO", "Spotify", Instant.now().toEpochMilli()
        ));

        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId))
                .thenReturn(Optional.of(hostParticipant));

        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        participantService.leaveRoom("JAM-PART01", principal);

        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.BROADCAST_STOPPED), eq("DJ_Host"), any());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.PARTICIPANT_LEFT), eq("DJ_Host"), any());
    }

    @Test
    void rejoiningAsReconnectingHostShouldRestoreConnectedWithoutDuplicateParticipant() {
        UUID hostParticipantId = UUID.randomUUID();
        RoomParticipant existingHost = RoomParticipant.builder()
                .id(hostParticipantId)
                .roomId(roomId)
                .userId(hostUserId)
                .displayName("DJ_Host")
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.RECONNECTING)
                .build();

        when(roomRepository.findByRoomCodeForUpdate("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId))
                .thenReturn(Optional.of(existingHost));
        when(participantRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(participantRepository.findByRoomIdAndLeftAtIsNullOrderByJoinedAtAsc(roomId))
                .thenReturn(List.of(existingHost));
        when(userRepository.findById(hostUserId)).thenReturn(Optional.of(
                User.builder().id(hostUserId).username("DJ_Host").email("dj@jamsync.io").passwordHash("h").role(UserRole.HOST).build()));

        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        JoinRoomResponse response = participantService.joinRoom(new JoinRoomRequest("JAM-PART01", null, null), principal);

        assertEquals(ConnectionStatus.CONNECTED, response.participant().connectionStatus());
        assertEquals(1, response.room().participants().size());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.HOST_CONNECTION_CHANGED), eq("DJ_Host"), any());
        verify(eventPublisher, never()).publish(eq("JAM-PART01"), eq(RoomEventType.PARTICIPANT_JOINED), any(), any());
    }

    @Test
    void updateConnectionStatusShouldRejectTerminalLeftStatus() {
        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        assertThrows(BadRequestException.class, () ->
                participantService.updateConnectionStatus("JAM-PART01", ConnectionStatus.LEFT, principal));
    }

    @Test
    void updateConnectionStatusShouldNotifyRoomOnHostDisconnect() {
        UUID hostParticipantId = UUID.randomUUID();
        RoomParticipant hostParticipant = RoomParticipant.builder()
                .id(hostParticipantId)
                .roomId(roomId)
                .userId(hostUserId)
                .displayName("DJ_Host")
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId))
                .thenReturn(Optional.of(hostParticipant));
        when(participantRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        ParticipantResponse res = participantService.updateConnectionStatus(
                "JAM-PART01", ConnectionStatus.RECONNECTING, principal);

        assertEquals(ConnectionStatus.RECONNECTING, res.connectionStatus());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.HOST_CONNECTION_CHANGED), eq("DJ_Host"), any());
    }

    @Test
    void disconnectedBroadcasterShouldClearBroadcastStateAndPublishStopped() {
        UUID hostParticipantId = UUID.randomUUID();
        RoomParticipant hostParticipant = RoomParticipant.builder()
                .id(hostParticipantId)
                .roomId(roomId)
                .userId(hostUserId)
                .displayName("DJ_Host")
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        presenceStore.setBroadcastState(roomId, new RoomPresenceStore.BroadcastState(
                true, hostParticipantId, "DJ_Host", "BROWSER_TAB_AUDIO", "YouTube Tab", Instant.now().toEpochMilli()
        ));

        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId))
                .thenReturn(Optional.of(hostParticipant));
        when(participantRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        ParticipantResponse res = participantService.updateConnectionStatus(
                "JAM-PART01", ConnectionStatus.DISCONNECTED, principal);

        assertEquals(ConnectionStatus.DISCONNECTED, res.connectionStatus());
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.BROADCAST_STOPPED), eq("DJ_Host"), any());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.HOST_CONNECTION_CHANGED), eq("DJ_Host"), any());
    }

    @Test
    void demotingBroadcastingCoHostShouldClearBroadcastState() {
        UUID coHostParticipantId = UUID.randomUUID();
        RoomParticipant coHostParticipant = RoomParticipant.builder()
                .id(coHostParticipantId)
                .roomId(roomId)
                .userId(UUID.randomUUID())
                .displayName("CoHost_Sam")
                .role(ParticipantRole.CO_HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        presenceStore.setBroadcastState(roomId, new RoomPresenceStore.BroadcastState(
                true, coHostParticipantId, "CoHost_Sam", "BROWSER_TAB_AUDIO", "YouTube Tab", Instant.now().toEpochMilli()
        ));

        when(roomRepository.findByRoomCodeForUpdate("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByIdAndRoomIdAndLeftAtIsNull(coHostParticipantId, roomId))
                .thenReturn(Optional.of(coHostParticipant));
        when(participantRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-host", Instant.now().plusSeconds(600));

        ParticipantResponse updated = participantService.updateParticipantRole(
                "JAM-PART01", coHostParticipantId, ParticipantRole.LISTENER, hostPrincipal);

        assertEquals(ParticipantRole.LISTENER, updated.role());
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.BROADCAST_STOPPED), eq("DJ_Host"), any());
        verify(eventPublisher).publish(eq("JAM-PART01"), eq(RoomEventType.PARTICIPANT_ROLE_UPDATED), eq("DJ_Host"), any());
    }

    @Test
    void privateRoomJoinByRoomCodeWithoutInvitationShouldBeDeniedForNonMembers() {
        ListeningRoom privateRoom = ListeningRoom.builder()
                .id(roomId)
                .roomCode("JAM-PRIV88")
                .name("Invite Only")
                .hostId(hostUserId)
                .visibility(RoomVisibility.PRIVATE)
                .status(RoomStatus.ACTIVE)
                .maxParticipants(10)
                .build();

        UUID intruderUserId = UUID.randomUUID();
        when(roomRepository.findByRoomCodeForUpdate("JAM-PRIV88")).thenReturn(Optional.of(privateRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, intruderUserId))
                .thenReturn(Optional.empty());

        JamSyncUserPrincipal intruderPrincipal = new JamSyncUserPrincipal(
                intruderUserId, null, "Intruder", UserRole.LISTENER, false, "jti-intr", Instant.now().plusSeconds(600));

        assertThrows(ForbiddenException.class, () ->
                participantService.joinRoom(new JoinRoomRequest("JAM-PRIV88", null, null), intruderPrincipal));

        assertThrows(ForbiddenException.class, () ->
                participantService.joinRoom(new JoinRoomRequest("JAM-PRIV88", null, "Anon"), null));
        verify(authService, never()).createGuestSession(any());
    }

    @Test
    void kickingParticipantTriggersLiveKitRemovalAndHandlesRepeatedOrCrossRoomSafely() {
        UUID kickedParticipantId = UUID.randomUUID();
        RoomParticipant target = RoomParticipant.builder()
                .id(kickedParticipantId)
                .roomId(roomId)
                .userId(UUID.randomUUID())
                .displayName("Troublemaker")
                .role(ParticipantRole.LISTENER)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        when(roomRepository.findByRoomCodeForUpdate("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByIdAndRoomIdAndLeftAtIsNull(kickedParticipantId, roomId))
                .thenReturn(Optional.of(target))
                .thenReturn(Optional.empty());
        when(participantRepository.findByIdAndRoomId(kickedParticipantId, roomId))
                .thenReturn(Optional.of(target));
        when(liveKitModerationService.removeParticipant("JAM-PART01", kickedParticipantId.toString()))
                .thenReturn(LiveKitRoomModerationService.LiveKitSyncResult.failed(3, "IOException"));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-host", Instant.now().plusSeconds(600));

        // Even if LiveKit API fails, DB kick remains committed (not rolled back or left active)
        assertDoesNotThrow(() -> participantService.removeParticipant("JAM-PART01", kickedParticipantId, hostPrincipal));
        assertEquals(ConnectionStatus.KICKED, target.getConnectionStatus());
        assertNotNull(target.getLeftAt());

        // Second kick request for same already-kicked participant is idempotent without duplicate STOMP event
        assertDoesNotThrow(() -> participantService.removeParticipant("JAM-PART01", kickedParticipantId, hostPrincipal));
        verify(liveKitModerationService, times(2)).removeParticipant("JAM-PART01", kickedParticipantId.toString());
        verify(eventPublisher, times(1)).publish(eq("JAM-PART01"), eq(RoomEventType.PARTICIPANT_REMOVED), eq("DJ_Host"), any());

        // Cross-room participant ID must fail with ResourceNotFoundException and never invoke LiveKit removal
        UUID otherRoomParticipantId = UUID.randomUUID();
        when(participantRepository.findByIdAndRoomIdAndLeftAtIsNull(otherRoomParticipantId, roomId)).thenReturn(Optional.empty());
        when(participantRepository.findByIdAndRoomId(otherRoomParticipantId, roomId)).thenReturn(Optional.empty());
        assertThrows(ResourceNotFoundException.class, () ->
                participantService.removeParticipant("JAM-PART01", otherRoomParticipantId, hostPrincipal));
        verify(liveKitModerationService, never()).removeParticipant("JAM-PART01", otherRoomParticipantId.toString());
    }

    @Test
    void demotingCoHostTriggersLiveKitPermissionUpdateWhilePromotionDoesNot() {
        UUID coHostParticipantId = UUID.randomUUID();
        RoomParticipant coHostParticipant = RoomParticipant.builder()
                .id(coHostParticipantId)
                .roomId(roomId)
                .userId(UUID.randomUUID())
                .displayName("CoHost_Sam")
                .role(ParticipantRole.CO_HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        when(roomRepository.findByRoomCodeForUpdate("JAM-PART01")).thenReturn(Optional.of(activeRoom));
        when(participantRepository.findByIdAndRoomIdAndLeftAtIsNull(coHostParticipantId, roomId))
                .thenReturn(Optional.of(coHostParticipant));
        when(participantRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(liveKitModerationService.demoteParticipantToListener("JAM-PART01", coHostParticipantId.toString()))
                .thenReturn(LiveKitRoomModerationService.LiveKitSyncResult.applied(1));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "DJ_Host", UserRole.HOST, false, "jti-host", Instant.now().plusSeconds(600));

        participantService.updateParticipantRole("JAM-PART01", coHostParticipantId, ParticipantRole.LISTENER, hostPrincipal);
        verify(liveKitModerationService).demoteParticipantToListener("JAM-PART01", coHostParticipantId.toString());

        // Promoting listener -> co-host should NOT call demoteParticipantToListener
        participantService.updateParticipantRole("JAM-PART01", coHostParticipantId, ParticipantRole.CO_HOST, hostPrincipal);
        verifyNoMoreInteractions(liveKitModerationService);
    }
}
