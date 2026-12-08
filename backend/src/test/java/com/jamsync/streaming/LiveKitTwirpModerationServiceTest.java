package com.jamsync.streaming;

import com.jamsync.config.LiveKitConfig;
import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.streaming.livekit.LiveKitTokenService;
import com.jamsync.streaming.livekit.LiveKitTwirpModerationService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Flow;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(OutputCaptureExtension.class)
class LiveKitTwirpModerationServiceTest {

    private static final String TEST_API_KEY = "APIsuperSecretKeyId999";
    private static final String TEST_API_SECRET = "prod-livekit-secret-key-must-never-appear-in-logs-12345";

    private ObjectMapper objectMapper;
    private SimpleMeterRegistry meterRegistry;
    private JamSyncMetrics metrics;
    private HttpClient httpClient;
    private LiveKitTwirpModerationService moderationService;

    @BeforeEach
    void setUp() {
        objectMapper = new ObjectMapper();
        meterRegistry = new SimpleMeterRegistry();
        metrics = new JamSyncMetrics(meterRegistry);
        httpClient = mock(HttpClient.class);

        LiveKitConfig.LiveKitProperties props = new LiveKitConfig.LiveKitProperties(
                "wss://jamsync-prod.livekit.cloud/",
                "wss://jamsync-prod.livekit.cloud/",
                TEST_API_KEY,
                TEST_API_SECRET,
                14400L
        );
        LiveKitTokenService tokenService = new LiveKitTokenService(props, objectMapper);
        moderationService = new LiveKitTwirpModerationService(
                props,
                tokenService,
                objectMapper,
                httpClient,
                metrics,
                3,
                0L
        );
    }

    @Test
    void removeParticipantCallsTwirpRemoveEndpointWithServerAdminToken() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        stubHttpClient(captured, 200, "{}");

