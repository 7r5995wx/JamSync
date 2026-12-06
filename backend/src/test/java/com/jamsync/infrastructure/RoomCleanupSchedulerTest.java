package com.jamsync.infrastructure;

import com.jamsync.infrastructure.redis.InMemoryRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.infrastructure.scheduler.RoomCleanupScheduler;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class RoomCleanupSchedulerTest {

    @Mock
    private ListeningRoomRepository roomRepository;
    @Mock
    private RoomInvitationRepository invitationRepository;
    @Mock
    private RoomParticipantRepository participantRepository;

    @Test
    void cleanupExpiredResourcesShouldCloseStaleRoomsParticipantsAndPresence() {
        RoomPresenceStore presenceStore = new InMemoryRoomPresenceStore();
        UUID staleRoomId = UUID.randomUUID();
        presenceStore.markParticipantOnline(staleRoomId, UUID.randomUUID(), "StaleHost");
        presenceStore.setBroadcastState(staleRoomId, new RoomPresenceStore.BroadcastState(
                true, UUID.randomUUID(), "StaleHost", "BROWSER_TAB_AUDIO", "YouTube", Instant.now().toEpochMilli()));

        when(invitationRepository.deleteExpiredInvitations(any(Instant.class))).thenReturn(2);
        when(roomRepository.findIdsByStatusAndCreatedAtBefore(eq(RoomStatus.CREATED), any(Instant.class)))
                .thenReturn(List.of(staleRoomId));
        when(roomRepository.endStaleCreatedRooms(
                eq(RoomStatus.CREATED), eq(RoomStatus.ENDED), any(Instant.class), any(Instant.class)))
                .thenReturn(1);

        RoomCleanupScheduler scheduler = new RoomCleanupScheduler(
                roomRepository, invitationRepository, participantRepository, presenceStore);
        scheduler.cleanupExpiredResources();

        verify(participantRepository).markAllLeftByRoomIds(
                eq(List.of(staleRoomId)), any(Instant.class), eq(ConnectionStatus.LEFT));
        assertEquals(0L, presenceStore.countOnlineParticipants(staleRoomId));
        assertTrue(presenceStore.getBroadcastState(staleRoomId).isEmpty());
    }
}
