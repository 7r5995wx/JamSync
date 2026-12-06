package com.jamsync.auth.dto;

import com.jamsync.user.dto.UserProfileResponse;

import java.time.Instant;

public record AuthResponse(
        String accessToken,
        String tokenType,
        Instant expiresAt,
        boolean guest,
        String guestSessionId,
        String displayName,
        UserProfileResponse user
) {
    public static AuthResponse forUser(String accessToken, Instant expiresAt, UserProfileResponse user) {
        return new AuthResponse(accessToken, "Bearer", expiresAt, false, null, user.username(), user);
    }

    public static AuthResponse forGuest(String accessToken, Instant expiresAt, String guestSessionId, String displayName) {
        return new AuthResponse(accessToken, "Bearer", expiresAt, true, guestSessionId, displayName, null);
    }
}
