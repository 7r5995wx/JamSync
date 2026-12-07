package com.jamsync.infrastructure.redis;

import com.jamsync.observability.JamSyncMetrics;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Component
@ConditionalOnProperty(name = "jamsync.redis.enabled", havingValue = "true")
public class RedisRoomPresenceStore implements RoomPresenceStore {

    private static final Logger log = LoggerFactory.getLogger(RedisRoomPresenceStore.class);
    private static final String PRESENCE_PREFIX = "jamsync:room:presence:";
    private static final String BROADCAST_PREFIX = "jamsync:room:broadcast:";
    private static final Duration STATE_TTL = Duration.ofHours(12);

    private final StringRedisTemplate redisTemplate;
    private final JamSyncMetrics metrics;

    public RedisRoomPresenceStore(StringRedisTemplate redisTemplate) {
        this(redisTemplate, (JamSyncMetrics) null);
    }

    @Autowired
    public RedisRoomPresenceStore(
            StringRedisTemplate redisTemplate,
            ObjectProvider<JamSyncMetrics> metricsProvider
    ) {
        this(redisTemplate, metricsProvider != null ? metricsProvider.getIfAvailable() : null);
    }

    public RedisRoomPresenceStore(StringRedisTemplate redisTemplate, JamSyncMetrics metrics) {
        this.redisTemplate = redisTemplate;
        this.metrics = metrics;
    }

    @Override
    public void markParticipantOnline(UUID roomId, UUID participantId, String displayName) {
        try {
            String key = PRESENCE_PREFIX + roomId;
            redisTemplate.opsForHash().put(key, participantId.toString(), displayName);
            redisTemplate.expire(key, STATE_TTL);
            recordRedis("presence_write", true);
        } catch (DataAccessException ex) {
            recordRedis("presence_write", false);
            log.error("Redis failure marking participant online roomId={} participantId={}", roomId, participantId, ex);
            throw ex;
        }
    }

    @Override
    public void markParticipantOffline(UUID roomId, UUID participantId) {
        try {
            redisTemplate.opsForHash().delete(PRESENCE_PREFIX + roomId, participantId.toString());
            recordRedis("presence_write", true);
        } catch (DataAccessException ex) {
            recordRedis("presence_write", false);
            log.error("Redis failure marking participant offline roomId={} participantId={}", roomId, participantId, ex);
            throw ex;
        }
    }

    @Override
    public long countOnlineParticipants(UUID roomId) {
        try {
            Long size = redisTemplate.opsForHash().size(PRESENCE_PREFIX + roomId);
            recordRedis("presence_read", true);
            return size != null ? size : 0L;
        } catch (DataAccessException ex) {
            recordRedis("presence_read", false);
            log.error("Redis failure counting online participants roomId={}", roomId, ex);
            throw ex;
        }
    }

    @Override
    public void clearRoomPresence(UUID roomId) {
        try {
            redisTemplate.delete(PRESENCE_PREFIX + roomId);
            recordRedis("presence_clear", true);
        } catch (DataAccessException ex) {
            recordRedis("presence_clear", false);
            log.error("Redis failure clearing room presence roomId={}", roomId, ex);
            throw ex;
        }
    }

    @Override
    public void setBroadcastState(UUID roomId, BroadcastState state) {
        try {
            String key = BROADCAST_PREFIX + roomId;
            redisTemplate.opsForHash().putAll(key, state.toMap());
            redisTemplate.expire(key, STATE_TTL);
            recordRedis("broadcast_write", true);
        } catch (DataAccessException ex) {
            recordRedis("broadcast_write", false);
            log.error("Redis failure writing broadcast state roomId={}", roomId, ex);
            throw ex;
        }
    }

    @Override
    public Optional<BroadcastState> getBroadcastState(UUID roomId) {
        Map<Object, Object> entries;
        try {
            entries = redisTemplate.opsForHash().entries(BROADCAST_PREFIX + roomId);
            recordRedis("broadcast_read", true);
        } catch (DataAccessException ex) {
            recordRedis("broadcast_read", false);
            log.error("Redis failure reading broadcast state roomId={}", roomId, ex);
            throw ex;
        }

        return decodeBroadcastEntries(roomId, entries);
    }

    @Override
    public Map<UUID, BroadcastState> getBroadcastStates(Collection<UUID> roomIds) {
        if (roomIds == null || roomIds.isEmpty()) {
            return Map.of();
        }
        List<UUID> orderedIds = new ArrayList<>(roomIds);
        List<Object> rawResults;
        try {
            rawResults = redisTemplate.executePipelined((RedisCallback<Object>) connection -> {
                for (UUID roomId : orderedIds) {
                    connection.hashCommands().hGetAll((BROADCAST_PREFIX + roomId).getBytes(StandardCharsets.UTF_8));
                }
                return null;
            });
            recordRedis("broadcast_batch_read", true);
        } catch (DataAccessException ex) {
            recordRedis("broadcast_batch_read", false);
            log.error("Redis failure reading batched broadcast states count={}", orderedIds.size(), ex);
            throw ex;
        }

        Map<UUID, BroadcastState> resolved = new LinkedHashMap<>();
        for (int i = 0; i < orderedIds.size() && i < rawResults.size(); i++) {
            UUID roomId = orderedIds.get(i);
            Object item = rawResults.get(i);
            if (item instanceof Map<?, ?> map) {
                decodeBroadcastEntries(roomId, map).ifPresent(state -> resolved.put(roomId, state));
            }
        }
        return resolved;
    }

    private Optional<BroadcastState> decodeBroadcastEntries(UUID roomId, Map<?, ?> entries) {
        if (entries == null || entries.isEmpty()) {
            return Optional.empty();
        }
        String participantStr = asString(entries.get("broadcasterParticipantId"));
        UUID participantId = parseUuidSafely(roomId, participantStr);
        long updatedAtEpochMs = parseLongSafely(roomId, asString(entries.get("updatedAtEpochMs")));

        return Optional.of(new BroadcastState(
                Boolean.parseBoolean(asString(entries.get("broadcasting"))),
                participantId,
                asString(entries.get("broadcasterName")),
                asString(entries.get("sourceType")),
                asString(entries.get("sourceLabel")),
                updatedAtEpochMs
        ));
    }

    @Override
    public void clearBroadcastState(UUID roomId) {
        try {
            redisTemplate.delete(BROADCAST_PREFIX + roomId);
            recordRedis("broadcast_clear", true);
        } catch (DataAccessException ex) {
            recordRedis("broadcast_clear", false);
            log.error("Redis failure clearing broadcast state roomId={}", roomId, ex);
            throw ex;
        }
    }

    private void recordRedis(String operation, boolean success) {
        if (metrics != null) {
            metrics.recordRedisOperation(operation, success);
        }
    }

    private String asString(Object value) {
        return value != null ? value.toString() : "";
    }

    private UUID parseUuidSafely(UUID roomId, String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException ex) {
            log.warn("Ignoring malformed broadcasterParticipantId in Redis hash roomId={}", roomId);
            return null;
        }
    }

    private long parseLongSafely(UUID roomId, String raw) {
        if (raw == null || raw.isBlank()) {
            return 0L;
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            log.warn("Ignoring malformed updatedAtEpochMs in Redis hash roomId={}", roomId);
            return 0L;
        }
    }
}