        LiveKitRoomModerationService.LiveKitSyncResult result =
                moderationService.removeParticipant(" jam-abc123 ", "participant-42");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.APPLIED, result.status());
        assertEquals(1, result.attempts());
        assertEquals(1, captured.size());

        CapturedRequest req = captured.getFirst();
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/RemoveParticipant"), req.uri());
        JsonNode body = objectMapper.readTree(req.body());
        assertEquals("JAM-ABC123", body.get("room").asString());
        assertEquals("participant-42", body.get("identity").asString());

        Map<String, Object> jwtClaims = decodeJwtClaims(req.authHeader());
        assertEquals(TEST_API_KEY, jwtClaims.get("iss"));
        @SuppressWarnings("unchecked")
        Map<String, Object> video = (Map<String, Object>) jwtClaims.get("video");
        assertEquals(true, video.get("roomAdmin"));
        assertEquals("JAM-ABC123", video.get("room"));
        assertEquals(1.0, meterRegistry.counter("jamsync.livekit.moderation", "operation", "remove_participant", "outcome", "applied").count());
    }

    @Test
    void demoteCoHostUpdatesParticipantPermissionsToListenerOnly() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        stubHttpClient(captured, 200, "{}");

        LiveKitRoomModerationService.LiveKitSyncResult result =
                moderationService.demoteParticipantToListener("jam-room1", "cohost-9");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.APPLIED, result.status());
        assertEquals(1, captured.size());

        CapturedRequest req = captured.getFirst();
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/UpdateParticipant"), req.uri());
        JsonNode body = objectMapper.readTree(req.body());
        assertEquals("JAM-ROOM1", body.get("room").asString());
        assertEquals("cohost-9", body.get("identity").asString());
        assertEquals("{\"role\":\"LISTENER\"}", body.get("metadata").asString());
        assertFalse(body.at("/permission/can_publish").asBoolean());
        assertTrue(body.at("/permission/can_subscribe").asBoolean());
        assertTrue(body.at("/permission/can_publish_data").asBoolean());
        assertEquals(0, body.at("/permission/can_publish_sources").size());
    }

    @Test
    void demotionFallsBackToRemoveParticipantWhenUpdateParticipantFails() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        AtomicInteger callIndex = new AtomicInteger(0);
        when(httpClient.send(any(HttpRequest.class), any())).thenAnswer(inv -> {
            HttpRequest req = inv.getArgument(0);
            captured.add(new CapturedRequest(req.uri(), req.headers().firstValue("Authorization").orElse(""), readBody(req)));
            int idx = callIndex.getAndIncrement();
            // First 3 attempts are UpdateParticipant returning 500; 4th is fallback RemoveParticipant returning 200
            if (idx < 3) {
                return fakeResponse(req, 500, "{\"code\":\"internal\",\"msg\":\"err\"}");
            }
            return fakeResponse(req, 200, "{}");
        });

        LiveKitRoomModerationService.LiveKitSyncResult result =
                moderationService.demoteParticipantToListener("JAM-FALLBACK", "cohost-7");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.APPLIED, result.status());
        assertEquals(4, captured.size());
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/UpdateParticipant"), captured.get(0).uri());
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/RemoveParticipant"), captured.get(3).uri());
        assertEquals(1.0, meterRegistry.counter("jamsync.livekit.moderation", "operation", "demote_fallback_remove", "outcome", "applied").count());
    }

    @Test
    void deleteRoomCallsTwirpDeleteRoomWithRoomCreateGrant() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        stubHttpClient(captured, 200, "{}");

        LiveKitRoomModerationService.LiveKitSyncResult result = moderationService.deleteRoom("jam-end01");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.APPLIED, result.status());
        assertEquals(1, captured.size());
        CapturedRequest req = captured.getFirst();
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/DeleteRoom"), req.uri());

        Map<String, Object> jwtClaims = decodeJwtClaims(req.authHeader());
        @SuppressWarnings("unchecked")
        Map<String, Object> video = (Map<String, Object>) jwtClaims.get("video");
        assertEquals(true, video.get("roomAdmin"));
        assertEquals(true, video.get("roomCreate"));
        assertEquals("JAM-END01", video.get("room"));
    }

    @Test
    void alreadyAbsentParticipantOrRoomIsHandledIdempotentlyWithoutRetries() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        stubHttpClient(captured, 404, "{\"code\":\"not_found\",\"msg\":\"participant does not exist\"}");

        LiveKitRoomModerationService.LiveKitSyncResult kickResult =
                moderationService.removeParticipant("JAM-IDEM1", "gone-user");
        LiveKitRoomModerationService.LiveKitSyncResult deleteResult =
                moderationService.deleteRoom("JAM-IDEM1");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.ALREADY_ABSENT, kickResult.status());
        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.ALREADY_ABSENT, deleteResult.status());
        assertTrue(kickResult.isSyncedOrAbsent());
        assertTrue(deleteResult.isSyncedOrAbsent());
        assertEquals(2, captured.size());
    }

    @Test
    void demotingNotYetConnectedCoHostTriggersRemoveParticipantRevocationCutoffSafely() throws Exception {
        List<CapturedRequest> captured = new ArrayList<>();
        stubHttpClient(captured, 404, "{\"code\":\"not_found\",\"msg\":\"participant does not exist\"}");

        LiveKitRoomModerationService.LiveKitSyncResult result =
                moderationService.demoteParticipantToListener("JAM-UNREDEEMED", "cohost-offline");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.ALREADY_ABSENT, result.status());
        assertEquals(2, captured.size());
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/UpdateParticipant"), captured.get(0).uri());
        assertEquals(URI.create("https://jamsync-prod.livekit.cloud/twirp/livekit.RoomService/RemoveParticipant"), captured.get(1).uri());
    }

    @Test
    void transientFailureRetriesAndReportsFailedExplicitlyWithoutLeakingSecrets(CapturedOutput output) throws Exception {
        when(httpClient.send(any(HttpRequest.class), any()))
                .thenThrow(new IOException("LiveKit connection refused"));

        LiveKitRoomModerationService.LiveKitSyncResult result =
                moderationService.removeParticipant("JAM-FAIL1", "p-123");

        assertEquals(LiveKitRoomModerationService.LiveKitSyncStatus.FAILED, result.status());
        assertFalse(result.isSyncedOrAbsent());
        assertEquals(3, result.attempts());
        assertEquals("IOException", result.failureReason());
        assertEquals(1.0, meterRegistry.counter("jamsync.livekit.moderation", "operation", "remove_participant", "outcome", "failed").count());

        String logs = output.getAll();
        assertFalse(logs.contains(TEST_API_KEY));
        assertFalse(logs.contains(TEST_API_SECRET));
        assertFalse(logs.contains("Bearer "));
    }

    private void stubHttpClient(List<CapturedRequest> captured, int statusCode, String body) throws Exception {
        when(httpClient.send(any(HttpRequest.class), any())).thenAnswer(inv -> {
            HttpRequest req = inv.getArgument(0);
            captured.add(new CapturedRequest(req.uri(), req.headers().firstValue("Authorization").orElse(""), readBody(req)));
            return fakeResponse(req, statusCode, body);
        });
    }

    @SuppressWarnings("unchecked")
    private static HttpResponse<String> fakeResponse(HttpRequest req, int statusCode, String body) {
        HttpResponse<String> response = mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(statusCode);
        when(response.body()).thenReturn(body);
        when(response.request()).thenReturn(req);
        return response;
    }

    private Map<String, Object> decodeJwtClaims(String authHeader) {
        assertTrue(authHeader.startsWith("Bearer "));
        String jwt = authHeader.substring("Bearer ".length());
        String[] parts = jwt.split("\\.");
        byte[] payload = Base64.getUrlDecoder().decode(parts[1]);
        return objectMapper.readValue(payload, new TypeReference<>() {});
    }

    private static String readBody(HttpRequest request) {
        return request.bodyPublisher()
                .map(publisher -> {
                    StringBuilder sb = new StringBuilder();
                    publisher.subscribe(new Flow.Subscriber<>() {
                        @Override
                        public void onSubscribe(Flow.Subscription subscription) {
                            subscription.request(Long.MAX_VALUE);
                        }

                        @Override
                        public void onNext(ByteBuffer item) {
                            byte[] bytes = new byte[item.remaining()];
                            item.get(bytes);
                            sb.append(new String(bytes));
                        }

                        @Override
                        public void onError(Throwable throwable) {
                        }

                        @Override
                        public void onComplete() {
                        }
                    });
                    return sb.toString();
                })
                .orElse("");
    }

    private record CapturedRequest(URI uri, String authHeader, String body) {
    }
}
