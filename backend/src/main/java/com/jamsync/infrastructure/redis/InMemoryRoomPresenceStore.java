package com.jamsync.infrastructure.redis;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Component
@ConditionalOnProperty(name = "jamsync.redis.enabled", havingValue = "false", matchIfMissing = true)
public class InMemoryRoomPresenceStore implements RoomPresenceStore {

    private final Map<UUID, Map<UUID, String>> presence = new ConcurrentHashMap<>();
    private final Map<UUID, BroadcastState> broadcastStates = new ConcurrentHashMap<>();

    @Override
    public void markParticipantOnline(UUID roomId, UUID participantId, String displayName) {
        presence.computeIfAbsent(roomId, id -> new ConcurrentHashMap<>()).put(participantId, displayName);
    }

    @Override
    public void markParticipantOffline(UUID roomId, UUID participantId) {
        Map<UUID, String> roomMap = presence.get(roomId);
        if (roomMap != null) {
            roomMap.remove(participantId);
        }
    }

    @Override
    public long countOnlineParticipants(UUID roomId) {
        Map<UUID, String> roomMap = presence.get(roomId);
        return roomMap != null ? roomMap.size() : 0L;
    }

    @Override
    public void clearRoomPresence(UUID roomId) {
        presence.remove(roomId);
    }

    @Override
    public void setBroadcastState(UUID roomId, BroadcastState state) {
        broadcastStates.put(roomId, state);
    }

    @Override
    public Optional<BroadcastState> getBroadcastState(UUID roomId) {
        return Optional.ofNullable(broadcastStates.get(roomId));
    }

    @Override
    public void clearBroadcastState(UUID roomId) {
        broadcastStates.remove(roomId);
    }
}
