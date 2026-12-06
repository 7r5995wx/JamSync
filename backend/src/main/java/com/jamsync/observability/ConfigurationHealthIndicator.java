package com.jamsync.observability;

import com.jamsync.config.LiveKitConfig;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Validates required runtime configuration without exposing secret values in health responses.
 */
@Component("configuration")
public class ConfigurationHealthIndicator implements HealthIndicator {

    private final String jwtSecret;
    private final List<String> allowedOrigins;
    private final LiveKitConfig.LiveKitProperties liveKitProperties;

    public ConfigurationHealthIndicator(
            @Value("${jamsync.jwt.secret:}") String jwtSecret,
            @Value("${jamsync.cors.allowed-origins:}") List<String> allowedOrigins,
            LiveKitConfig.LiveKitProperties liveKitProperties
    ) {
        this.jwtSecret = jwtSecret;
        this.allowedOrigins = allowedOrigins;
        this.liveKitProperties = liveKitProperties;
    }

    @Override
    public Health health() {
        boolean jwtConfigured = jwtSecret != null && jwtSecret.getBytes(StandardCharsets.UTF_8).length >= 32;
        boolean corsConfigured = allowedOrigins != null
                && allowedOrigins.stream().anyMatch((origin) -> origin != null && !origin.isBlank());
        boolean livekitConfigured = liveKitProperties != null
                && liveKitProperties.publicUrl() != null && !liveKitProperties.publicUrl().isBlank()
                && liveKitProperties.apiKey() != null && !liveKitProperties.apiKey().isBlank()
                && liveKitProperties.apiSecret() != null && liveKitProperties.apiSecret().length() >= 32;

        if (jwtConfigured && corsConfigured && livekitConfigured) {
            return Health.up()
                    .withDetail("jwtSecretConfigured", true)
                    .withDetail("corsOriginsCount", allowedOrigins.size())
                    .withDetail("livekitCredentialsConfigured", true)
                    .build();
        }

        return Health.down()
                .withDetail("jwtSecretConfigured", jwtConfigured)
                .withDetail("corsConfigured", corsConfigured)
                .withDetail("livekitCredentialsConfigured", livekitConfigured)
                .build();
    }
}
