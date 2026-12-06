package com.jamsync.room.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

public record CreateInvitationRequest(
        @Min(value = 1, message = "Expiration must be at least 1 hour")
        @Max(value = 168, message = "Expiration cannot exceed 168 hours (7 days)")
        Integer expiresInHours
) {
    public int resolvedExpiresInHours(int defaultHours) {
        return expiresInHours != null ? expiresInHours : defaultHours;
    }
}
