package com.jamsync.streaming.dto;

import java.time.Instant;
import java.util.UUID;

public record BroadcastSessionResponse(
        String roomCode,
        boolean broadcasting,
        UUID broadcasterParticipantId,
        String broadcasterName,
        AudioSourceType sourceType,
        String sourceLabel,
        Instant updatedAt
) {
}
