package com.jamsync.auth.dto;

import com.jamsync.user.entity.UserRole;

import java.util.UUID;

public record CurrentIdentityResponse(
        UUID userId,
        String guestSessionId,
        String username,
        String email,
        String avatarUrl,
        UserRole role,
        boolean guest
) {
}
