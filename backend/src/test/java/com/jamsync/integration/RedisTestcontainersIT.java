package com.jamsync.integration;

import com.jamsync.auth.repository.RedisTokenRevocationStore;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.infrastructure.redis.PresenceStoreHealthIndicator;
import com.jamsync.infrastructure.redis.RedisRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.user.entity.UserRole;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.health.contributor.Status;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.connection.RedisPassword;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceClientConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
@Testcontainers(disabledWithoutDocker = true)
class RedisTestcontainersIT {

    private static final String REDIS_AUTH_SECRET = "test-railway-redis-acl-secret-123";

    @Container
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine")
            .withExposedPorts(6379)
            .withCommand("redis-server", "--requirepass", REDIS_AUTH_SECRET, "--appendonly", "yes");

    @DynamicPropertySource
    static void configureRedis(DynamicPropertyRegistry registry) {
        registry.add("jamsync.redis.enabled", () -> "true");
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.data.redis.username", () -> "default");
        registry.add("spring.data.redis.password", () -> REDIS_AUTH_SECRET);
        registry.add("spring.data.redis.timeout", () -> "2s");
        registry.add("spring.data.redis.connect-timeout", () -> "2s");
    }

    @Autowired
    private RedisRoomPresenceStore presenceStore;

    @Autowired
    private RedisTokenRevocationStore revocationStore;

    @Autowired
    private StringRedisTemplate redisTemplate;

    @Autowired
    private PresenceStoreHealthIndicator healthIndicator;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @Test
    void authenticatedRedisPresenceBroadcastTtlAndCleanupShouldWork() {
        assertEquals(Status.UP, healthIndicator.health().getStatus());
        assertEquals("redis", healthIndicator.health().getDetails().get("mode"));

        UUID roomId = UUID.randomUUID();
        UUID hostParticipantId = UUID.randomUUID();
        UUID guestParticipantId = UUID.randomUUID();

        // 1. Presence lifecycle + 12h TTL verification
        presenceStore.markParticipantOnline(roomId, hostParticipantId, "HostDJ");
        presenceStore.markParticipantOnline(roomId, guestParticipantId, "GuestMaya");
        assertEquals(2L, presenceStore.countOnlineParticipants(roomId));

        Long presenceTtl = redisTemplate.getExpire("jamsync:room:presence:" + roomId);
        assertNotNull(presenceTtl);
        assertTrue(presenceTtl > 42_000L && presenceTtl <= 43_200L);

        presenceStore.markParticipantOffline(roomId, guestParticipantId);
        assertEquals(1L, presenceStore.countOnlineParticipants(roomId));

        // 2. Broadcast state persistence + 12h TTL + batched lookup + cleanup
        RoomPresenceStore.BroadcastState state = new RoomPresenceStore.BroadcastState(
                true, hostParticipantId, "HostDJ", "BROWSER_TAB_AUDIO", "YouTube Tab", Instant.now().toEpochMilli());
        presenceStore.setBroadcastState(roomId, state);

        Optional<RoomPresenceStore.BroadcastState> fetched = presenceStore.getBroadcastState(roomId);
        assertTrue(fetched.isPresent());
        assertTrue(fetched.get().broadcasting());
        assertEquals(hostParticipantId, fetched.get().broadcasterParticipantId());
        assertEquals("YouTube Tab", fetched.get().sourceLabel());

        Long broadcastTtl = redisTemplate.getExpire("jamsync:room:broadcast:" + roomId);
        assertNotNull(broadcastTtl);
        assertTrue(broadcastTtl > 42_000L && broadcastTtl <= 43_200L);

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

        presenceStore.clearBroadcastState(roomId);
        presenceStore.clearRoomPresence(roomId);
        assertFalse(Boolean.TRUE.equals(redisTemplate.hasKey("jamsync:room:broadcast:" + roomId)));
        assertFalse(Boolean.TRUE.equals(redisTemplate.hasKey("jamsync:room:presence:" + roomId)));
        assertEquals(0L, presenceStore.countOnlineParticipants(roomId));

        // 3. JWT revocation and real TTL expiry using deterministic polling
        String jti = "jti-" + UUID.randomUUID();
        revocationStore.revokeToken(jti, Duration.ofSeconds(1));
        assertTrue(revocationStore.isRevoked(jti));
        assertTrue(awaitCondition(() -> !revocationStore.isRevoked(jti), Duration.ofSeconds(4)));
    }

