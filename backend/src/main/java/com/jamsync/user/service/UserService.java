package com.jamsync.user.service;

import com.jamsync.user.dto.UpdateProfileRequest;
import com.jamsync.user.dto.UserProfileResponse;
import com.jamsync.user.entity.User;

import java.util.UUID;

public interface UserService {

    User getUserEntityById(UUID userId);

    UserProfileResponse getProfile(UUID userId);

    UserProfileResponse updateProfile(UUID userId, UpdateProfileRequest request);
}
