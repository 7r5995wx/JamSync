package com.jamsync.infrastructure;

import com.jamsync.auth.repository.RedisTokenRevocationStore;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.infrastructure.redis.RedisRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.user.entity.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.redis.core.HashOperations;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

class RedisStoresResilienceTest {

    private StringRedisTemplate redisTemplate;
    private HashOperations<String, Object, Object> hashOps;
    private ValueOperations<String, String> valueOps;
    private RedisRoomPresenceStore presenceStore;
    private RedisTokenRevocationStore revocationStore;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        hashOps = mock(HashOperations.class);
        valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForHash()).thenReturn(hashOps);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        presenceStore = new RedisRoomPresenceStore(redisTemplate);
        revocationStore = new RedisTokenRevocationStore(redisTemplate);
    }

    @Test
    void broadcastHashDeserializationShouldHandleMalformedFieldsSafely() {
        UUID roomId = UUID.randomUUID();
        when(hashOps.entries("jamsync:room:broadcast:" + roomId)).thenReturn(Map.of(
                "broadcasting", "true",
                "broadcasterParticipantId", "not-a-uuid",
                "broadcasterName", "DJ Host",
                "sourceType", "BROWSER_TAB_AUDIO",
                "sourceLabel", "YouTube Tab",
                "updatedAtEpochMs", "invalid-number"
        ));

        Optional<RoomPresenceStore.BroadcastState> result = presenceStore.getBroadcastState(roomId);
        assertTrue(result.isPresent());
        assertTrue(result.get().broadcasting());
        assertNull(result.get().broadcasterParticipantId());
        assertEquals(0L, result.get().updatedAtEpochMs());
    }

    @Test
    void jwtValidationShouldFailClosedWhenRedisRevocationLookupFails() {
        JwtTokenProvider provider = new JwtTokenProvider(
                "jamsync-redis-resilience-secret-at-least-32-chars",
                3600000L,
                1800000L,
                new ObjectMapper(),
                revocationStore
        );
        JwtTokenProvider.GeneratedToken token = provider.generateUserToken(UUID.randomUUID(), "dj_host", UserRole.HOST);

        when(redisTemplate.hasKey(anyString())).thenThrow(new QueryTimeoutException("Redis timed out"));

        // Revocation store must surface the outage and JwtTokenProvider must reject rather than trust an unchecked token
        assertThrows(QueryTimeoutException.class, () -> revocationStore.isRevoked(token.jti()));
        assertTrue(provider.parseAndValidate(token.token()).isEmpty());
    }

    @Test
    void redisPresenceAndRevocationWritesShouldNotSilentlySwallowOutages() {
        UUID roomId = UUID.randomUUID();
        doThrow(new QueryTimeoutException("Redis down"))
                .when(valueOps).set(anyString(), anyString(), any(Duration.class));
        doThrow(new QueryTimeoutException("Redis down"))
                .when(hashOps).putAll(anyString(), anyMap());

        assertThrows(QueryTimeoutException.class,
                () -> revocationStore.revokeToken("jti-1", Duration.ofMinutes(5)));
        assertThrows(QueryTimeoutException.class,
                () -> presenceStore.setBroadcastState(roomId, new RoomPresenceStore.BroadcastState(
                        true, UUID.randomUUID(), "Host", "BROWSER_TAB_AUDIO", "YouTube", 1000L)));
    }
}
