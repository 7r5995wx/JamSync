package com.jamsync.room.dto;

import jakarta.validation.constraints.NotNull;

import java.util.UUID;

public record TransferHostRequest(
        @NotNull(message = "Target participant ID is required")
        UUID targetParticipantId
) {
}
