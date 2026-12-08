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

    @Test
    void shouldValidateRailwayPostgresRedisCorsAndFrontendBindingsInProd() {
        LiveKitConfig.LiveKitProperties validLk = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync.livekit.cloud",
                "wss://jamsync.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                14400L
        );
        String validJwt = "prod-jwt-signing-secret-key-at-least-32-bytes";

        // Valid Railway private mesh hostnames + HTTPS Vercel origin
        ProductionSecurityValidator validRailway = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertDoesNotThrow(validRailway::validateConfiguration);

        // Missing PGHOST resolves to jdbc:postgresql://:5432/... -> must fail cleanly
        ProductionSecurityValidator missingPgHost = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, missingPgHost::validateConfiguration);

        // Loopback or empty Redis host in prod -> must fail cleanly
        ProductionSecurityValidator blankRedisHost = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, blankRedisHost::validateConfiguration);

        // Wildcard CORS in prod -> must fail cleanly
        ProductionSecurityValidator wildcardCors = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("*"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, wildcardCors::validateConfiguration);

        // Wildcard Vercel preview subdomain pattern -> must fail cleanly
        ProductionSecurityValidator wildcardSubdomainCors = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("https://*.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, wildcardSubdomainCors::validateConfiguration);

        // Missing or trailing-slash CORS origins -> must fail cleanly
        ProductionSecurityValidator emptyCors = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of(),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, emptyCors::validateConfiguration);

        ProductionSecurityValidator trailingSlashCors = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("https://jamsync.vercel.app/"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, trailingSlashCors::validateConfiguration);

        // Insecure http:// or missing FRONTEND_BASE_URL -> must fail cleanly
        ProductionSecurityValidator httpFrontend = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                List.of("https://jamsync.vercel.app"),
                "http://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, httpFrontend::validateConfiguration);

        // Loopback Coturn URL accidentally set in prod -> must fail cleanly
        ProductionSecurityValidator localTurnInProd = new ProductionSecurityValidator(
                validJwt,
                validLk,
                new LiveKitConfig.IceProperties("stun:stun.l.google.com:19302", "turn:localhost:3478", "u", "p"),
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                6379,
                "secret-redis-password",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, localTurnInProd::validateConfiguration);

        // Missing REDISPASSWORD or invalid port in prod -> must fail cleanly
        ProductionSecurityValidator missingRedisPassword = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                6379,
                "",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, missingRedisPassword::validateConfiguration);

        ProductionSecurityValidator invalidRedisPort = new ProductionSecurityValidator(
                validJwt,
                validLk,
                "jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=prefer",
                "redis.railway.internal",
                0,
                "secret-redis-password",
                List.of("https://jamsync.vercel.app"),
                "https://jamsync.vercel.app"
        );
        assertThrows(IllegalStateException.class, invalidRedisPort::validateConfiguration);
    }

    @Test
    void externalPostgresAndRedisHostsMustEnforceTlsAndRejectPlaintextFallbacks() {
        LiveKitConfig.LiveKitProperties validLk = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync.livekit.cloud",
                "wss://jamsync.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                14400L
        );
        String validJwt = "prod-jwt-signing-secret-key-at-least-32-bytes";
        String externalPgSecret = "neon-super-secret-password-999";
        String externalRedisSecret = "upstash-super-secret-token-888";

        // Valid external Neon PostgreSQL (?sslmode=require) + Upstash Redis (ssl.enabled=true)
        ProductionSecurityValidator validExternalTls = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb?sslmode=require",
                null,
                null,
                null,
                "mature-seal-12345.upstash.io",
                6379,
                externalRedisSecret,
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        assertDoesNotThrow(validExternalTls::validateConfiguration);

        // Valid verify-full + rediss:// URI
        ProductionSecurityValidator validVerifyFullAndRediss = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech/neondb?sslmode=verify-full",
                null,
                null,
                "rediss://default:" + externalRedisSecret + "@mature-seal-12345.upstash.io:6379",
                "",
                6379,
                "",
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        assertDoesNotThrow(validVerifyFullAndRediss::validateConfiguration);

        // External PostgreSQL with sslmode=prefer -> must be rejected
        ProductionSecurityValidator pgPrefer = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://user:" + externalPgSecret + "@ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb?sslmode=prefer",
                null,
                null,
                null,
                "mature-seal-12345.upstash.io",
                6379,
                externalRedisSecret,
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        IllegalStateException pgPreferEx = assertThrows(IllegalStateException.class, pgPrefer::validateConfiguration);
        assertFalse(pgPreferEx.getMessage().contains(externalPgSecret));
        assertFalse(pgPreferEx.getMessage().contains("ep-cool-leaf"));

        // External PostgreSQL omitting sslmode completely (SPRING_DATASOURCE_URL override without TLS) -> rejected
        ProductionSecurityValidator pgMissingSsl = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb",
                null,
                null,
                null,
                "mature-seal-12345.upstash.io",
                6379,
                externalRedisSecret,
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        assertThrows(IllegalStateException.class, pgMissingSsl::validateConfiguration);

        // URL sslmode=disable overrides Hikari property sslmode=require -> rejected
        ProductionSecurityValidator pgUrlPrecedenceDisable = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb?sslmode=disable",
                "require",
                null,
                null,
                "mature-seal-12345.upstash.io",
                6379,
                externalRedisSecret,
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        assertThrows(IllegalStateException.class, pgUrlPrecedenceDisable::validateConfiguration);

        // External Redis with SPRING_DATA_REDIS_SSL=false -> must be rejected
        ProductionSecurityValidator redisSslFalse = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb?sslmode=require",
                null,
                null,
                null,
                "mature-seal-12345.upstash.io",
                6379,
                externalRedisSecret,
                false,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        IllegalStateException redisSslEx = assertThrows(IllegalStateException.class, redisSslFalse::validateConfiguration);
        assertFalse(redisSslEx.getMessage().contains(externalRedisSecret));

        // External Redis URL with plaintext redis:// even if redisSslEnabled=true -> must be rejected
        ProductionSecurityValidator redisPlainUri = new ProductionSecurityValidator(
                validJwt,
                validLk,
                null,
                "jdbc:postgresql://ep-cool-leaf.us-east-2.aws.neon.tech:5432/neondb?sslmode=require",
                null,
                null,
                "redis://default:" + externalRedisSecret + "@mature-seal-12345.upstash.io:6379",
                "",
                6379,
                "",
                true,
                List.of("https://jam-sync-sigma.vercel.app"),
                "https://jam-sync-sigma.vercel.app"
        );
        IllegalStateException redisUriEx = assertThrows(IllegalStateException.class, redisPlainUri::validateConfiguration);
        assertFalse(redisUriEx.getMessage().contains(externalRedisSecret));
        assertFalse(redisUriEx.getMessage().contains("mature-seal-12345"));
    }
}
