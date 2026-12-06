package com.jamsync.user.dto;

import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record UpdateProfileRequest(
        @Size(min = 3, max = 50, message = "Username must be between 3 and 50 characters")
        @Pattern(regexp = "^[a-zA-Z0-9_.-]+$", message = "Username may only contain letters, numbers, underscores, dots, and hyphens")
        String username,

        @Size(max = 512, message = "Avatar URL must not exceed 512 characters")
        @Pattern(regexp = "^$|^https?://.+", message = "Avatar URL must use http:// or https://")
        String avatarUrl
) {
}
