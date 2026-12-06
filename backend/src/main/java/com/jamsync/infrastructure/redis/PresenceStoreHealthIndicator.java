package com.jamsync.infrastructure.redis;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.util.Optional;

@Component("presenceStore")
public class PresenceStoreHealthIndicator implements HealthIndicator {

    private final boolean redisEnabled;
    private final Optional<StringRedisTemplate> redisTemplate;

    public PresenceStoreHealthIndicator(
            @Value("${jamsync.redis.enabled:false}") boolean redisEnabled,
            Optional<StringRedisTemplate> redisTemplate
    ) {
        this.redisEnabled = redisEnabled;
        this.redisTemplate = redisTemplate;
    }

    @Override
    public Health health() {
        if (!redisEnabled) {
            return Health.up()
                    .withDetail("mode", "in-memory-fallback")
                    .withDetail("redisEnabled", false)
                    .build();
        }

        if (redisTemplate.isEmpty() || redisTemplate.get().getConnectionFactory() == null) {
            return Health.down()
                    .withDetail("mode", "redis")
                    .withDetail("error", "RedisConnectionFactory unavailable")
                    .build();
        }

        try (RedisConnection connection = redisTemplate.get().getConnectionFactory().getConnection()) {
            String pong = connection.ping();
            return Health.up()
                    .withDetail("mode", "redis")
                    .withDetail("ping", pong != null ? pong : "OK")
                    .build();
        } catch (Exception ex) {
            return Health.down()
                    .withDetail("mode", "redis")
                    .withDetail("error", ex.getClass().getSimpleName())
                    .build();
        }
    }
}
