package com.jamsync.streaming.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record BroadcastStateRequest(
        @NotNull(message = "Broadcasting state is required")
        Boolean broadcasting,

        AudioSourceType sourceType,

        @Size(max = 120, message = "Source label cannot exceed 120 characters")
        String sourceLabel
) {
}
