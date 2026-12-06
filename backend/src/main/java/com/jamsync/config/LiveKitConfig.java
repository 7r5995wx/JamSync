package com.jamsync.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties({
        LiveKitConfig.LiveKitProperties.class,
        LiveKitConfig.IceProperties.class
})
public class LiveKitConfig {

    @ConfigurationProperties(prefix = "jamsync.livekit")
    public record LiveKitProperties(
            String url,
            String publicUrl,
            String apiKey,
            String apiSecret,
            long tokenTtlSeconds
    ) {
    }

    @ConfigurationProperties(prefix = "jamsync.ice")
    public record IceProperties(
            String stunUrl,
            String turnUrl,
            String turnUsername,
            String turnCredential
    ) {
    }
}
