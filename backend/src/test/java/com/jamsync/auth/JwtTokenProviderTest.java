package com.jamsync.auth;

import com.jamsync.auth.repository.InMemoryTokenRevocationStore;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.user.entity.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class JwtTokenProviderTest {

    private JwtTokenProvider jwtTokenProvider;
    private InMemoryTokenRevocationStore revocationStore;

    @BeforeEach
    void setUp() {
        revocationStore = new InMemoryTokenRevocationStore();
        jwtTokenProvider = new JwtTokenProvider(
                "jamsync-unit-test-secret-key-with-at-least-32-chars",
                3600000L,
                1800000L,
                new ObjectMapper(),
                revocationStore
        );
    }

    @Test
    void userTokenShouldRoundTripAndSupportRevocation() {
        UUID userId = UUID.randomUUID();
        JwtTokenProvider.GeneratedToken generated = jwtTokenProvider.generateUserToken(userId, "dj_vibe", UserRole.HOST);

        Optional<JamSyncUserPrincipal> parsed = jwtTokenProvider.parseAndValidate(generated.token());
        assertTrue(parsed.isPresent());
        assertEquals(userId, parsed.get().userId());
        assertEquals("dj_vibe", parsed.get().username());
        assertEquals(UserRole.HOST, parsed.get().role());
        assertFalse(parsed.get().guest());

        revocationStore.revokeToken(generated.jti(), Duration.ofMinutes(10));
        assertTrue(jwtTokenProvider.parseAndValidate(generated.token()).isEmpty());
    }

    @Test
    void guestTokenShouldMarkGuestFlagAndSessionId() {
        JwtTokenProvider.GeneratedToken generated = jwtTokenProvider.generateGuestToken("guest-123", "Alex");

        Optional<JamSyncUserPrincipal> parsed = jwtTokenProvider.parseAndValidate(generated.token());
        assertTrue(parsed.isPresent());
        assertTrue(parsed.get().guest());
        assertNull(parsed.get().userId());
        assertEquals("guest-123", parsed.get().guestSessionId());
        assertEquals("Alex", parsed.get().username());
        assertEquals(UserRole.LISTENER, parsed.get().role());
    }

    @Test
    void tamperedTokenShouldBeRejected() {
        JwtTokenProvider.GeneratedToken generated = jwtTokenProvider.generateUserToken(UUID.randomUUID(), "alice", UserRole.HOST);
        String tampered = generated.token() + "tamper";

        assertTrue(jwtTokenProvider.parseAndValidate(tampered).isEmpty());
    }
}
