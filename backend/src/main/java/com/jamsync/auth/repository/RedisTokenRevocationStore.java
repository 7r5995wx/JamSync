package com.jamsync.auth.repository;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

    public RedisTokenRevocationStore(StringRedisTemplate redisTemplate) {
        this.redisTemplate = redisTemplate;
    }

    @Override
    public void revokeToken(String jti, Duration ttl) {
        if (jti == null || ttl.isNegative() || ttl.isZero()) {
            return;
        }
        try {
            redisTemplate.opsForValue().set(KEY_PREFIX + jti, "1", ttl);
        } catch (DataAccessException ex) {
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
            return Boolean.TRUE.equals(redisTemplate.hasKey(KEY_PREFIX + jti));
        } catch (DataAccessException ex) {
            log.error("Redis unavailable while verifying JWT revocation jti={}", jti, ex);
            throw ex;
        }
    }
}
