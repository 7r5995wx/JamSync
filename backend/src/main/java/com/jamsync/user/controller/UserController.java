package com.jamsync.user.controller;

import com.jamsync.auth.security.SecurityUtils;
import com.jamsync.common.response.ApiResponse;
import com.jamsync.user.dto.UpdateProfileRequest;
import com.jamsync.user.dto.UserProfileResponse;
import com.jamsync.user.service.UserService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/users")
@RequiredArgsConstructor
public class UserController {

    private final UserService userService;

    @GetMapping("/me")
    public ApiResponse<UserProfileResponse> getMe() {
        UUID userId = SecurityUtils.requireAuthenticatedUserId();
        return ApiResponse.ok(userService.getProfile(userId));
    }

    @PatchMapping("/me")
    public ApiResponse<UserProfileResponse> updateMe(@Valid @RequestBody UpdateProfileRequest request) {
        UUID userId = SecurityUtils.requireAuthenticatedUserId();
        return ApiResponse.ok(userService.updateProfile(userId, request), "Profile updated");
    }
}
