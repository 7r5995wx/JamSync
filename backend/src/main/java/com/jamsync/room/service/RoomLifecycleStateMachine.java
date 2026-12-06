package com.jamsync.room.service;

import com.jamsync.common.exception.InvalidRoomStateException;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.EnumMap;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;

@Component
public class RoomLifecycleStateMachine {

    private static final Map<RoomStatus, Set<RoomStatus>> ALLOWED_TRANSITIONS = new EnumMap<>(RoomStatus.class);

    static {
        ALLOWED_TRANSITIONS.put(RoomStatus.CREATED, EnumSet.of(RoomStatus.ACTIVE, RoomStatus.ENDED));
        ALLOWED_TRANSITIONS.put(RoomStatus.ACTIVE, EnumSet.of(RoomStatus.ENDED));
        ALLOWED_TRANSITIONS.put(RoomStatus.ENDED, EnumSet.noneOf(RoomStatus.class));
    }

    public boolean canTransition(RoomStatus current, RoomStatus target) {
        if (current == null || target == null) {
            return false;
        }
        return ALLOWED_TRANSITIONS.getOrDefault(current, EnumSet.noneOf(RoomStatus.class)).contains(target);
    }

    public void transition(ListeningRoom room, RoomStatus target) {
        RoomStatus current = room.getStatus();
        if (!canTransition(current, target)) {
            throw new InvalidRoomStateException(
                    "Invalid room lifecycle transition from " + current + " to " + target
            );
        }

        Instant now = Instant.now();
        room.setStatus(target);
        if (target == RoomStatus.ACTIVE) {
            room.setStartedAt(now);
        } else if (target == RoomStatus.ENDED) {
            room.setEndedAt(now);
        }
    }
}
