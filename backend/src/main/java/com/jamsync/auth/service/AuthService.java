package com.jamsync.auth.service;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.auth.dto.CurrentIdentityResponse;
import com.jamsync.auth.dto.GuestTokenRequest;
import com.jamsync.auth.dto.LoginRequest;
import com.jamsync.auth.dto.RegisterRequest;
import com.jamsync.auth.security.JamSyncUserPrincipal;

public interface AuthService {

    AuthResponse register(RegisterRequest request);

    AuthResponse login(LoginRequest request);

    AuthResponse createGuestSession(GuestTokenRequest request);

    void logout(JamSyncUserPrincipal principal);

    CurrentIdentityResponse getCurrentIdentity(JamSyncUserPrincipal principal);
}
