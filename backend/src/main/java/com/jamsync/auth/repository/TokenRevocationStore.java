package com.jamsync.auth.repository;

import java.time.Duration;

public interface TokenRevocationStore {

    void revokeToken(String jti, Duration ttl);

    boolean isRevoked(String jti);
}
