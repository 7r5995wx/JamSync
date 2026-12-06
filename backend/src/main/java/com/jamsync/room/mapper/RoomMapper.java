package com.jamsync.room.mapper;

import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.participant.dto.ParticipantResponse;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.dto.RoomInvitationResponse;
import com.jamsync.room.dto.RoomResponse;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomInvitation;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Optional;

@Component
public class RoomMapper {

    public RoomResponse toRoomResponse(
            ListeningRoom room,
            String hostUsername,
            long activeParticipantCount,
            Optional<RoomPresenceStore.BroadcastState> broadcastState
    ) {
        boolean broadcasting = broadcastState.map(RoomPresenceStore.BroadcastState::broadcasting).orElse(false);
        String sourceType = broadcastState.filter(RoomPresenceStore.BroadcastState::broadcasting)
                .map(RoomPresenceStore.BroadcastState::sourceType).orElse(null);
        String sourceLabel = broadcastState.filter(RoomPresenceStore.BroadcastState::broadcasting)
                .map(RoomPresenceStore.BroadcastState::sourceLabel).orElse(null);

        return new RoomResponse(
                room.getId(),
                room.getRoomCode(),
                room.getName(),
                room.getHostId(),
                hostUsername,
                room.getVisibility(),
                room.getStatus(),
                room.isLocked(),
                room.getMaxParticipants(),
                activeParticipantCount,
                broadcasting,
                sourceType,
                sourceLabel,
                room.getCreatedAt(),
                room.getStartedAt(),
                room.getEndedAt()
        );
    }

    public ParticipantResponse toParticipantResponse(RoomParticipant participant) {
        return new ParticipantResponse(
                participant.getId(),
                participant.getRoomId(),
                participant.getUserId(),
                participant.getDisplayName(),
                participant.getRole(),
                participant.isGuest(),
                participant.getJoinedAt(),
                participant.getConnectionStatus()
        );
    }

    public RoomDetailResponse toRoomDetailResponse(
            ListeningRoom room,
            String hostUsername,
            List<RoomParticipant> participants,
            Optional<RoomPresenceStore.BroadcastState> broadcastState
    ) {
        List<ParticipantResponse> participantResponses = participants.stream()
                .map(this::toParticipantResponse)
                .toList();
        return new RoomDetailResponse(
                toRoomResponse(room, hostUsername, participantResponses.size(), broadcastState),
                participantResponses
        );
    }

    public RoomInvitationResponse toInvitationResponse(RoomInvitation invitation, String roomCode, String frontendBaseUrl) {
        String normalizedBase = frontendBaseUrl.endsWith("/")
                ? frontendBaseUrl.substring(0, frontendBaseUrl.length() - 1)
                : frontendBaseUrl;
        String inviteUrl = normalizedBase + "/join/" + invitation.getInvitationToken();
        return new RoomInvitationResponse(
                invitation.getId(),
                invitation.getRoomId(),
                roomCode,
                invitation.getInvitationToken(),
                inviteUrl,
                invitation.getExpiresAt(),
                invitation.getCreatedAt()
        );
    }
}
