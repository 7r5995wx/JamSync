package com.jamsync.room.dto;

import com.jamsync.room.entity.RoomVisibility;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record CreateRoomRequest(
        @NotBlank(message = "Room name is required")
        @Size(min = 2, max = 120, message = "Room name must be between 2 and 120 characters")
        String name,

        @NotNull(message = "Visibility is required")
        RoomVisibility visibility,

        @Min(value = 2, message = "Room must allow at least 2 participants")
        @Max(value = 500, message = "Room cannot exceed 500 participants")
        Integer maxParticipants
) {
    public int resolvedMaxParticipants() {
        return maxParticipants != null ? maxParticipants : 25;
    }
}
