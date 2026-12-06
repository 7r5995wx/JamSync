package com.jamsync.websocket.event;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ChatReactionPayload(
        @NotBlank(message = "Content is required")
        @Size(max = 300, message = "Message cannot exceed 300 characters")
        String content,

        boolean reaction
) {
}
