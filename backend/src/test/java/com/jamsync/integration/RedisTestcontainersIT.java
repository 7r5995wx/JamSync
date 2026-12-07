package com.jamsync.integration;

import com.jamsync.auth.repository.RedisTokenRevocationStore;
import com.jamsync.infrastructure.redis.RedisRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
@Testcontainers(disabledWithoutDocker = true)
class RedisTestcontainersIT {

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine")
            .withExposedPorts(6379);

    @DynamicPropertySource
    static void configureRedis(DynamicPropertyRegistry registry) {
        registry.add("jamsync.redis.enabled", () -> "true");
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.data.redis.timeout", () -> "2s");
    }

    @Autowired
    private RedisRoomPresenceStore presenceStore;

    @Autowired
    private RedisTokenRevocationStore revocationStore;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @Test
    void presenceBroadcastAndJwtRevocationTtlShouldWorkAgainstRealRedis() throws Exception {
        UUID roomId = UUID.randomUUID();
        UUID hostParticipantId = UUID.randomUUID();
        UUID guestParticipantId = UUID.randomUUID();

        // 1. Presence lifecycle
        presenceStore.markParticipantOnline(roomId, hostParticipantId, "HostDJ");
        presenceStore.markParticipantOnline(roomId, guestParticipantId, "GuestMaya");
        assertEquals(2L, presenceStore.countOnlineParticipants(roomId));

        presenceStore.markParticipantOffline(roomId, guestParticipantId);
        assertEquals(1L, presenceStore.countOnlineParticipants(roomId));

        // 2. Broadcast state persistence + TTL + cleanup
        RoomPresenceStore.BroadcastState state = new RoomPresenceStore.BroadcastState(
                true, hostParticipantId, "HostDJ", "BROWSER_TAB_AUDIO", "YouTube Tab", Instant.now().toEpochMilli());
        presenceStore.setBroadcastState(roomId, state);

        Optional<RoomPresenceStore.BroadcastState> fetched = presenceStore.getBroadcastState(roomId);
        assertTrue(fetched.isPresent());
        assertTrue(fetched.get().broadcasting());
        assertEquals(hostParticipantId, fetched.get().broadcasterParticipantId());
        assertEquals("YouTube Tab", fetched.get().sourceLabel());

        // Pipelined batch fetch returns active room and omits empty room
        UUID roomId2 = UUID.randomUUID();
        UUID missingRoomId = UUID.randomUUID();
        presenceStore.setBroadcastState(roomId2, new RoomPresenceStore.BroadcastState(
                true, hostParticipantId, "HostDJ", "BROWSER_TAB_AUDIO", "Spotify Tab", Instant.now().toEpochMilli()));
        Map<UUID, RoomPresenceStore.BroadcastState> batched = presenceStore.getBroadcastStates(
                List.of(roomId, roomId2, missingRoomId));
        assertEquals(2, batched.size());
        assertEquals("YouTube Tab", batched.get(roomId).sourceLabel());
        assertEquals("Spotify Tab", batched.get(roomId2).sourceLabel());
        assertFalse(batched.containsKey(missingRoomId));
        presenceStore.clearBroadcastState(roomId2);

        Long ttlSeconds = redisTemplate.getExpire("jamsync:room:broadcast:" + roomId);
        assertNotNull(ttlSeconds);
        assertTrue(ttlSeconds > 0);

        presenceStore.clearBroadcastState(roomId);
        presenceStore.clearRoomPresence(roomId);
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        assertEquals(0L, presenceStore.countOnlineParticipants(roomId));

        // 3. JWT revocation and real TTL expiry
        String jti = "jti-" + UUID.randomUUID();
        revocationStore.revokeToken(jti, Duration.ofSeconds(1));
        assertTrue(revocationStore.isRevoked(jti));

        Thread.sleep(1250L);
        assertFalse(revocationStore.isRevoked(jti));
    }

    @Test
    void shouldPropagateErrorsWhenRedisStopsAndRecoverWhenRestarted() {
        String jti = "jti-outage-" + UUID.randomUUID();
        revocationStore.revokeToken(jti, Duration.ofMinutes(5));
        assertTrue(revocationStore.isRevoked(jti));

        REDIS.getDockerClient().pauseContainerCmd(REDIS.getContainerId()).exec();
        try {
            assertThrows(DataAccessException.class, () -> revocationStore.isRevoked(jti));
        } finally {
            REDIS.getDockerClient().unpauseContainerCmd(REDIS.getContainerId()).exec();
        }

        // After unpausing Redis, Lettuce connection recovers transparently
        assertTrue(revocationStore.isRevoked(jti));
    }
}
