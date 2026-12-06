package com.jamsync.auth.service;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.auth.dto.CurrentIdentityResponse;
import com.jamsync.auth.dto.GuestTokenRequest;
import com.jamsync.auth.dto.LoginRequest;
import com.jamsync.auth.dto.RegisterRequest;
import com.jamsync.auth.repository.TokenRevocationStore;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.auth.security.JamSyncUserDetails;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ConflictException;
import com.jamsync.common.exception.ResourceNotFoundException;
import com.jamsync.user.dto.UserProfileResponse;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AuthServiceImpl implements AuthService {

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final AuthenticationManager authenticationManager;
    private final JwtTokenProvider jwtTokenProvider;
    private final TokenRevocationStore tokenRevocationStore;

    @Override
    @Transactional
    public AuthResponse register(RegisterRequest request) {
        String normalizedUsername = request.username().trim();
        String normalizedEmail = request.email().trim().toLowerCase();

        if (userRepository.existsByEmailIgnoreCase(normalizedEmail)) {
            throw new ConflictException("EMAIL_TAKEN", "Email is already registered");
        }
        if (userRepository.existsByUsernameIgnoreCase(normalizedUsername)) {
            throw new ConflictException("USERNAME_TAKEN", "Username is already taken");
        }

        User user = User.builder()
                .username(normalizedUsername)
                .email(normalizedEmail)
                .passwordHash(passwordEncoder.encode(request.password()))
                .role(UserRole.HOST)
                .build();

        User saved = userRepository.save(user);
        JwtTokenProvider.GeneratedToken token = jwtTokenProvider.generateUserToken(
                saved.getId(), saved.getUsername(), saved.getRole());

        return AuthResponse.forUser(token.token(), token.expiresAt(), UserProfileResponse.from(saved));
    }

    @Override
    @Transactional(readOnly = true)
    public AuthResponse login(LoginRequest request) {
        Authentication authentication = authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(request.identifier().trim(), request.password())
        );

        JamSyncUserDetails userDetails = (JamSyncUserDetails) authentication.getPrincipal();
        User user = userRepository.findById(userDetails.getId())
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));

        JwtTokenProvider.GeneratedToken token = jwtTokenProvider.generateUserToken(
                user.getId(), user.getUsername(), user.getRole());

        return AuthResponse.forUser(token.token(), token.expiresAt(), UserProfileResponse.from(user));
    }

    @Override
    public AuthResponse createGuestSession(GuestTokenRequest request) {
        String guestSessionId = UUID.randomUUID().toString();
        String displayName = request.displayName().trim();
        JwtTokenProvider.GeneratedToken token = jwtTokenProvider.generateGuestToken(guestSessionId, displayName);
        return AuthResponse.forGuest(token.token(), token.expiresAt(), guestSessionId, displayName);
    }

    @Override
    public void logout(JamSyncUserPrincipal principal) {
        if (principal != null && principal.jti() != null && principal.expiresAt() != null) {
            Duration remaining = Duration.between(Instant.now(), principal.expiresAt());
            if (!remaining.isNegative() && !remaining.isZero()) {
                tokenRevocationStore.revokeToken(principal.jti(), remaining);
            }
        }
    }

    @Override
    @Transactional(readOnly = true)
    public CurrentIdentityResponse getCurrentIdentity(JamSyncUserPrincipal principal) {
        if (principal.guest()) {
            return new CurrentIdentityResponse(
                    null,
                    principal.guestSessionId(),
                    principal.username(),
                    null,
                    null,
                    UserRole.LISTENER,
                    true
            );
        }

        User user = userRepository.findById(principal.userId())
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));
        return new CurrentIdentityResponse(
                user.getId(),
                null,
                user.getUsername(),
                user.getEmail(),
                user.getAvatarUrl(),
                user.getRole(),
                false
        );
    }
}
