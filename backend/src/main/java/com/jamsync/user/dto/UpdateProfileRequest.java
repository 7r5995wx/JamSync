package com.jamsync.user.dto;

import jakarta.validation.constraints.Size;

public record UpdateProfileRequest(
        @Size(min = 3, max = 50, message = "Username must be between 3 and 50 characters")
        String username,

        @Size(max = 512, message = "Avatar URL must not exceed 512 characters")
        String avatarUrl
) {
}
