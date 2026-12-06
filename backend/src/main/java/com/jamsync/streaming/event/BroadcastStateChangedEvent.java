package com.jamsync.streaming.event;

import com.jamsync.streaming.dto.AudioSourceType;

import java.time.Instant;
import java.util.UUID;

public record BroadcastStateChangedEvent(
        String roomCode,
        boolean broadcasting,
        UUID broadcasterParticipantId,
        String broadcasterName,
        AudioSourceType sourceType,
        String sourceLabel,
        Instant occurredAt
) {
}
