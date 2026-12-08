package com.jamsync.streaming.livekit;

import com.jamsync.config.LiveKitConfig;
import com.jamsync.observability.JamSyncMetrics;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Invokes LiveKit RoomService Twirp HTTP/JSON endpoints with short-lived server JWTs,
 * bounded retries for transient errors, idempotent handling of absent rooms/participants,
 * and automatic removal fallback when co-host permission downgrades fail.
 */
@Component
public class LiveKitTwirpModerationService implements LiveKitRoomModerationService {

    private static final Logger log = LoggerFactory.getLogger(LiveKitTwirpModerationService.class);
    private static final Duration CONNECT_TIMEOUT = Duration.ofMillis(1500);
    private static final Duration REQUEST_TIMEOUT = Duration.ofMillis(2000);
    private static final String TWIRP_REMOVE_PARTICIPANT = "/twirp/livekit.RoomService/RemoveParticipant";
    private static final String TWIRP_UPDATE_PARTICIPANT = "/twirp/livekit.RoomService/UpdateParticipant";
    private static final String TWIRP_DELETE_ROOM = "/twirp/livekit.RoomService/DeleteRoom";

    private final LiveKitConfig.LiveKitProperties properties;
    private final LiveKitTokenService tokenService;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;
    private final JamSyncMetrics metrics;
    private final int maxAttempts;
    private final long retryBackoffMs;

    @Autowired
    public LiveKitTwirpModerationService(
            LiveKitConfig.LiveKitProperties properties,
            LiveKitTokenService tokenService,
            ObjectMapper objectMapper,
            ObjectProvider<JamSyncMetrics> metricsProvider,
            @Value("${jamsync.livekit.server-api-max-attempts:3}") int maxAttempts,
            @Value("${jamsync.livekit.server-api-retry-backoff-ms:100}") long retryBackoffMs
    ) {
        this(
                properties,
                tokenService,
                objectMapper,
                HttpClient.newBuilder().connectTimeout(CONNECT_TIMEOUT).build(),
                metricsProvider != null ? metricsProvider.getIfAvailable() : null,
                maxAttempts,
                retryBackoffMs
        );
    }

    public LiveKitTwirpModerationService(
            LiveKitConfig.LiveKitProperties properties,
            LiveKitTokenService tokenService,
            ObjectMapper objectMapper,
            HttpClient httpClient,
            JamSyncMetrics metrics,
            int maxAttempts,
            long retryBackoffMs
    ) {
        this.properties = properties;
        this.tokenService = tokenService;
        this.objectMapper = objectMapper;
        this.httpClient = httpClient;
        this.metrics = metrics;
        this.maxAttempts = Math.max(1, maxAttempts);
        this.retryBackoffMs = Math.max(0L, retryBackoffMs);
    }

    @Override
    public LiveKitSyncResult removeParticipant(String roomCode, String participantIdentity) {
        if (isBlank(roomCode) || isBlank(participantIdentity)) {
            recordMetric("remove_participant", "skipped");
            return LiveKitSyncResult.skipped("missing_room_or_identity");
        }
        String normalizedRoom = normalizeRoomCode(roomCode);
        String normalizedIdentity = participantIdentity.trim();

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("room", normalizedRoom);
        body.put("identity", normalizedIdentity);

        return executeTwirp("remove_participant", TWIRP_REMOVE_PARTICIPANT, normalizedRoom, false, body);
    }

    @Override
    public LiveKitSyncResult demoteParticipantToListener(String roomCode, String participantIdentity) {
        if (isBlank(roomCode) || isBlank(participantIdentity)) {
            recordMetric("update_participant", "skipped");
            return LiveKitSyncResult.skipped("missing_room_or_identity");
        }
        String normalizedRoom = normalizeRoomCode(roomCode);
        String normalizedIdentity = participantIdentity.trim();

        Map<String, Object> permission = new LinkedHashMap<>();
        permission.put("can_publish", false);
        permission.put("can_subscribe", true);
        permission.put("can_publish_data", true);
        permission.put("can_publish_sources", List.of());

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("room", normalizedRoom);
        body.put("identity", normalizedIdentity);
        body.put("metadata", "{\"role\":\"LISTENER\"}");
        body.put("permission", permission);

        LiveKitSyncResult updateResult = executeTwirp(
                "update_participant", TWIRP_UPDATE_PARTICIPANT, normalizedRoom, false, body);

        if (updateResult.status() == LiveKitSyncStatus.APPLIED) {
            return updateResult;
        }

        if (updateResult.status() == LiveKitSyncStatus.ALREADY_ABSENT) {
            // Participant has not connected (e.g., holds an unredeemed token). Trigger RemoveParticipant so LiveKit
            // Cloud records an nbf token revocation cutoff; already-absent 404 remains safe and idempotent.
            return executeTwirp(
                    "demote_unredeemed_revoke",
                    TWIRP_REMOVE_PARTICIPANT,
                    normalizedRoom,
                    false,
                    Map.of("room", normalizedRoom, "identity", normalizedIdentity)
            );
        }

        // If permission downgrade fails on LiveKit SFU, force disconnect so user must reconnect with listener token.
        log.warn("LiveKit permission downgrade failed for roomCode={} identity={} reason={}; falling back to participant removal",
                normalizedRoom, normalizedIdentity, updateResult.failureReason());

        return executeTwirp(
                "demote_fallback_remove",
                TWIRP_REMOVE_PARTICIPANT,
                normalizedRoom,
                false,
                Map.of("room", normalizedRoom, "identity", normalizedIdentity)
        );
    }

