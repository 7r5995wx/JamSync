package com.jamsync.infrastructure.redis;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Component
@ConditionalOnProperty(name = "jamsync.redis.enabled", havingValue = "true")
public class RedisRoomPresenceStore implements RoomPresenceStore {

    private static final String PRESENCE_PREFIX = "jamsync:room:presence:";
    private static final String BROADCAST_PREFIX = "jamsync:room:broadcast:";
    private static final Duration STATE_TTL = Duration.ofHours(12);

    private final StringRedisTemplate redisTemplate;

    public RedisRoomPresenceStore(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    @Override
    public void markParticipantOnline(UUID roomId, UUID participantId, String displayName) {
        String key = PRESENCE_PREFIX + roomId;
        redisTemplate.opsForHash().put(key, participantId.toString(), displayName);
        redisTemplate.expire(key, STATE_TTL);
    }

    @Override
    public void markParticipantOffline(UUID roomId, UUID participantId) {
        redisTemplate.opsForHash().delete(PRESENCE_PREFIX + roomId, participantId.toString());
    }

    @Override
    public long countOnlineParticipants(UUID roomId) {
        Long size = redisTemplate.opsForHash().size(PRESENCE_PREFIX + roomId);
        return size != null ? size : 0L;
    }

    @Override
    public void clearRoomPresence(UUID roomId) {
        redisTemplate.delete(PRESENCE_PREFIX + roomId);
    }

    @Override
    public void setBroadcastState(UUID roomId, BroadcastState state) {
        String key = BROADCAST_PREFIX + roomId;
        redisTemplate.opsForHash().putAll(key, state.toMap());
        redisTemplate.expire(key, STATE_TTL);
    }

    @Override
    public Optional<BroadcastState> getBroadcastState(UUID roomId) {
        Map<Object, Object> entries = redisTemplate.opsForHash().entries(BROADCAST_PREFIX + roomId);
        if (entries.isEmpty()) {
            return Optional.empty();
        }
        String participantStr = (String) entries.get("broadcasterParticipantId");
        UUID participantId = (participantStr != null && !participantStr.isBlank())
                ? UUID.fromString(participantStr) : null;
        return Optional.of(new BroadcastState(
                Boolean.parseBoolean((String) entries.getOrDefault("broadcasting", "false")),
                participantId,
                (String) entries.getOrDefault("broadcasterName", ""),
                (String) entries.getOrDefault("sourceType", ""),
                (String) entries.getOrDefault("sourceLabel", ""),
                Long.parseLong((String) entries.getOrDefault("updatedAtEpochMs", "0"))
        ));
    }

    @Override
    public void clearBroadcastState(UUID roomId) {
        redisTemplate.delete(BROADCAST_PREFIX + roomId);
    }
}
