package com.jamsync.auth.security;

import com.jamsync.user.entity.UserRole;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import java.security.Principal;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

public record JamSyncUserPrincipal(
        UUID userId,
        String guestSessionId,
        String username,
        UserRole role,
        boolean guest,
        String jti,
        Instant expiresAt
) implements Principal {

    @Override
    public String getName() {
        return guest ? "guest:" + guestSessionId : userId.toString();
    }

    public String getActorKey() {
        return guest ? "guest:" + guestSessionId : "user:" + userId;
    }

    public Collection<? extends GrantedAuthority> getAuthorities() {
        if (guest) {
            return List.of(new SimpleGrantedAuthority("ROLE_GUEST"), new SimpleGrantedAuthority("ROLE_LISTENER"));
        }
        return List.of(new SimpleGrantedAuthority("ROLE_" + role.name()));
    }
}
