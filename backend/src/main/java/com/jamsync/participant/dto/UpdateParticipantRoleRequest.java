package com.jamsync.participant.dto;

import com.jamsync.participant.entity.ParticipantRole;
import jakarta.validation.constraints.NotNull;

public record UpdateParticipantRoleRequest(
        @NotNull(message = "Role is required")
        ParticipantRole role
) {
}
