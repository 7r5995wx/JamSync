package com.jamsync.streaming.livekit;

import com.jamsync.config.LiveKitConfig;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

@Component("livekit")
public class LiveKitHealthIndicator implements HealthIndicator {

    private final LiveKitConfig.LiveKitProperties liveKitProperties;
    private final LiveKitConfig.IceProperties iceProperties;

    public LiveKitHealthIndicator(
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties
    ) {
        this.liveKitProperties = liveKitProperties;
        this.iceProperties = iceProperties;
    }

    @Override
    public Health health() {
        boolean hasUrl = liveKitProperties.publicUrl() != null && !liveKitProperties.publicUrl().isBlank();
        boolean hasKey = liveKitProperties.apiKey() != null && !liveKitProperties.apiKey().isBlank();
        boolean hasValidSecret = liveKitProperties.apiSecret() != null && liveKitProperties.apiSecret().length() >= 32;
        boolean hasIce = iceProperties.stunUrl() != null && !iceProperties.stunUrl().isBlank();

        if (hasUrl && hasKey && hasValidSecret && hasIce) {
            return Health.up()
                    .withDetail("publicUrl", liveKitProperties.publicUrl())
                    .withDetail("stunConfigured", true)
                    .withDetail("turnConfigured", iceProperties.turnUrl() != null && !iceProperties.turnUrl().isBlank())
                    .withDetail("tokenTtlSeconds", liveKitProperties.tokenTtlSeconds())
                    .build();
        }

        return Health.down()
                .withDetail("urlConfigured", hasUrl)
                .withDetail("apiKeyConfigured", hasKey)
                .withDetail("apiSecretLengthValid", hasValidSecret)
                .withDetail("stunConfigured", hasIce)
                .build();
    }
}
