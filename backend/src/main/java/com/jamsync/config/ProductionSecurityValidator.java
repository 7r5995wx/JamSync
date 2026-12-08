package com.jamsync.config;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Prevents the backend from booting in the {@code prod} profile with well-known
 * local development secrets, missing database/Redis mappings, unencrypted external
 * PostgreSQL/Redis connections, or loopback streaming/frontend URLs.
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
    private static final Set<String> STRICT_PG_SSL_MODES = Set.of("require", "verify-ca", "verify-full");
    private static final Set<String> INSECURE_PG_SSL_MODES = Set.of("disable", "allow");

    private final String jwtSecret;
    private final LiveKitConfig.LiveKitProperties liveKitProperties;
    private final LiveKitConfig.IceProperties iceProperties;
    private final String datasourceUrl;
    private final String datasourcePropertySslMode;
    private final String datasourcePropertySsl;
    private final String redisUrl;
    private final String redisHost;
    private final int redisPort;
    private final String redisPassword;
    private final boolean redisSslEnabled;
    private final List<String> allowedOrigins;
    private final String frontendBaseUrl;
    private final boolean validateInfraBindings;

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties
    ) {
        this(jwtSecret, liveKitProperties, null, null, null, null, null, null, 6379, null, true, null, null, false);
    }

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            String datasourceUrl,
            String redisHost,
            List<String> allowedOrigins,
            String frontendBaseUrl
    ) {
        this(jwtSecret, liveKitProperties, null, datasourceUrl, null, null, null, redisHost, 6379, "prod-redis-pass", true, allowedOrigins, frontendBaseUrl, true);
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
        this(jwtSecret, liveKitProperties, null, datasourceUrl, null, null, null, redisHost, redisPort, redisPassword, true, allowedOrigins, frontendBaseUrl, true);
    }

    public ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            String datasourceUrl,
            String redisHost,
            int redisPort,
            String redisPassword,
            List<String> allowedOrigins,
            String frontendBaseUrl
    ) {
        this(jwtSecret, liveKitProperties, iceProperties, datasourceUrl, null, null, null, redisHost, redisPort, redisPassword, true, allowedOrigins, frontendBaseUrl, true);
    }

    @Autowired
    public ProductionSecurityValidator(
            @Value("${jamsync.jwt.secret}") String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            @Value("${spring.datasource.url:}") String datasourceUrl,
            @Value("${spring.datasource.hikari.data-source-properties.sslmode:}") String datasourcePropertySslMode,
            @Value("${spring.datasource.hikari.data-source-properties.ssl:}") String datasourcePropertySsl,
            @Value("${spring.data.redis.url:}") String redisUrl,
            @Value("${spring.data.redis.host:}") String redisHost,
            @Value("${spring.data.redis.port:6379}") int redisPort,
            @Value("${spring.data.redis.password:}") String redisPassword,
            @Value("${spring.data.redis.ssl.enabled:true}") boolean redisSslEnabled,
            @Value("${jamsync.cors.allowed-origins:}") List<String> allowedOrigins,
            @Value("${jamsync.room.frontend-base-url:}") String frontendBaseUrl
    ) {
        this(
                jwtSecret,
                liveKitProperties,
                iceProperties,
                datasourceUrl,
                datasourcePropertySslMode,
                datasourcePropertySsl,
                redisUrl,
                redisHost,
                redisPort,
                redisPassword,
                redisSslEnabled,
                allowedOrigins,
                frontendBaseUrl,
                true
        );
    }

    private ProductionSecurityValidator(
            String jwtSecret,
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            String datasourceUrl,
            String datasourcePropertySslMode,
            String datasourcePropertySsl,
            String redisUrl,
            String redisHost,
            int redisPort,
            String redisPassword,
            boolean redisSslEnabled,
            List<String> allowedOrigins,
            String frontendBaseUrl,
            boolean validateInfraBindings
    ) {
        this.jwtSecret = jwtSecret;
        this.liveKitProperties = liveKitProperties;
        this.iceProperties = iceProperties;
        this.datasourceUrl = datasourceUrl;
        this.datasourcePropertySslMode = datasourcePropertySslMode;
        this.datasourcePropertySsl = datasourcePropertySsl;
        this.redisUrl = redisUrl;
        this.redisHost = redisHost;
        this.redisPort = redisPort;
        this.redisPassword = redisPassword;
        this.redisSslEnabled = redisSslEnabled;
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
        validatePostgresConfiguration();
        validateRedisConfiguration();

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

    private void validatePostgresConfiguration() {
        if (datasourceUrl == null || datasourceUrl.isBlank()) {
            throw new IllegalStateException(
                    "Invalid production PostgreSQL datasource URL: configure PGHOST/PGUSER/PGPASSWORD or SPRING_DATASOURCE_URL");
        }
        String trimmedUrl = datasourceUrl.trim();
        if (!trimmedUrl.toLowerCase(Locale.ROOT).startsWith("jdbc:postgresql://")) {
            throw new IllegalStateException(
                    "Invalid production PostgreSQL datasource URL: expected jdbc:postgresql:// with explicit host");
        }

        List<String> hosts = extractPostgresHosts(trimmedUrl);
        if (hosts.isEmpty()) {
            throw new IllegalStateException(
                    "Invalid production PostgreSQL datasource URL: configure PGHOST/PGUSER/PGPASSWORD or SPRING_DATASOURCE_URL");
        }
        boolean hasExternalHost = false;
        for (String host : hosts) {
            if (host.isBlank() || isLoopbackReference(host)) {
                throw new IllegalStateException(
                        "Invalid production PostgreSQL host: loopback or empty hosts are not allowed in production");
            }
            if (!isInternalMeshHost(host)) {
                hasExternalHost = true;
            }
        }

        Map<String, String> urlParams = parseQueryParams(trimmedUrl);
        String urlSslMode = urlParams.getOrDefault("sslmode", "").trim().toLowerCase(Locale.ROOT);
        String propSslMode = normalizeLower(datasourcePropertySslMode);
        String urlSsl = urlParams.getOrDefault("ssl", "").trim().toLowerCase(Locale.ROOT);
        String propSsl = normalizeLower(datasourcePropertySsl);

        if (INSECURE_PG_SSL_MODES.contains(urlSslMode) || INSECURE_PG_SSL_MODES.contains(propSslMode)
                || "false".equals(urlSsl) || "false".equals(propSsl)) {
            throw new IllegalStateException(
                    "Invalid production PostgreSQL TLS mode: insecure sslmode (disable/allow) or ssl=false is prohibited; use sslmode=require or verify-full");
        }

        String effectiveSslMode = !urlSslMode.isEmpty() ? urlSslMode : propSslMode;
        String effectiveSsl = !urlSsl.isEmpty() ? urlSsl : propSsl;

        if (hasExternalHost) {
            boolean strictMode = STRICT_PG_SSL_MODES.contains(effectiveSslMode)
                    || (effectiveSslMode.isEmpty() && "true".equals(effectiveSsl));
            if (!strictMode) {
                throw new IllegalStateException(
                        "Invalid production PostgreSQL TLS configuration: external PostgreSQL hosts require PGSSLMODE=require (or sslmode=require/verify-ca/verify-full in SPRING_DATASOURCE_URL); silent fallback modes such as prefer or omitted sslmode are rejected");
            }
        }
    }

    private void validateRedisConfiguration() {
        if (redisUrl != null && !redisUrl.isBlank()) {
            URI uri;
            try {
                uri = URI.create(redisUrl.trim());
            } catch (IllegalArgumentException ex) {
                throw new IllegalStateException(
                        "Invalid production SPRING_DATA_REDIS_URL format: must be a valid rediss:// (or internal redis://) URI");
            }
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"rediss".equals(scheme) && !"redis".equals(scheme)) {
                throw new IllegalStateException(
                        "Invalid production SPRING_DATA_REDIS_URL scheme: expected rediss:// TLS URI");
            }
            String host = uri.getHost();
            if (host == null || host.isBlank() || isLoopbackReference(host)) {
                throw new IllegalStateException(
                        "Invalid production SPRING_DATA_REDIS_URL host: loopback or empty hosts are not allowed in production");
            }
            if (!hasRedisUrlPassword(uri) && (redisPassword == null || redisPassword.isBlank())) {
                throw new IllegalStateException(
                        "Invalid production Redis credentials: password must be configured in SPRING_DATA_REDIS_URL or REDISPASSWORD");
            }
            if (!isInternalMeshHost(host)) {
                if (!"rediss".equals(scheme)) {
                    throw new IllegalStateException(
                            "Invalid production SPRING_DATA_REDIS_URL TLS configuration: external Redis hosts require rediss:// (TLS)");
                }
                if (!redisSslEnabled) {
                    throw new IllegalStateException(
                            "Invalid production Redis TLS configuration: SPRING_DATA_REDIS_SSL must not be false for external Redis hosts");
                }
            }
            return;
        }

        if (redisHost == null || redisHost.isBlank() || isLoopbackReference(redisHost)) {
            throw new IllegalStateException(
                    "Invalid production Redis host: configure REDISHOST or SPRING_DATA_REDIS_HOST without loopback defaults");
        }
        if (redisPort <= 0 || redisPort > 65535) {
            throw new IllegalStateException(
                    "Invalid production REDISPORT: must be between 1 and 65535");
        }
        if (redisPassword == null || redisPassword.isBlank()) {
            throw new IllegalStateException(
                    "Invalid production REDISPASSWORD: must be configured for authenticated production Redis");
        }
        if (!isInternalMeshHost(redisHost) && !redisSslEnabled) {
            throw new IllegalStateException(
                    "Invalid production Redis TLS configuration: SPRING_DATA_REDIS_SSL (spring.data.redis.ssl.enabled) must be true for external Redis hosts");
        }
    }

    private static List<String> extractPostgresHosts(String jdbcUrl) {
        String afterPrefix = jdbcUrl.substring("jdbc:postgresql://".length());
        int slashIdx = afterPrefix.indexOf('/');
        int queryIdx = afterPrefix.indexOf('?');
        int endIdx = afterPrefix.length();
        if (slashIdx >= 0) {
            endIdx = Math.min(endIdx, slashIdx);
        }
        if (queryIdx >= 0) {
            endIdx = Math.min(endIdx, queryIdx);
        }
        String authority = afterPrefix.substring(0, endIdx);
        int atIdx = authority.lastIndexOf('@');
        String hostPorts = atIdx >= 0 ? authority.substring(atIdx + 1) : authority;
        if (hostPorts.isBlank()) {
            return List.of();
        }
        List<String> hosts = new ArrayList<>();
        for (String segment : hostPorts.split(",")) {
            String trimmed = segment.trim();
            if (trimmed.isEmpty()) {
                return List.of();
            }
            if (trimmed.startsWith("[")) {
                int closeBracket = trimmed.indexOf(']');
                if (closeBracket < 0) {
                    return List.of();
                }
                hosts.add(trimmed.substring(1, closeBracket).trim());
            } else {
                int colonIdx = trimmed.indexOf(':');
                String host = colonIdx >= 0 ? trimmed.substring(0, colonIdx) : trimmed;
                if (host.isBlank()) {
                    return List.of();
                }
                hosts.add(host.trim());
            }
        }
        return hosts;
    }

    private static Map<String, String> parseQueryParams(String url) {
        int queryStart = url.indexOf('?');
        if (queryStart < 0 || queryStart == url.length() - 1) {
            return Map.of();
        }
        String query = url.substring(queryStart + 1);
        int fragmentIdx = query.indexOf('#');
        if (fragmentIdx >= 0) {
            query = query.substring(0, fragmentIdx);
        }
        Map<String, String> params = new LinkedHashMap<>();
        for (String pair : query.split("&")) {
            if (pair.isBlank()) {
                continue;
            }
            int eqIdx = pair.indexOf('=');
            String rawKey = eqIdx >= 0 ? pair.substring(0, eqIdx) : pair;
            String rawVal = eqIdx >= 0 ? pair.substring(eqIdx + 1) : "";
            String key = URLDecoder.decode(rawKey, StandardCharsets.UTF_8).trim().toLowerCase(Locale.ROOT);
            String value = URLDecoder.decode(rawVal, StandardCharsets.UTF_8).trim();
            if (!key.isEmpty()) {
                params.put(key, value);
            }
        }
        return params;
    }

    private static boolean hasRedisUrlPassword(URI uri) {
        String userInfo = uri.getRawUserInfo();
        if (userInfo == null || userInfo.isBlank()) {
            return false;
        }
        int colonIdx = userInfo.indexOf(':');
        if (colonIdx >= 0) {
            return !userInfo.substring(colonIdx + 1).isBlank();
        }
        return true;
    }

    private static boolean isInternalMeshHost(String host) {
        if (host == null || host.isBlank()) {
            return false;
        }
        String lower = host.trim().toLowerCase(Locale.ROOT);
        if (lower.startsWith("[") && lower.endsWith("]")) {
            lower = lower.substring(1, lower.length() - 1);
        }
        if (lower.endsWith(".internal")) {
            return true;
        }
        if (lower.startsWith("fd") || lower.startsWith("fc")) {
            return lower.contains(":");
        }
        String[] octets = lower.split("\\.");
        if (octets.length == 4) {
            try {
                int a = Integer.parseInt(octets[0]);
                int b = Integer.parseInt(octets[1]);
                int c = Integer.parseInt(octets[2]);
                int d = Integer.parseInt(octets[3]);
                if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
                    return false;
                }
                return a == 10
                        || (a == 172 && b >= 16 && b <= 31)
                        || (a == 192 && b == 168)
                        || (a == 100 && b >= 64 && b <= 127)
                        || (a == 169 && b == 254);
            } catch (NumberFormatException ignored) {
                return false;
            }
        }
        return false;
    }

    private static String normalizeLower(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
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
        return lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("::1")
                || lower.contains("0:0:0:0:0:0:0:1");
    }
}