    @Test
    void invalidCredentialsAndStartupUnavailableRedisShouldFailSafely() {
        RedisStandaloneConfiguration badCredsConfig = new RedisStandaloneConfiguration(
                REDIS.getHost(), REDIS.getMappedPort(6379));
        badCredsConfig.setUsername("default");
        badCredsConfig.setPassword("wrong-redis-password");
        LettuceConnectionFactory badCredsFactory = new LettuceConnectionFactory(
                badCredsConfig,
                LettuceClientConfiguration.builder().commandTimeout(Duration.ofSeconds(1)).build());
        badCredsFactory.afterPropertiesSet();
        try {
            StringRedisTemplate badTemplate = new StringRedisTemplate(badCredsFactory);
            PresenceStoreHealthIndicator badCredsHealth = new PresenceStoreHealthIndicator(true, Optional.of(badTemplate));
            assertEquals(Status.DOWN, badCredsHealth.health().getStatus());
            assertThrows(DataAccessException.class, () -> new RedisTokenRevocationStore(badTemplate).isRevoked("any"));
        } finally {
            badCredsFactory.destroy();
        }

        // Unreachable port simulating Redis unavailable at startup
        RedisStandaloneConfiguration unavailableConfig = new RedisStandaloneConfiguration("127.0.0.1", 59997);
        LettuceConnectionFactory unavailableFactory = new LettuceConnectionFactory(
                unavailableConfig,
                LettuceClientConfiguration.builder().commandTimeout(Duration.ofMillis(500)).build());
        unavailableFactory.afterPropertiesSet();
        try {
            StringRedisTemplate downTemplate = new StringRedisTemplate(unavailableFactory);
            PresenceStoreHealthIndicator downHealth = new PresenceStoreHealthIndicator(true, Optional.of(downTemplate));
            assertEquals(Status.DOWN, downHealth.health().getStatus());
        } finally {
            unavailableFactory.destroy();
        }
    }

    @Test
    void concurrentOperationsAndOutageFailClosedRecoveryShouldHoldAgainstRealRedis() throws Exception {
        UUID roomId = UUID.randomUUID();
        int workers = 8;
        List<UUID> participantIds = new ArrayList<>();
        for (int i = 0; i < workers; i++) {
            participantIds.add(UUID.randomUUID());
        }

        ExecutorService pool = Executors.newFixedThreadPool(workers);
        CountDownLatch ready = new CountDownLatch(workers);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<?>> futures = new ArrayList<>();

        for (int i = 0; i < workers; i++) {
            UUID pid = participantIds.get(i);
            String label = "ConcurrentUser_" + i;
            futures.add(pool.submit(() -> {
                ready.countDown();
                start.await(5, TimeUnit.SECONDS);
                presenceStore.markParticipantOnline(roomId, pid, label);
                return null;
            }));
        }
        assertTrue(ready.await(5, TimeUnit.SECONDS));
        start.countDown();
        for (Future<?> f : futures) {
            f.get(5, TimeUnit.SECONDS);
        }
        pool.shutdownNow();
        assertEquals(workers, presenceStore.countOnlineParticipants(roomId));
        presenceStore.clearRoomPresence(roomId);

        // Outage fail-closed check for JWT revocation + health indicator + recovery
        JwtTokenProvider.GeneratedToken token = jwtTokenProvider.generateUserToken(
                UUID.randomUUID(), "redis_user", UserRole.HOST);
        assertTrue(jwtTokenProvider.parseAndValidate(token.token()).isPresent());

        String jti = "jti-outage-" + UUID.randomUUID();
        revocationStore.revokeToken(jti, Duration.ofMinutes(5));
        assertTrue(revocationStore.isRevoked(jti));

        REDIS.getDockerClient().pauseContainerCmd(REDIS.getContainerId()).exec();
        try {
            assertThrows(DataAccessException.class, () -> revocationStore.isRevoked(jti));
            assertTrue(jwtTokenProvider.parseAndValidate(token.token()).isEmpty());
            assertEquals(Status.DOWN, healthIndicator.health().getStatus());
        } finally {
            REDIS.getDockerClient().unpauseContainerCmd(REDIS.getContainerId()).exec();
        }

        assertTrue(awaitCondition(() -> healthIndicator.health().getStatus() == Status.UP, Duration.ofSeconds(5)));
        assertTrue(revocationStore.isRevoked(jti));
        assertTrue(jwtTokenProvider.parseAndValidate(token.token()).isPresent());
    }

    private boolean awaitCondition(BooleanSupplier condition, Duration timeout) {
        long deadlineNanos = System.nanoTime() + timeout.toNanos();
        while (System.nanoTime() < deadlineNanos) {
            if (condition.getAsBoolean()) {
                return true;
            }
            try {
                Thread.sleep(50L);
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return condition.getAsBoolean();
    }
}
