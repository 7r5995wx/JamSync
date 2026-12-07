package com.jamsync.infrastructure.redis;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

public interface RoomPresenceStore {

    void markParticipantOnline(UUID roomId, UUID participantId, String displayName);

    void markParticipantOffline(UUID roomId, UUID participantId);

    long countOnlineParticipants(UUID roomId);

    void clearRoomPresence(UUID roomId);

    void setBroadcastState(UUID roomId, BroadcastState state);

    Optional<BroadcastState> getBroadcastState(UUID roomId);

    default Map<UUID, BroadcastState> getBroadcastStates(Collection<UUID> roomIds) {
        if (roomIds == null || roomIds.isEmpty()) {
            return Map.of();
        }
        Map<UUID, BroadcastState> results = new LinkedHashMap<>();
        for (UUID roomId : roomIds) {
            getBroadcastState(roomId).ifPresent(state -> results.put(roomId, state));
        }
        return results;
    }

    void clearBroadcastState(UUID roomId);

    record BroadcastState(
            boolean broadcasting,
            UUID broadcasterParticipantId,
            String broadcasterName,
            String sourceType,
            String sourceLabel,
            long updatedAtEpochMs
    ) {
        public Map<String, String> toMap() {
            return Map.of(
                    "broadcasting", String.valueOf(broadcasting),
                    "broadcasterParticipantId", broadcasterParticipantId != null ? broadcasterParticipantId.toString() : "",
                    "broadcasterName", broadcasterName != null ? broadcasterName : "",
                    "sourceType", sourceType != null ? sourceType : "",
                    "sourceLabel", sourceLabel != null ? sourceLabel : "",
                    "updatedAtEpochMs", String.valueOf(updatedAtEpochMs)
            );
        }
    }
}
