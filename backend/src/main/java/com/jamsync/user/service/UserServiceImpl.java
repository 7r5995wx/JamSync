package com.jamsync.user.service;

import com.jamsync.common.exception.ConflictException;
import com.jamsync.common.exception.ResourceNotFoundException;
import com.jamsync.user.dto.UpdateProfileRequest;
import com.jamsync.user.dto.UserProfileResponse;
import com.jamsync.user.entity.User;
import com.jamsync.user.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

@Service
@RequiredArgsConstructor
public class UserServiceImpl implements UserService {

    private final UserRepository userRepository;

    @Override
    @Transactional(readOnly = true)
    public User getUserEntityById(UUID userId) {
        return userRepository.findById(userId)
                .orElseThrow(() -> new ResourceNotFoundException("User not found"));
    }

    @Override
    @Transactional(readOnly = true)
    public UserProfileResponse getProfile(UUID userId) {
        return UserProfileResponse.from(getUserEntityById(userId));
    }

    @Override
    @Transactional
    public UserProfileResponse updateProfile(UUID userId, UpdateProfileRequest request) {
        User user = getUserEntityById(userId);
        if (request.username() != null && !request.username().isBlank()) {
            String trimmed = request.username().trim();
            if (!trimmed.equalsIgnoreCase(user.getUsername()) && userRepository.existsByUsernameIgnoreCase(trimmed)) {
                throw new ConflictException("USERNAME_TAKEN", "Username is already taken");
            }
            user.setUsername(trimmed);
        }
        if (request.avatarUrl() != null) {
            user.setAvatarUrl(request.avatarUrl().isBlank() ? null : request.avatarUrl().trim());
        }
        return UserProfileResponse.from(userRepository.save(user));
    }
}
