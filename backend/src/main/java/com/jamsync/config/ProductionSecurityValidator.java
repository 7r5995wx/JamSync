package com.jamsync.config;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Set;

/**
 * Prevents the backend from booting in the {@code prod} profile with well-known
 * local development secrets or loopback streaming URLs.
 */
@Component
@Profile("prod")
public class ProductionSecurityValidator implements InitializingBean {

    private static final Set<String> DISALLOWED_JWT_SECRETS = Set.of(
            "jamsync-super-secret-jwt-signing-key-change-in-production-2026"
    );
    private static final Set<String> DISALLOWED_LIVEKIT_KEYS = Set.of("devkey", "testkey");
    private static final Set<String> DISALLOWED_LIVEKIT_SECRETS = Set.of(
            "jamsync-livekit-secret-key-min-32-chars",
            "test-livekit-secret-key-must-be-at-least-32-bytes"
    );

    private final String jwtSecret;
    private final LiveKitConfig.LiveKitProperties liveKitProperties;

    public ProductionSecurityValidator(
            @Value("${jamsync.jwt.secret}") String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties
    ) {
        this.jwtSecret = jwtSecret;
        this.liveKitProperties = liveKitProperties;
    }

    @Override
    public void afterPropertiesSet() {
        validateConfiguration();
    }

    public void validateConfiguration() {
        if (jwtSecret == null || jwtSecret.isBlank()
                || jwtSecret.getBytes(StandardCharsets.UTF_8).length < 32
                || DISALLOWED_JWT_SECRETS.contains(jwtSecret.trim())) {
            throw new IllegalStateException(
                    "Invalid production JWT_SECRET: must be configured, >= 32 bytes, and not a development default");
        }

        String apiKey = liveKitProperties.apiKey();
        if (apiKey == null || apiKey.isBlank() || DISALLOWED_LIVEKIT_KEYS.contains(apiKey.trim())) {
            throw new IllegalStateException(
                    "Invalid production LIVEKIT_API_KEY: must be configured and not a development default");
        }

        String apiSecret = liveKitProperties.apiSecret();
        if (apiSecret == null || apiSecret.isBlank()
                || apiSecret.getBytes(StandardCharsets.UTF_8).length < 32
                || DISALLOWED_LIVEKIT_SECRETS.contains(apiSecret.trim())) {
            throw new IllegalStateException(
                    "Invalid production LIVEKIT_API_SECRET: must be configured, >= 32 bytes, and not a development default");
        }

        String publicUrl = liveKitProperties.publicUrl();
        if (publicUrl == null || publicUrl.isBlank() || !publicUrl.trim().startsWith("wss://")) {
            throw new IllegalStateException(
                    "Invalid production LIVEKIT_PUBLIC_URL: must use secure wss:// (e.g. wss://<project>.livekit.cloud)");
        }
        String normalizedPublic = publicUrl.trim().toLowerCase();
        if (normalizedPublic.contains("localhost") || normalizedPublic.contains("127.0.0.1")) {
            throw new IllegalStateException(
                    "Invalid production LIVEKIT_PUBLIC_URL: loopback hosts are not allowed in production");
        }

        String internalUrl = liveKitProperties.url();
        if (internalUrl != null && !internalUrl.isBlank()) {
            String normalizedInternal = internalUrl.trim().toLowerCase();
            if (!(normalizedInternal.startsWith("wss://") || normalizedInternal.startsWith("https://"))
                    || normalizedInternal.contains("localhost")
                    || normalizedInternal.contains("127.0.0.1")) {
                throw new IllegalStateException(
                        "Invalid production LIVEKIT_URL: must use wss:// or https:// without loopback hosts");
            }
        }

        if (liveKitProperties.tokenTtlSeconds() <= 0) {
            throw new IllegalStateException(
                    "Invalid production LIVEKIT_TOKEN_TTL_SECONDS: must be greater than 0");
        }
    }
}
