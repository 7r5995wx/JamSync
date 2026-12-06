package com.jamsync.room;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.infrastructure.redis.InMemoryRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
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
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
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
                eventPublisher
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
}
