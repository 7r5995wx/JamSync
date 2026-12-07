package com.jamsync.streaming.livekit;

import com.jamsync.config.LiveKitConfig;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.HealthIndicator;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

@Component("livekit")
public class LiveKitHealthIndicator implements HealthIndicator {

    private final LiveKitConfig.LiveKitProperties liveKitProperties;
    private final LiveKitConfig.IceProperties iceProperties;
    private final boolean probeEnabled;
    private final HttpClient httpClient;

    public LiveKitHealthIndicator(
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties
    ) {
        this(liveKitProperties, iceProperties, false);
    }

    @Autowired
    public LiveKitHealthIndicator(
            LiveKitConfig.LiveKitProperties liveKitProperties,
            LiveKitConfig.IceProperties iceProperties,
            @Value("${jamsync.livekit.health-probe-enabled:false}") boolean probeEnabled
    ) {
        this.liveKitProperties = liveKitProperties;
        this.iceProperties = iceProperties;
        this.probeEnabled = probeEnabled;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(1200))
                .build();
    }

    @Override
    public Health health() {
        String rawPublicUrl = liveKitProperties.publicUrl();
        boolean hasUrl = rawPublicUrl != null && !rawPublicUrl.isBlank()
                && (rawPublicUrl.trim().startsWith("wss://") || rawPublicUrl.trim().startsWith("ws://"));
        boolean isCloudUrl = hasUrl && rawPublicUrl.trim().startsWith("wss://");
        boolean hasKey = liveKitProperties.apiKey() != null && !liveKitProperties.apiKey().isBlank();
        boolean hasValidSecret = liveKitProperties.apiSecret() != null && liveKitProperties.apiSecret().length() >= 32;
        boolean hasStun = iceProperties.stunUrl() != null && !iceProperties.stunUrl().isBlank();
        boolean iceSatisfied = isCloudUrl || hasStun;

        if (!hasUrl || !hasKey || !hasValidSecret || !iceSatisfied) {
            return Health.down()
                    .withDetail("urlConfigured", hasUrl)
                    .withDetail("apiKeyConfigured", hasKey)
                    .withDetail("apiSecretLengthValid", hasValidSecret)
                    .withDetail("stunConfigured", hasStun)
                    .withDetail("mode", isCloudUrl ? "livekit-cloud" : "self-hosted")
                    .build();
        }

        Health.Builder builder = Health.up()
                .withDetail("mode", isCloudUrl ? "livekit-cloud" : "self-hosted")
                .withDetail("publicUrl", normalizeUrl(rawPublicUrl))
                .withDetail("stunConfigured", hasStun)
                .withDetail("turnConfigured", iceProperties.turnUrl() != null && !iceProperties.turnUrl().isBlank())
                .withDetail("tokenTtlSeconds", liveKitProperties.tokenTtlSeconds());

        if (probeEnabled) {
            boolean reachable = probeLiveKitHttp();
            builder.withDetail("probeEnabled", true)
                    .withDetail("reachable", reachable);
            if (!reachable) {
                // Report degraded rather than DOWN so optional transient SFU probe blips don't restart app
                builder.status("DEGRADED");
            }
        } else {
            builder.withDetail("probeEnabled", false);
        }

        return builder.build();
    }

    private static String normalizeUrl(String url) {
        String trimmed = url.trim();
        return trimmed.endsWith("/") ? trimmed.replaceAll("/+$", "") : trimmed;
    }

    private boolean probeLiveKitHttp() {
        String rawUrl = liveKitProperties.url() != null && !liveKitProperties.url().isBlank()
                ? liveKitProperties.url().trim()
                : liveKitProperties.publicUrl().trim();
        String httpUrl;
        if (rawUrl.startsWith("wss://")) {
            httpUrl = "https://" + rawUrl.substring(6);
        } else if (rawUrl.startsWith("ws://")) {
            httpUrl = "http://" + rawUrl.substring(5);
        } else if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
            httpUrl = rawUrl;
        } else {
            return false;
        }
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(httpUrl))
                    .timeout(Duration.ofMillis(1200))
                    .GET()
                    .build();
            HttpResponse<Void> res = httpClient.send(req, HttpResponse.BodyHandlers.discarding());
            return res.statusCode() >= 200 && res.statusCode() < 500;
        } catch (Exception ex) {
            return false;
        }
    }
}
