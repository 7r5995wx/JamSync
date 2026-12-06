package com.jamsync.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record GuestTokenRequest(
        @NotBlank(message = "Display name is required")
        @Size(min = 2, max = 60, message = "Display name must be between 2 and 60 characters")
        String displayName
) {
}
