package com.jamsync.room.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.user.entity.UserRole;

import java.util.Optional;
import java.util.UUID;

/**
 * Shared room membership and visibility authorization checks reused across REST services
 * and WebSocket channel security.
 */
public final class RoomAccessPolicy {

    private RoomAccessPolicy() {
    }

    public static Optional<RoomParticipant> findActiveParticipant(
            RoomParticipantRepository participantRepository,
            UUID roomId,
            JamSyncUserPrincipal principal
    ) {
        if (principal == null) {
            return Optional.empty();
        }
        if (!principal.guest() && principal.userId() != null) {
            return participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, principal.userId());
        }
        if (principal.guestSessionId() != null) {
            return participantRepository.findByRoomIdAndGuestSessionIdAndLeftAtIsNull(roomId, principal.guestSessionId());
        }
        return Optional.empty();
    }

    public static boolean isAdmin(JamSyncUserPrincipal principal) {
        return principal != null && principal.role() == UserRole.ADMIN;
    }

    public static boolean isRoomHost(ListeningRoom room, JamSyncUserPrincipal principal) {
        return principal != null
                && !principal.guest()
                && principal.userId() != null
                && room.getHostId().equals(principal.userId());
    }

    public static boolean hasRoomAccess(
            RoomParticipantRepository participantRepository,
            ListeningRoom room,
            JamSyncUserPrincipal principal
    ) {
        if (principal == null) {
            return false;
        }
        if (isAdmin(principal) || isRoomHost(room, principal)) {
            return true;
        }
        return findActiveParticipant(participantRepository, room.getId(), principal).isPresent();
    }
}
