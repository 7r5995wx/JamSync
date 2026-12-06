package com.jamsync.observability;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.LoggingEvent;
import com.jamsync.config.LiveKitConfig;
import com.jamsync.streaming.livekit.LiveKitHealthIndicator;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.boot.health.contributor.Health;
import org.springframework.boot.health.contributor.Status;
import org.springframework.messaging.Message;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class StructuredLoggingAndHealthTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void structuredLogFormatterProducesValidJsonWithMdcAndRedactsSecrets() {
        MockEnvironment env = new MockEnvironment()
                .withProperty("spring.application.name", "jamsync-backend");
        env.setActiveProfiles("prod");
        JamSyncStructuredLogFormatter formatter = new JamSyncStructuredLogFormatter(env);

        LoggerContext context = (LoggerContext) org.slf4j.LoggerFactory.getILoggerFactory();
        Logger logger = context.getLogger("com.jamsync.test.Logger");

        RuntimeException ex = new RuntimeException(
                "Failed with Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig12345678 and \"password\":\"topsecret\"");
        LoggingEvent event = new LoggingEvent(
                Logger.FQCN,
                logger,
                Level.ERROR,
                "Auth error token=super_secret_token\nforged_line",
                ex,
                null
        );
        event.setMDCPropertyMap(java.util.Map.of(
                ObservabilityContext.MDC_REQUEST_ID, "req-123",
                ObservabilityContext.MDC_CORRELATION_ID, "corr-456",
                ObservabilityContext.MDC_HTTP_METHOD, "POST",
                ObservabilityContext.MDC_HTTP_PATH, "/api/v1/rooms/JAM-123/broadcast",
                ObservabilityContext.MDC_HTTP_STATUS, "500",
                ObservabilityContext.MDC_DURATION_MS, "42",
                ObservabilityContext.MDC_USER_ID, "user-abc",
                ObservabilityContext.MDC_ROOM_CODE, "JAM-123"
        ));

        String line = formatter.format(event);
        assertEquals(1, line.trim().split("\n").length);

        JsonNode json = objectMapper.readTree(line);
        assertEquals("ERROR", json.get("level").asString());
        assertEquals("jamsync-backend", json.get("service").asString());
        assertEquals("prod", json.get("environment").asString());
        assertEquals("req-123", json.get("requestId").asString());
        assertEquals("corr-456", json.get("correlationId").asString());
        assertEquals("POST", json.get("httpMethod").asString());
        assertEquals(500, json.get("httpStatus").asInt());
        assertEquals(42L, json.get("durationMs").asLong());
        assertEquals("JAM-123", json.get("roomCode").asString());

        String msg = json.get("message").asString();
        assertFalse(msg.contains("super_secret_token"));
        assertFalse(msg.contains("\n"));
        assertTrue(msg.contains("[REDACTED]"));

        String exMsg = json.at("/exception/message").asString();
        assertFalse(exMsg.contains("eyJhbGci"));
        assertFalse(exMsg.contains("topsecret"));
        assertTrue(exMsg.contains("[REDACTED]"));
    }

    @Test
    void configurationAndLiveKitHealthIndicatorsDistinguishConfigAndReachability() {
        LiveKitConfig.LiveKitProperties validLk = new LiveKitConfig.LiveKitProperties(
                "ws://127.0.0.1:59999",
                "wss://livekit.example.com",
                "prod_key",
                "a-very-long-livekit-api-secret-at-least-32-chars",
                3600L
        );
        LiveKitConfig.IceProperties validIce = new LiveKitConfig.IceProperties(
                "stun:stun.l.google.com:19302", null, null, null);

        ConfigurationHealthIndicator validConfig = new ConfigurationHealthIndicator(
                "jwt-secret-must-be-at-least-32-bytes-long",
                List.of("https://jamsync.vercel.app"),
                validLk
        );
        assertEquals(Status.UP, validConfig.health().getStatus());

        ConfigurationHealthIndicator invalidConfig = new ConfigurationHealthIndicator(
                "short", List.of(), validLk);
        assertEquals(Status.DOWN, invalidConfig.health().getStatus());

        // Probe disabled -> UP on valid config
        LiveKitHealthIndicator noProbe = new LiveKitHealthIndicator(validLk, validIce, false);
        Health noProbeHealth = noProbe.health();
        assertEquals(Status.UP, noProbeHealth.getStatus());
        assertEquals(false, noProbeHealth.getDetails().get("probeEnabled"));

        // Probe enabled to closed local port -> DEGRADED rather than DOWN/restart
        LiveKitHealthIndicator degradedProbe = new LiveKitHealthIndicator(validLk, validIce, true);
        Health degradedHealth = degradedProbe.health();
        assertEquals("DEGRADED", degradedHealth.getStatus().getCode());
        assertEquals(false, degradedHealth.getDetails().get("reachable"));
    }

    @Test
    void webSocketLifecycleListenerTracksConnectAndDisconnectDiagnostics() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        JamSyncMetrics metrics = new JamSyncMetrics(registry);
        WebSocketLifecycleListener listener = new WebSocketLifecycleListener(metrics);

        StompHeaderAccessor connectAccessor = StompHeaderAccessor.create(StompCommand.CONNECTED);
        connectAccessor.setSessionId("sess-1");
        Message<byte[]> connectMsg = MessageBuilder.createMessage(new byte[0], connectAccessor.getMessageHeaders());
        listener.onSessionConnected(new SessionConnectedEvent(this, connectMsg));

        assertEquals(1.0, registry.get("jamsync.websocket.connections.active").gauge().value());
        assertEquals(1.0, registry.counter("jamsync.websocket.connections", "event", "connected").count());

        StompHeaderAccessor disconnectAccessor = StompHeaderAccessor.create(StompCommand.DISCONNECT);
        disconnectAccessor.setSessionId("sess-1");
        Message<byte[]> disconnectMsg = MessageBuilder.createMessage(new byte[0], disconnectAccessor.getMessageHeaders());
        listener.onSessionDisconnected(new SessionDisconnectEvent(this, disconnectMsg, "sess-1", CloseStatus.SERVER_ERROR));

        assertEquals(0.0, registry.get("jamsync.websocket.connections.active").gauge().value());
        assertEquals(1.0, registry.counter("jamsync.websocket.connections", "event", "disconnected").count());
    }
}
