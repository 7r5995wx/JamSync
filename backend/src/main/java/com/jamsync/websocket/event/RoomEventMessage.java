package com.jamsync.websocket.event;

import java.time.Instant;
import java.util.Map;

public record RoomEventMessage(
        RoomEventType type,
        String roomCode,
        String actorName,
        Map<String, Object> payload,
        long sequence,
        Instant timestamp
) {
    public static RoomEventMessage of(
            RoomEventType type,
            String roomCode,
            String actorName,
            Map<String, Object> payload,
            long sequence
    ) {
        return new RoomEventMessage(type, roomCode, actorName, payload, sequence, Instant.now());
    }
}
