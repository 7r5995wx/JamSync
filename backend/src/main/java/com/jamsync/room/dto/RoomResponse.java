package com.jamsync.room.dto;

import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;

import java.time.Instant;
import java.util.UUID;

public record RoomResponse(
        UUID id,
        String roomCode,
        String name,
        UUID hostId,
        String hostUsername,
        RoomVisibility visibility,
        RoomStatus status,
        boolean locked,
        int maxParticipants,
        long activeParticipantCount,
        boolean broadcasting,
        String broadcastSourceType,
        String broadcastSourceLabel,
        Instant createdAt,
        Instant startedAt,
        Instant endedAt
) {
}
