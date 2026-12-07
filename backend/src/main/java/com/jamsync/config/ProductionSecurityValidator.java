package com.jamsync.config;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Prevents the backend from booting in the {@code prod} profile with well-known
 * local development secrets, missing database/Redis mappings, or loopback streaming/frontend URLs.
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
    private final LiveKitConfig.IceProperties iceProperties;
    private final String datasourceUrl;
    private final String redisHost;
    private final int redisPort;
    private final String redisPassword;
    private final List<String> allowedOrigins;
    private final String frontendBaseUrl;
    private final boolean validateInfraBindings;

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties
    ) {
        this(jwtSecret, liveKitProperties, null, null, null, 6379, null, null, null, false);
    }

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            String datasourceUrl,
            String redisHost,
            List<String> allowedOrigins,
            String frontendBaseUrl
    ) {
        this(jwtSecret, liveKitProperties, null, datasourceUrl, redisHost, 6379, "prod-redis-pass", allowedOrigins, frontendBaseUrl, true);
    }

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            String datasourceUrl,
            String redisHost,
            int redisPort,
            String redisPassword,
            List<String> allowedOrigins,
            String frontendBaseUrl
    ) {
        this(jwtSecret, liveKitProperties, null, datasourceUrl, redisHost, redisPort, redisPassword, allowedOrigins, frontendBaseUrl, true);
    }

    @Autowired
    public ProductionSecurityValidator(
            @Value("${jamsync.jwt.secret}") String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            @Value("${spring.datasource.url:}") String datasourceUrl,
            @Value("${spring.data.redis.host:}") String redisHost,
            @Value("${spring.data.redis.port:6379}") int redisPort,
            @Value("${spring.data.redis.password:}") String redisPassword,
            @Value("${jamsync.cors.allowed-origins:}") List<String> allowedOrigins,
            @Value("${jamsync.room.frontend-base-url:}") String frontendBaseUrl
    ) {
        this(jwtSecret, liveKitProperties, iceProperties, datasourceUrl, redisHost, redisPort, redisPassword, allowedOrigins, frontendBaseUrl, true);
    }

    private ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            String datasourceUrl,
            String redisHost,
            int redisPort,
            String redisPassword,
            List<String> allowedOrigins,
            String frontendBaseUrl,
            boolean validateInfraBindings
    ) {
        this.jwtSecret = jwtSecret;
        this.liveKitProperties = liveKitProperties;
        this.iceProperties = iceProperties;
        this.datasourceUrl = datasourceUrl;
        this.redisHost = redisHost;
        this.redisPort = redisPort;
        this.redisPassword = redisPassword;
        this.allowedOrigins = allowedOrigins;
        this.frontendBaseUrl = frontendBaseUrl;
        this.validateInfraBindings = validateInfraBindings;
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

        if (validateInfraBindings) {
            validateProductionBindings();
        }
    }

    private void validateProductionBindings() {
        if (datasourceUrl == null || datasourceUrl.isBlank()
                || datasourceUrl.contains("jdbc:postgresql://:")
                || datasourceUrl.toLowerCase().contains("localhost")
                || datasourceUrl.toLowerCase().contains("127.0.0.1")) {
            throw new IllegalStateException(
                    "Invalid production PostgreSQL datasource URL: configure PGHOST/PGUSER/PGPASSWORD or SPRING_DATASOURCE_URL");
        }
        if (redisHost == null || redisHost.isBlank()
                || redisHost.equalsIgnoreCase("localhost")
                || redisHost.equals("127.0.0.1")) {
            throw new IllegalStateException(
                    "Invalid production Redis host: configure REDISHOST or SPRING_DATA_REDIS_HOST without loopback defaults");
        }
        if (redisPort <= 0 || redisPort > 65535) {
            throw new IllegalStateException(
                    "Invalid production REDISPORT: must be between 1 and 65535");
        }
        if (redisPassword == null || redisPassword.isBlank()) {
            throw new IllegalStateException(
                    "Invalid production REDISPASSWORD: must be configured for Railway authenticated Redis");
        }
        if (iceProperties != null) {
            String turnUrl = iceProperties.turnUrl();
            if (turnUrl != null && !turnUrl.isBlank() && isLoopbackReference(turnUrl)) {
                throw new IllegalStateException(
                        "Invalid production JAMSYNC_TURN_URL: local Coturn/loopback hosts are not allowed in production");
            }
            String stunUrl = iceProperties.stunUrl();
            if (stunUrl != null && !stunUrl.isBlank() && isLoopbackReference(stunUrl)) {
                throw new IllegalStateException(
                        "Invalid production JAMSYNC_STUN_URL: loopback hosts are not allowed in production");
            }
        }

        List<String> nonBlankOrigins = allowedOrigins == null ? List.of() : allowedOrigins.stream()
                .filter(origin -> origin != null && !origin.isBlank())
                .map(String::trim)
                .toList();
        if (nonBlankOrigins.isEmpty() || !nonBlankOrigins.stream().allMatch(ProductionSecurityValidator::isValidHttpsOrigin)) {
            throw new IllegalStateException(
                    "Invalid production CORS_ALLOWED_ORIGINS: must specify explicit https:// frontend origin(s) without wildcards, paths, or loopback hosts");
        }

        if (!isValidHttpsOrigin(frontendBaseUrl != null ? frontendBaseUrl.trim() : null)) {
            throw new IllegalStateException(
                    "Invalid production FRONTEND_BASE_URL: must use an explicit public https:// origin without trailing slash or loopback host");
        }
    }

    static boolean isValidHttpsOrigin(String candidate) {
        if (candidate == null || candidate.isBlank() || candidate.contains("*")) {
            return false;
        }
        try {
            URI uri = URI.create(candidate);
            if (!"https".equals(uri.getScheme())) {
                return false;
            }
            String host = uri.getHost();
            if (host == null || host.isBlank() || isLoopbackReference(host)) {
                return false;
            }
            if (uri.getRawUserInfo() != null
                    || (uri.getRawPath() != null && !uri.getRawPath().isEmpty())
                    || uri.getRawQuery() != null
                    || uri.getRawFragment() != null) {
                return false;
            }
            return true;
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }

    private static boolean isLoopbackReference(String value) {
        String lower = value.toLowerCase(Locale.ROOT);
        return lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("::1");
    }
}
