package com.jamsync.auth.repository;

import com.jamsync.observability.JamSyncMetrics;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Repository;

import java.time.Duration;

@Repository
@ConditionalOnProperty(name = "jamsync.redis.enabled", havingValue = "true")
public class RedisTokenRevocationStore implements TokenRevocationStore {

    private static final Logger log = LoggerFactory.getLogger(RedisTokenRevocationStore.class);
    private static final String KEY_PREFIX = "jamsync:revoked-jwt:";

    private final StringRedisTemplate redisTemplate;
    private final JamSyncMetrics metrics;

    public RedisTokenRevocationStore(StringRedisTemplate redisTemplate) {
        this(redisTemplate, (JamSyncMetrics) null);
    }

    @Autowired
    public RedisTokenRevocationStore(
            StringRedisTemplate redisTemplate,
            ObjectProvider<JamSyncMetrics> metricsProvider
    ) {
        this(redisTemplate, metricsProvider != null ? metricsProvider.getIfAvailable() : null);
    }

    public RedisTokenRevocationStore(StringRedisTemplate redisTemplate, JamSyncMetrics metrics) {
        this.redisTemplate = redisTemplate;
        this.metrics = metrics;
    }

    @Override
    public void revokeToken(String jti, Duration ttl) {
        if (jti == null || ttl.isNegative() || ttl.isZero()) {
            return;
        }
        try {
            redisTemplate.opsForValue().set(KEY_PREFIX + jti, "1", ttl);
            if (metrics != null) {
                metrics.recordRedisOperation("token_revoke", true);
            }
        } catch (DataAccessException ex) {
            if (metrics != null) {
                metrics.recordRedisOperation("token_revoke", false);
            }
            log.error("Redis unavailable while revoking JWT token jti={}", jti, ex);
            throw ex;
        }
    }

    @Override
    public boolean isRevoked(String jti) {
        if (jti == null) {
            return false;
        }
        try {
            boolean revoked = Boolean.TRUE.equals(redisTemplate.hasKey(KEY_PREFIX + jti));
            if (metrics != null) {
                metrics.recordRedisOperation("token_check", true);
            }
            return revoked;
        } catch (DataAccessException ex) {
            if (metrics != null) {
                metrics.recordRedisOperation("token_check", false);
            }
            log.error("Redis unavailable while verifying JWT revocation jti={}", jti, ex);
            throw ex;
        }
    }
}
