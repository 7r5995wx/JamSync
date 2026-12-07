package com.jamsync.config;

import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.livekit.LiveKitHealthIndicator;
import com.jamsync.streaming.livekit.LiveKitStreamingProvider;
import com.jamsync.streaming.livekit.LiveKitTokenService;
import org.junit.jupiter.api.Test;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.Status;
import tools.jackson.databind.ObjectMapper;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class ProductionSecurityValidatorTest {

    @Test
    void shouldRejectDefaultDevelopmentSecretsInProduction() {
        LiveKitConfig.LiveKitProperties validLk = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync.livekit.cloud",
                "wss://jamsync.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                3600L
        );

        ProductionSecurityValidator badJwt = new ProductionSecurityValidator(
                "jamsync-super-secret-jwt-signing-key-change-in-production-2026",
                validLk
        );
        assertThrows(IllegalStateException.class, badJwt::validateConfiguration);

        ProductionSecurityValidator badLkKey = new ProductionSecurityValidator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                new LiveKitConfig.LiveKitProperties(
                        "wss://jamsync.livekit.cloud",
                        "wss://jamsync.livekit.cloud",
                        "devkey",
                        "prod-livekit-secret-key-at-least-32-chars",
                        3600L
                )
        );
        assertThrows(IllegalStateException.class, badLkKey::validateConfiguration);

        ProductionSecurityValidator badUrl = new ProductionSecurityValidator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                new LiveKitConfig.LiveKitProperties(
                        "https://jamsync.livekit.cloud",
                        "https://jamsync.livekit.cloud",
                        "APIprodKey123",
                        "prod-livekit-secret-key-at-least-32-chars",
                        3600L
                )
        );
        assertThrows(IllegalStateException.class, badUrl::validateConfiguration);
    }

    @Test
    void shouldAcceptValidProductionCredentials() {
        ProductionSecurityValidator validator = new ProductionSecurityValidator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                new LiveKitConfig.LiveKitProperties(
                        "wss://jamsync.livekit.cloud",
                        "wss://jamsync.livekit.cloud",
                        "APIprodKey123",
                        "prod-livekit-secret-key-at-least-32-chars",
                        3600L
                )
        );

        assertDoesNotThrow(validator::validateConfiguration);
    }

    @Test
    void buildIceServersShouldOmitBlankTurnForLiveKitCloud() {
        LiveKitConfig.LiveKitProperties lkProps = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync.livekit.cloud",
                "wss://jamsync.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                3600L
        );
        LiveKitStreamingProvider provider = new LiveKitStreamingProvider(
                new LiveKitTokenService(lkProps, new ObjectMapper()),
                lkProps,
                new LiveKitConfig.IceProperties("", "", "", "")
        );

        List<StreamingTokenResponse.IceServerDto> servers = provider.buildIceServers();
        assertTrue(servers.isEmpty());
    }

    @Test
    void shouldRejectNonTlsLocalhostUrlsAndZeroTtlInProduction() {
        ProductionSecurityValidator nonTlsWs = new ProductionSecurityValidator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                new LiveKitConfig.LiveKitProperties(
                        "ws://localhost:7880",
                        "ws://localhost:7880",
                        "APIprodKey123",
                        "prod-livekit-secret-key-at-least-32-chars",
                        3600L
                )
        );
        assertThrows(IllegalStateException.class, nonTlsWs::validateConfiguration);

        ProductionSecurityValidator invalidTtl = new ProductionSecurityValidator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                new LiveKitConfig.LiveKitProperties(
                        "wss://jamsync.livekit.cloud",
                        "wss://jamsync.livekit.cloud",
                        "APIprodKey123",
                        "prod-livekit-secret-key-at-least-32-chars",
                        0L
                )
        );
        assertThrows(IllegalStateException.class, invalidTtl::validateConfiguration);
    }

    @Test
    void liveKitCloudHealthUpWithoutCustomIceAndProviderNormalizesTrailingSlash() {
        LiveKitConfig.LiveKitProperties cloudProps = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync.livekit.cloud/",
                "wss://jamsync.livekit.cloud/",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                3600L
        );
        LiveKitConfig.IceProperties emptyIce = new LiveKitConfig.IceProperties("", "", "", "");

        LiveKitHealthIndicator indicator = new LiveKitHealthIndicator(cloudProps, emptyIce, false);
        Health health = indicator.health();
        assertEquals(Status.UP, health.getStatus());
        assertEquals("livekit-cloud", health.getDetails().get("mode"));
        assertEquals("wss://jamsync.livekit.cloud", health.getDetails().get("publicUrl"));
        assertFalse(health.getDetails().containsKey("apiKey"));
        assertFalse(health.getDetails().containsKey("apiSecret"));

        LiveKitStreamingProvider provider = new LiveKitStreamingProvider(
                new LiveKitTokenService(cloudProps, new ObjectMapper()),
                cloudProps,
                emptyIce
        );
        StreamingTokenResponse token = provider.issueRoomToken(
                "jam-abc123", "participant-1", "HostDJ", ParticipantRole.HOST);
        assertEquals("wss://jamsync.livekit.cloud", token.livekitUrl());
        assertTrue(token.iceServers().isEmpty());
    }
}
