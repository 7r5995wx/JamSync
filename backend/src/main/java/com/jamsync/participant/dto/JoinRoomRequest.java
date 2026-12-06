package com.jamsync.participant.dto;

import com.jamsync.common.validation.ValidRoomCode;
import jakarta.validation.constraints.Size;

public record JoinRoomRequest(
        @ValidRoomCode
        String roomCode,

        @Size(max = 128, message = "Invitation token is too long")
        String invitationToken,

        @Size(min = 2, max = 60, message = "Display name must be between 2 and 60 characters")
        String displayName
) {
}
