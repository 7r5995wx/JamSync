package com.jamsync.auth.security;

import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.UnauthorizedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.Optional;
import java.util.UUID;

public final class SecurityUtils {

    private SecurityUtils() {
    }

    public static Optional<JamSyncUserPrincipal> getCurrentPrincipal() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()) {
            return Optional.empty();
        }
        if (authentication.getPrincipal() instanceof JamSyncUserPrincipal principal) {
            return Optional.of(principal);
        }
        return Optional.empty();
    }

    public static JamSyncUserPrincipal requireCurrentPrincipal() {
        return getCurrentPrincipal()
                .orElseThrow(() -> new UnauthorizedException("Authentication is required"));
    }

    public static UUID requireAuthenticatedUserId() {
        JamSyncUserPrincipal principal = requireCurrentPrincipal();
        if (principal.guest() || principal.userId() == null) {
            throw new ForbiddenException("A registered account is required for this operation");
        }
        return principal.userId();
    }
}
