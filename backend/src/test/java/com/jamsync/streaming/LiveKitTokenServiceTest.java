package com.jamsync.streaming;

import com.jamsync.config.LiveKitConfig;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.streaming.livekit.LiveKitTokenService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.util.Base64;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class LiveKitTokenServiceTest {

    private LiveKitTokenService tokenService;
    private ObjectMapper objectMapper;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        LiveKitConfig.LiveKitProperties props = new LiveKitConfig.LiveKitProperties(
                "ws://localhost:7880",
                "ws://localhost:7880",
                "devkey",
                "jamsync-livekit-secret-key-min-32-chars",
                3600L
        );
        tokenService = new LiveKitTokenService(props, objectMapper);
    }

    @Test
    @SuppressWarnings("unchecked")
    void hostTokenShouldGrantPublishAndRoomAdmin() {
        LiveKitTokenService.IssuedLiveKitToken token = tokenService.createAccessToken(
                "JAM-XYZ789", "participant-1", "HostDJ", ParticipantRole.HOST
        );

        assertTrue(token.canPublish());
        assertTrue(token.canSubscribe());

        Map<String, Object> payload = decodePayload(token.jwt());
        assertEquals("devkey", payload.get("iss"));
        assertEquals("participant-1", payload.get("sub"));
        Map<String, Object> video = (Map<String, Object>) payload.get("video");
        assertEquals(true, video.get("roomJoin"));
        assertEquals("JAM-XYZ789", video.get("room"));
        assertEquals(true, video.get("canPublish"));
        assertEquals(true, video.get("canSubscribe"));
        assertEquals(true, video.get("roomAdmin"));
        assertEquals(List.of("microphone", "screen_share_audio"), video.get("canPublishSources"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void coHostTokenShouldAllowPublishWithoutRoomAdmin() {
        LiveKitTokenService.IssuedLiveKitToken token = tokenService.createAccessToken(
                "JAM-XYZ789", "participant-co", "CoHost", ParticipantRole.CO_HOST
        );

        assertTrue(token.canPublish());
        Map<String, Object> video = (Map<String, Object>) decodePayload(token.jwt()).get("video");
        assertEquals(true, video.get("canPublish"));
        assertEquals(false, video.get("roomAdmin"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void listenerTokenShouldDenyPublishAndRoomAdmin() {
        LiveKitTokenService.IssuedLiveKitToken token = tokenService.createAccessToken(
                "JAM-XYZ789", "participant-2", "Listener", ParticipantRole.LISTENER
        );

        assertFalse(token.canPublish());
        assertTrue(token.canSubscribe());

        Map<String, Object> payload = decodePayload(token.jwt());
        Map<String, Object> video = (Map<String, Object>) payload.get("video");
        assertEquals(false, video.get("canPublish"));
        assertEquals(true, video.get("canSubscribe"));
        assertEquals(false, video.get("roomAdmin"));
        assertNull(video.get("canPublishSources"));

        long nbf = ((Number) payload.get("nbf")).longValue();
        long exp = ((Number) payload.get("exp")).longValue();
        assertEquals(3600L, exp - nbf);
        assertEquals("{\"role\":\"LISTENER\"}", payload.get("metadata"));
    }

    @Test
    void shortSecretShouldFailTokenIssuanceSafely() {
        LiveKitTokenService badService = new LiveKitTokenService(
                new LiveKitConfig.LiveKitProperties("ws://localhost:7880", "ws://localhost:7880", "devkey", "short", 3600L),
                objectMapper
        );
        assertThrows(IllegalStateException.class, () ->
                badService.createAccessToken("JAM-XYZ789", "p1", "Host", ParticipantRole.HOST));
    }

    private Map<String, Object> decodePayload(String jwt) {
        String[] parts = jwt.split("\\.");
        byte[] decoded = Base64.getUrlDecoder().decode(parts[1]);
        return objectMapper.readValue(decoded, new TypeReference<>() {});
    }
}
