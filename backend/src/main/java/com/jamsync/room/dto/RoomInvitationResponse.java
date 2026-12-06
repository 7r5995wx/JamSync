package com.jamsync.room.dto;

import java.time.Instant;
import java.util.UUID;

public record RoomInvitationResponse(
        UUID id,
        UUID roomId,
        String roomCode,
        String invitationToken,
        String inviteUrl,
        Instant expiresAt,
        Instant createdAt
) {
}
