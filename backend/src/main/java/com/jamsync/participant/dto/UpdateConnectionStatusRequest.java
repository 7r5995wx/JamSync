package com.jamsync.participant.dto;

import com.jamsync.participant.entity.ConnectionStatus;
import jakarta.validation.constraints.NotNull;

public record UpdateConnectionStatusRequest(
        @NotNull(message = "Connection status is required")
        ConnectionStatus status
) {
}
