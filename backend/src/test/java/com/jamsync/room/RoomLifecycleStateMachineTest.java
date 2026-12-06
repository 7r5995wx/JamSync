package com.jamsync.room;

import com.jamsync.common.exception.InvalidRoomStateException;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.service.RoomLifecycleStateMachine;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class RoomLifecycleStateMachineTest {

    private RoomLifecycleStateMachine stateMachine;

    @BeforeEach
    void setUp() {
        stateMachine = new RoomLifecycleStateMachine();
    }

    @Test
    void createdToActiveShouldSucceedAndSetStartedAt() {
        ListeningRoom room = buildRoom(RoomStatus.CREATED);

        stateMachine.transition(room, RoomStatus.ACTIVE);

        assertEquals(RoomStatus.ACTIVE, room.getStatus());
        assertNotNull(room.getStartedAt());
        assertNull(room.getEndedAt());
    }

    @Test
    void activeToEndedShouldSucceedAndSetEndedAt() {
        ListeningRoom room = buildRoom(RoomStatus.ACTIVE);

        stateMachine.transition(room, RoomStatus.ENDED);

        assertEquals(RoomStatus.ENDED, room.getStatus());
        assertNotNull(room.getEndedAt());
    }

    @Test
    void createdToEndedShouldSucceed() {
        ListeningRoom room = buildRoom(RoomStatus.CREATED);

        stateMachine.transition(room, RoomStatus.ENDED);

        assertEquals(RoomStatus.ENDED, room.getStatus());
        assertNotNull(room.getEndedAt());
    }

    @Test
    void endedToActiveShouldThrowInvalidRoomStateException() {
        ListeningRoom room = buildRoom(RoomStatus.ENDED);

        assertThrows(InvalidRoomStateException.class, () -> stateMachine.transition(room, RoomStatus.ACTIVE));
    }

    @Test
    void activeToCreatedShouldThrowInvalidRoomStateException() {
        ListeningRoom room = buildRoom(RoomStatus.ACTIVE);

        assertThrows(InvalidRoomStateException.class, () -> stateMachine.transition(room, RoomStatus.CREATED));
    }

    @Test
    void sameStateTransitionShouldBeRejected() {
        ListeningRoom room = buildRoom(RoomStatus.ACTIVE);

        assertThrows(InvalidRoomStateException.class, () -> stateMachine.transition(room, RoomStatus.ACTIVE));
    }

    private ListeningRoom buildRoom(RoomStatus status) {
        return ListeningRoom.builder()
                .id(UUID.randomUUID())
                .roomCode("JAM-ABC123")
                .name("Late Night Beats")
                .hostId(UUID.randomUUID())
                .visibility(RoomVisibility.PUBLIC)
                .status(status)
                .maxParticipants(20)
                .build();
    }
}
