package com.jamsync.auth.controller;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.auth.dto.CurrentIdentityResponse;
import com.jamsync.auth.dto.GuestTokenRequest;
import com.jamsync.auth.dto.LoginRequest;
import com.jamsync.auth.dto.RegisterRequest;
import com.jamsync.auth.security.SecurityUtils;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.service.AuthService;
import com.jamsync.common.response.ApiResponse;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<AuthResponse> register(@Valid @RequestBody RegisterRequest request) {
        return ApiResponse.ok(authService.register(request), "Account registered successfully");
    }

    @PostMapping("/login")
    public ApiResponse<AuthResponse> login(@Valid @RequestBody LoginRequest request) {
        return ApiResponse.ok(authService.login(request), "Logged in successfully");
    }

    @PostMapping("/guest")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<AuthResponse> guest(@Valid @RequestBody GuestTokenRequest request) {
        return ApiResponse.ok(authService.createGuestSession(request), "Guest session created");
    }

    @PostMapping("/logout")
    public ApiResponse<Void> logout() {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        authService.logout(principal);
        return ApiResponse.empty("Logged out successfully");
    }

    @GetMapping("/me")
    public ApiResponse<CurrentIdentityResponse> me() {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(authService.getCurrentIdentity(principal));
    }
}
