package com.jamsync.participant.dto;

import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;

import java.time.Instant;
import java.util.UUID;

public record ParticipantResponse(
        UUID id,
        UUID roomId,
        UUID userId,
        String displayName,
        ParticipantRole role,
        boolean guest,
        Instant joinedAt,
        ConnectionStatus connectionStatus
) {
}
