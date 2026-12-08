package com.jamsync.integration;

import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.config.LiveKitConfig;
import com.jamsync.config.ProductionSecurityValidator;
import com.jamsync.infrastructure.redis.PresenceStoreHealthIndicator;
import com.jamsync.observability.ConfigurationHealthIndicator;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.livekit.LiveKitHealthIndicator;
import com.jamsync.streaming.livekit.LiveKitStreamingProvider;
import com.jamsync.streaming.livekit.LiveKitTokenService;
import com.jamsync.user.entity.UserRole;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.Status;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.ApplicationContext;
import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.Properties;
import java.util.UUID;

import static org.hamcrest.Matchers.startsWith;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "jamsync.room.frontend-base-url=https://jamsync.vercel.app"
})
class ProductionIntegrationContractTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private ApplicationContext applicationContext;

    @Test
    void productionYamlResolvesRailwayPostgresRedisAndSingleLiveKitUrlCleanly() {
        YamlPropertiesFactoryBean yaml = new YamlPropertiesFactoryBean();
        yaml.setResources(new ClassPathResource("application-prod.yml"));
        Properties prodProps = yaml.getObject();
        assertNotNull(prodProps);

        MockEnvironment env = new MockEnvironment()
                .withProperty("PGHOST", "postgres.railway.internal")
                .withProperty("PGPORT", "5432")
                .withProperty("PGDATABASE", "railway")
                .withProperty("PGUSER", "postgres")
                .withProperty("PGPASSWORD", "pg-secret")
                .withProperty("PGSSLMODE", "require")
                .withProperty("REDISHOST", "redis.railway.internal")
                .withProperty("REDISPORT", "6379")
                .withProperty("REDISUSER", "default")
                .withProperty("REDISPASSWORD", "redis-secret")
                .withProperty("SPRING_DATA_REDIS_SSL", "false")
                .withProperty("JWT_SECRET", "prod-jwt-signing-secret-key-at-least-32-bytes")
                .withProperty("CORS_ALLOWED_ORIGINS", "https://jamsync.vercel.app")
                .withProperty("FRONTEND_BASE_URL", "https://jamsync.vercel.app")
                .withProperty("LIVEKIT_URL", "wss://jamsync-prod.livekit.cloud")
                .withProperty("LIVEKIT_API_KEY", "APIprodKey123")
                .withProperty("LIVEKIT_API_SECRET", "prod-livekit-secret-key-at-least-32-chars");

        String jdbcUrl = env.resolvePlaceholders(prodProps.getProperty("spring.datasource.url"));
        assertEquals("jdbc:postgresql://postgres.railway.internal:5432/railway?sslmode=require", jdbcUrl);
        assertEquals("validate", prodProps.getProperty("spring.jpa.hibernate.ddl-auto"));
        assertEquals("true", prodProps.getProperty("spring.flyway.enabled"));
        assertEquals("native", prodProps.getProperty("server.forward-headers-strategy"));

        assertEquals("redis.railway.internal", env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.host")));
        assertEquals("6379", env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.port")));
        assertEquals("default", env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.username")));
        assertEquals("redis-secret", env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.password")));
        assertEquals("false", env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.ssl.enabled")));

        // Setting only LIVEKIT_URL must populate both url and public-url without placeholder errors
        String lkUrl = env.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.url"));
        String lkPublicUrl = env.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.public-url"));
        assertEquals("wss://jamsync-prod.livekit.cloud", lkUrl);
        assertEquals("wss://jamsync-prod.livekit.cloud", lkPublicUrl);

        ProductionSecurityValidator validator = new ProductionSecurityValidator(
                env.resolvePlaceholders(prodProps.getProperty("jamsync.jwt.secret")),
                new LiveKitConfig.LiveKitProperties(
                        lkUrl,
                        lkPublicUrl,
                        env.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.api-key")),
                        env.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.api-secret")),
                        Long.parseLong(env.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.token-ttl-seconds")))
                ),
                jdbcUrl,
                env.resolvePlaceholders(prodProps.getProperty("spring.data.redis.host")),
                List.of(env.resolvePlaceholders(prodProps.getProperty("jamsync.cors.allowed-origins"))),
                env.resolvePlaceholders(prodProps.getProperty("jamsync.room.frontend-base-url"))
        );
        assertDoesNotThrow(validator::validateConfiguration);
    }

    @Test
    void liveKitCloudProviderEnforcesRolePermissionsAndOmitsLocalIceFallback() {
        LiveKitConfig.LiveKitProperties cloudProps = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync-prod.livekit.cloud",
                "wss://jamsync-prod.livekit.cloud/",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                14400L
        );
        LiveKitConfig.IceProperties emptyIce = new LiveKitConfig.IceProperties("", "", "", "");
        LiveKitStreamingProvider provider = new LiveKitStreamingProvider(
                new LiveKitTokenService(cloudProps, objectMapper),
                cloudProps,
                emptyIce
        );

        StreamingTokenResponse hostToken = provider.issueRoomToken("jam-live99", "host-id", "HostDJ", ParticipantRole.HOST);
        assertEquals("wss://jamsync-prod.livekit.cloud", hostToken.livekitUrl());
        assertTrue(hostToken.canPublish());
        assertTrue(hostToken.canSubscribe());
        assertTrue(hostToken.iceServers().isEmpty());

        JsonNode hostClaims = decodeJwtPayload(hostToken.token());
        assertEquals("JAM-LIVE99", hostClaims.at("/video/room").asString());
        assertTrue(hostClaims.at("/video/canPublish").asBoolean());
        assertTrue(hostClaims.at("/video/roomAdmin").asBoolean());

        StreamingTokenResponse coHostToken = provider.issueRoomToken("jam-live99", "co-id", "CoHost", ParticipantRole.CO_HOST);
        assertTrue(coHostToken.canPublish());
        assertFalse(decodeJwtPayload(coHostToken.token()).at("/video/roomAdmin").asBoolean());

        StreamingTokenResponse listenerToken = provider.issueRoomToken("jam-live99", "guest-id", "Listener", ParticipantRole.LISTENER);
        assertFalse(listenerToken.canPublish());
        assertTrue(listenerToken.canSubscribe());
        assertFalse(decodeJwtPayload(listenerToken.token()).at("/video/canPublish").asBoolean());
    }

    @Test
    void readinessIndicatorsReportDownOrDegradedCleanlyOnDependencyFailures() {
        RedisConnectionFactory failingFactory = mock(RedisConnectionFactory.class);
        when(failingFactory.getConnection()).thenThrow(new IllegalStateException("Redis unreachable"));
        StringRedisTemplate failingTemplate = mock(StringRedisTemplate.class);
        when(failingTemplate.getConnectionFactory()).thenReturn(failingFactory);

        PresenceStoreHealthIndicator downRedis = new PresenceStoreHealthIndicator(true, Optional.of(failingTemplate));
        assertEquals(Status.DOWN, downRedis.health().getStatus());

        LiveKitConfig.LiveKitProperties validCloud = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync-prod.livekit.cloud",
                "wss://jamsync-prod.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                3600L
        );
        // Unreachable LiveKit probe with invalid localhost fallback for test -> reports DEGRADED rather than crashing app
        LiveKitConfig.LiveKitProperties unreachableProps = new LiveKitConfig.LiveKitProperties(
                "http://127.0.0.1:59998",
                "wss://jamsync-prod.livekit.cloud",
                "APIprodKey123",
                "prod-livekit-secret-key-at-least-32-chars",
                3600L
        );
        LiveKitHealthIndicator liveKitProbeDown = new LiveKitHealthIndicator(
                unreachableProps, new LiveKitConfig.IceProperties("", "", "", ""), true);
        Health lkHealth = liveKitProbeDown.health();
        assertEquals(new Status("DEGRADED"), lkHealth.getStatus());
        assertEquals(false, lkHealth.getDetails().get("reachable"));

        ConfigurationHealthIndicator missingCorsConfig = new ConfigurationHealthIndicator(
                "prod-jwt-signing-secret-key-at-least-32-bytes",
                List.of(),
                validCloud
        );
        assertEquals(Status.DOWN, missingCorsConfig.health().getStatus());
    }

    @Test
    void invitationUrlUsesConfiguredFrontendBaseUrlAndEnforcesStreamingRolePermissions() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String hostToken = registerUser("int_host_" + suffix, UserRole.HOST);
        String listenerToken = registerUser("int_guest_" + suffix, UserRole.LISTENER);

        MvcResult roomRes = mockMvc.perform(post("/api/v1/rooms")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Cloud Contract Room\",\"visibility\":\"PRIVATE\",\"maxParticipants\":8}"))
                .andExpect(status().isCreated())
                .andReturn();
        String roomCode = objectMapper.readTree(roomRes.getResponse().getContentAsString()).at("/data/room/roomCode").asString();

        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/invitations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expiresInHours\":12}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.inviteUrl").value(startsWith("https://jamsync.vercel.app/join/")));

        // Non-member cannot mint LiveKit streaming token
        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken))
                .andExpect(status().isForbidden());

        // Host gets publish-capable token with no secret exposure
        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canPublish").value(true))
                .andExpect(jsonPath("$.data.canSubscribe").value(true));
    }

    @Test
    void productionYamlDefaultsEnforceTlsForExternalNeonPostgresAndUpstashRedisAndStayInactiveInTestProfile() {
        // Test/local profile must remain compatible and not activate ProductionSecurityValidator
        assertTrue(applicationContext.getBeansOfType(ProductionSecurityValidator.class).isEmpty());

        YamlPropertiesFactoryBean yaml = new YamlPropertiesFactoryBean();
        yaml.setResources(new ClassPathResource("application-prod.yml"));
        Properties prodProps = yaml.getObject();
        assertNotNull(prodProps);

        // Without PGSSLMODE or SPRING_DATA_REDIS_SSL set, defaults must strictly require TLS
        MockEnvironment defaultExternalEnv = new MockEnvironment()
                .withProperty("PGHOST", "ep-bright-moon.us-east-2.aws.neon.tech")
                .withProperty("PGDATABASE", "neondb")
                .withProperty("PGUSER", "neondb_owner")
                .withProperty("PGPASSWORD", "pg-secret")
                .withProperty("REDISHOST", "mature-seal.upstash.io")
                .withProperty("REDISPORT", "6379")
                .withProperty("REDISPASSWORD", "upstash-secret")
                .withProperty("JWT_SECRET", "prod-jwt-signing-secret-key-at-least-32-bytes")
                .withProperty("CORS_ALLOWED_ORIGINS", "https://jam-sync-sigma.vercel.app")
                .withProperty("FRONTEND_BASE_URL", "https://jam-sync-sigma.vercel.app")
                .withProperty("LIVEKIT_URL", "wss://jamsync-prod.livekit.cloud")
                .withProperty("LIVEKIT_API_KEY", "APIprodKey123")
                .withProperty("LIVEKIT_API_SECRET", "prod-livekit-secret-key-at-least-32-chars");

        String resolvedJdbcUrl = defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.datasource.url"));
        assertTrue(resolvedJdbcUrl.endsWith("?sslmode=require"));
        boolean resolvedRedisSsl = Boolean.parseBoolean(
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.ssl.enabled")));
        assertTrue(resolvedRedisSsl);

        LiveKitConfig.LiveKitProperties lkProps = new LiveKitConfig.LiveKitProperties(
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.url")),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.public-url")),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.api-key")),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.api-secret")),
                14400L
        );

        ProductionSecurityValidator validDefaultExternal = new ProductionSecurityValidator(
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.jwt.secret")),
                lkProps,
                null,
                resolvedJdbcUrl,
                null,
                null,
                null,
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.host")),
                Integer.parseInt(defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.port"))),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.password")),
                resolvedRedisSsl,
                List.of(defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.cors.allowed-origins"))),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.room.frontend-base-url"))
        );
        assertDoesNotThrow(validDefaultExternal::validateConfiguration);

        // SPRING_DATASOURCE_URL override without sslmode takes precedence and must fail validator
        defaultExternalEnv.setProperty("SPRING_DATASOURCE_URL", "jdbc:postgresql://ep-bright-moon.us-east-2.aws.neon.tech:5432/neondb");
        String overriddenJdbcUrl = defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.datasource.url"));
        assertEquals("jdbc:postgresql://ep-bright-moon.us-east-2.aws.neon.tech:5432/neondb", overriddenJdbcUrl);

        ProductionSecurityValidator insecureOverride = new ProductionSecurityValidator(
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.jwt.secret")),
                lkProps,
                null,
                overriddenJdbcUrl,
                null,
                null,
                null,
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.host")),
                Integer.parseInt(defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.port"))),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("spring.data.redis.password")),
                resolvedRedisSsl,
                List.of(defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.cors.allowed-origins"))),
                defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.room.frontend-base-url"))
        );
        assertThrows(IllegalStateException.class, insecureOverride::validateConfiguration);

        // Short default LiveKit token TTL (300s) and LIVEKIT_TOKEN_TTL_SECONDS override compatibility
        YamlPropertiesFactoryBean baseYaml = new YamlPropertiesFactoryBean();
        baseYaml.setResources(new ClassPathResource("application.yml"));
        Properties baseProps = baseYaml.getObject();
        assertNotNull(baseProps);
        assertEquals("300", defaultExternalEnv.resolvePlaceholders(baseProps.getProperty("jamsync.livekit.token-ttl-seconds")));
        assertEquals("300", defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.token-ttl-seconds")));

        defaultExternalEnv.setProperty("LIVEKIT_TOKEN_TTL_SECONDS", "600");
        assertEquals("600", defaultExternalEnv.resolvePlaceholders(baseProps.getProperty("jamsync.livekit.token-ttl-seconds")));
        assertEquals("600", defaultExternalEnv.resolvePlaceholders(prodProps.getProperty("jamsync.livekit.token-ttl-seconds")));
    }

    private String registerUser(String username, UserRole role) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "%s",
                                  "email": "%s@jamsync.io",
                                  "password": "Password123!"
                                }
                                """.formatted(username, username)))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(result.getResponse().getContentAsString()).at("/data/accessToken").asString();
    }

    private JsonNode decodeJwtPayload(String jwt) {
        String[] parts = jwt.split("\\.");
        assertEquals(3, parts.length);
        byte[] decoded = Base64.getUrlDecoder().decode(parts[1]);
        return objectMapper.readTree(new String(decoded, StandardCharsets.UTF_8));
    }
}
