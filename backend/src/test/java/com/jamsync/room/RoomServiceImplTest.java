package com.jamsync.room;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.infrastructure.redis.InMemoryRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.mapper.RoomMapper;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import com.jamsync.room.service.RoomCodeGenerator;
import com.jamsync.room.service.RoomLifecycleStateMachine;
import com.jamsync.room.service.RoomServiceImpl;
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
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RoomServiceImplTest {

    @Mock
    private ListeningRoomRepository roomRepository;
    @Mock
    private RoomInvitationRepository invitationRepository;
    @Mock
    private RoomParticipantRepository participantRepository;
    @Mock
    private UserRepository userRepository;
    @Mock
    private RoomEventPublisher eventPublisher;
    @Mock
    private LiveKitRoomModerationService liveKitModerationService;

    private RoomServiceImpl roomService;
    private RoomPresenceStore presenceStore;

    @BeforeEach
    void setUp() {
        presenceStore = new InMemoryRoomPresenceStore();
        roomService = new RoomServiceImpl(
                roomRepository,
                invitationRepository,
                participantRepository,
                userRepository,
                new RoomLifecycleStateMachine(),
                new RoomCodeGenerator(),
                new RoomMapper(),
                presenceStore,
                eventPublisher,
                liveKitModerationService
        );
    }

    @Test
    void createRoomShouldPersistRoomAndHostParticipant() {
        UUID hostId = UUID.randomUUID();
        User host = User.builder().id(hostId).username("vinyl_host").email("host@jamsync.io").passwordHash("hash").role(UserRole.HOST).build();

        when(userRepository.findById(hostId)).thenReturn(Optional.of(host));
        when(roomRepository.existsByRoomCodeIgnoreCase(any())).thenReturn(false);
        when(roomRepository.save(any())).thenAnswer(inv -> {
            ListeningRoom r = inv.getArgument(0);
            r.setId(UUID.randomUUID());
            r.setCreatedAt(Instant.now());
            return r;
        });
        when(participantRepository.save(any())).thenAnswer(inv -> {
            RoomParticipant p = inv.getArgument(0);
            p.setId(UUID.randomUUID());
            return p;
        });

        RoomDetailResponse response = roomService.createRoom(hostId, new CreateRoomRequest("Chill Lounge", RoomVisibility.PUBLIC, 30));

        assertNotNull(response.room().roomCode());
        assertEquals("Chill Lounge", response.room().name());
        assertEquals(RoomStatus.CREATED, response.room().status());
        assertEquals(1, response.participants().size());
        assertEquals(ParticipantRole.HOST, response.participants().getFirst().role());
    }

    @Test
    void nonHostShouldBeForbiddenFromStartingParty() {
        UUID hostId = UUID.randomUUID();
        UUID listenerId = UUID.randomUUID();
        ListeningRoom room = ListeningRoom.builder()
                .id(UUID.randomUUID())
                .roomCode("JAM-998877")
                .name("Private Session")
                .hostId(hostId)
                .visibility(RoomVisibility.PRIVATE)
                .status(RoomStatus.CREATED)
                .maxParticipants(10)
                .build();

        when(roomRepository.findByRoomCodeForUpdate("JAM-998877")).thenReturn(Optional.of(room));
        JamSyncUserPrincipal listenerPrincipal = new JamSyncUserPrincipal(
                listenerId, null, "listener1", UserRole.LISTENER, false, "jti-1", Instant.now().plusSeconds(600));

        assertThrows(ForbiddenException.class, () -> roomService.startParty("JAM-998877", listenerPrincipal));
        verify(roomRepository, never()).save(any());
    }

    @Test
    void endPartyShouldClearPresenceBroadcastAndResetWebsocketSequence() {
        UUID roomId = UUID.randomUUID();
        UUID hostId = UUID.randomUUID();
        ListeningRoom room = ListeningRoom.builder()
                .id(roomId)
                .roomCode("JAM-END01")
                .name("Closing Set")
                .hostId(hostId)
                .visibility(RoomVisibility.PUBLIC)
                .status(RoomStatus.ACTIVE)
                .maxParticipants(20)
                .startedAt(Instant.now().minusSeconds(300))
                .build();

        presenceStore.markParticipantOnline(roomId, UUID.randomUUID(), "HostDJ");
        presenceStore.setBroadcastState(roomId, new RoomPresenceStore.BroadcastState(
                true, UUID.randomUUID(), "HostDJ", "BROWSER_TAB_AUDIO", "YouTube Tab", Instant.now().toEpochMilli()
        ));

        when(roomRepository.findByRoomCodeForUpdate("JAM-END01")).thenReturn(Optional.of(room));
        when(roomRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(userRepository.findById(hostId)).thenReturn(Optional.of(
                User.builder().id(hostId).username("HostDJ").email("host@jamsync.io").passwordHash("h").role(UserRole.HOST).build()
        ));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostId, null, "HostDJ", UserRole.HOST, false, "jti-1", Instant.now().plusSeconds(600));

        RoomDetailResponse ended = roomService.endParty("JAM-END01", hostPrincipal);

        assertEquals(RoomStatus.ENDED, ended.room().status());
        assertFalse(ended.room().broadcasting());
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        assertEquals(0L, presenceStore.countOnlineParticipants(roomId));
        verify(participantRepository).markAllLeftByRoomId(eq(roomId), any(Instant.class), eq(ConnectionStatus.LEFT));
        verify(eventPublisher).publish(eq("JAM-END01"), eq(RoomEventType.ROOM_ENDED), eq("HostDJ"), any());
        verify(eventPublisher).resetSequence("JAM-END01");
        verify(liveKitModerationService).deleteRoom("JAM-END01");

        // Repeated end-party request on already-ENDED room must be safe and idempotent
        RoomDetailResponse repeated = roomService.endParty("JAM-END01", hostPrincipal);
        assertEquals(RoomStatus.ENDED, repeated.room().status());
        verify(liveKitModerationService, times(2)).deleteRoom("JAM-END01");
        verify(eventPublisher, times(1)).publish(eq("JAM-END01"), eq(RoomEventType.ROOM_ENDED), eq("HostDJ"), any());
    }

    @Test
    void nonMemberShouldNotViewPrivateRoomDetails() {
        UUID roomId = UUID.randomUUID();
        UUID hostId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        ListeningRoom room = ListeningRoom.builder()
                .id(roomId)
                .roomCode("JAM-PRIV1")
                .name("Secret Session")
                .hostId(hostId)
                .visibility(RoomVisibility.PRIVATE)
                .status(RoomStatus.ACTIVE)
                .maxParticipants(10)
                .build();

        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PRIV1")).thenReturn(Optional.of(room));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, outsiderId))
                .thenReturn(Optional.empty());

        JamSyncUserPrincipal outsider = new JamSyncUserPrincipal(
                outsiderId, null, "Outsider", UserRole.LISTENER, false, "jti-2", Instant.now().plusSeconds(600));

        assertThrows(ForbiddenException.class, () -> roomService.getRoomDetails("JAM-PRIV1", outsider));
    }
}