    @Override
    public LiveKitSyncResult deleteRoom(String roomCode) {
        if (isBlank(roomCode)) {
            recordMetric("delete_room", "skipped");
            return LiveKitSyncResult.skipped("missing_room");
        }
        String normalizedRoom = normalizeRoomCode(roomCode);
        return executeTwirp("delete_room", TWIRP_DELETE_ROOM, normalizedRoom, true, Map.of("room", normalizedRoom));
    }

    private LiveKitSyncResult executeTwirp(
            String operation,
            String twirpPath,
            String roomName,
            boolean allowRoomCreate,
            Map<String, Object> payload
    ) {
        String baseHttpUrl = resolveHttpBaseUrl();
        if (baseHttpUrl == null) {
            recordMetric(operation, "failed");
            log.error("LiveKit {} failed: invalid or unconfigured LiveKit URL roomCode={}", operation, roomName);
            return LiveKitSyncResult.failed(0, "invalid_livekit_url");
        }

        String bearerToken;
        String jsonBody;
        try {
            bearerToken = tokenService.createServerApiToken(roomName, allowRoomCreate);
            jsonBody = objectMapper.writeValueAsString(payload);
        } catch (RuntimeException ex) {
            recordMetric(operation, "failed");
            log.error("LiveKit {} failed before dispatch roomCode={} errorType={}",
                    operation, roomName, ex.getClass().getSimpleName());
            return LiveKitSyncResult.failed(0, "request_preparation_failed");
        }

        URI endpoint = URI.create(baseHttpUrl + twirpPath);
        String lastFailureReason = "unknown";

        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                HttpRequest request = HttpRequest.newBuilder(endpoint)
                        .timeout(REQUEST_TIMEOUT)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + bearerToken)
                        .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                        .POST(HttpRequest.BodyPublishers.ofString(jsonBody))
                        .build();

                HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
                int status = response.statusCode();

                if (status >= 200 && status < 300) {
                    recordMetric(operation, "applied");
                    log.info("LiveKit {} succeeded roomCode={} attempts={}", operation, roomName, attempt);
                    return LiveKitSyncResult.applied(attempt);
                }

                if (status == 404 || isTwirpNotFound(response.body())) {
                    recordMetric(operation, "already_absent");
                    log.debug("LiveKit {} already absent roomCode={} attempts={}", operation, roomName, attempt);
                    return LiveKitSyncResult.alreadyAbsent(attempt);
                }

                lastFailureReason = "http_" + status;
                boolean retryable = status == 429 || status >= 500;
                if (!retryable) {
                    recordMetric(operation, "failed");
                    log.error("LiveKit {} rejected by SFU roomCode={} status={} attempts={}",
                            operation, roomName, status, attempt);
                    return LiveKitSyncResult.failed(attempt, lastFailureReason);
                }
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                recordMetric(operation, "failed");
                log.error("LiveKit {} interrupted roomCode={} attempts={}", operation, roomName, attempt);
                return LiveKitSyncResult.failed(attempt, "interrupted");
            } catch (IOException | RuntimeException ex) {
                lastFailureReason = ex.getClass().getSimpleName();
            }

            if (attempt < maxAttempts && retryBackoffMs > 0) {
                try {
                    Thread.sleep(retryBackoffMs * attempt);
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    recordMetric(operation, "failed");
                    log.error("LiveKit {} retry sleep interrupted roomCode={} attempts={}", operation, roomName, attempt);
                    return LiveKitSyncResult.failed(attempt, "interrupted");
                }
            }
        }

        recordMetric(operation, "failed");
        log.error("LiveKit {} failed after retries roomCode={} attempts={} reason={}",
                operation, roomName, maxAttempts, lastFailureReason);
        return LiveKitSyncResult.failed(maxAttempts, lastFailureReason);
    }

    private String resolveHttpBaseUrl() {
        String rawUrl = !isBlank(properties.url()) ? properties.url().trim() : properties.publicUrl();
        if (isBlank(rawUrl)) {
            return null;
        }
        String normalized = rawUrl.trim().replaceAll("/+$", "");
        if (normalized.startsWith("wss://")) {
            return "https://" + normalized.substring("wss://".length());
        }
        if (normalized.startsWith("ws://")) {
            return "http://" + normalized.substring("ws://".length());
        }
        if (normalized.startsWith("https://") || normalized.startsWith("http://")) {
            return normalized;
        }
        return null;
    }

    private boolean isTwirpNotFound(String body) {
        if (isBlank(body)) {
            return false;
        }
        try {
            JsonNode node = objectMapper.readTree(body);
            JsonNode codeNode = node.get("code");
            return codeNode != null && "not_found".equalsIgnoreCase(codeNode.asString());
        } catch (Exception ignored) {
            return false;
        }
    }

    private void recordMetric(String operation, String outcome) {
        if (metrics != null) {
            metrics.recordLiveKitModeration(operation, outcome);
        }
    }

    private static String normalizeRoomCode(String roomCode) {
        return roomCode.trim().toUpperCase(Locale.ROOT);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
