package com.jamsync.streaming.livekit;

import com.jamsync.config.LiveKitConfig;
import com.jamsync.participant.entity.ParticipantRole;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Component
public class LiveKitTokenService {

    private static final Logger log = LoggerFactory.getLogger(LiveKitTokenService.class);
    private static final String HMAC_ALGORITHM = "HmacSHA256";
    private static final Base64.Encoder URL_ENCODER = Base64.getUrlEncoder().withoutPadding();

    private final LiveKitConfig.LiveKitProperties properties;
    private final ObjectMapper objectMapper;

    public LiveKitTokenService(LiveKitConfig.LiveKitProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
    }

    public IssuedLiveKitToken createAccessToken(
            String roomName,
            String identity,
            String displayName,
            ParticipantRole role
    ) {
        if (properties.apiKey() == null || properties.apiKey().isBlank()
                || properties.apiSecret() == null || properties.apiSecret().length() < 32) {
            log.error("LiveKit credentials misconfigured while issuing token for room={} role={}", roomName, role);
            throw new IllegalStateException("LiveKit server credentials are not properly configured");
        }

        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(properties.tokenTtlSeconds());
        boolean canPublish = role == ParticipantRole.HOST || role == ParticipantRole.CO_HOST;
        boolean roomAdmin = role == ParticipantRole.HOST;

        Map<String, Object> videoGrant = new LinkedHashMap<>();
        videoGrant.put("roomJoin", true);
        videoGrant.put("room", roomName);
        videoGrant.put("canPublish", canPublish);
        if (canPublish) {
            videoGrant.put("canPublishSources", List.of("microphone", "screen_share_audio"));
        }
        videoGrant.put("canSubscribe", true);
        videoGrant.put("canPublishData", true);
        videoGrant.put("roomAdmin", roomAdmin);

        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", properties.apiKey());
        claims.put("sub", identity);
        claims.put("jti", UUID.randomUUID().toString());
        claims.put("nbf", now.getEpochSecond());
        claims.put("exp", expiresAt.getEpochSecond());
        claims.put("name", displayName);
        claims.put("metadata", serializeMetadata(role));
        claims.put("video", videoGrant);

        String jwt = sign(claims, roomName, identity, role);
        log.info("Issued LiveKit access token room={} identity={} role={} canPublish={} expiresAt={}",
                roomName, identity, role, canPublish, expiresAt);
        return new IssuedLiveKitToken(jwt, expiresAt, canPublish, true);
    }

    /**
     * Generates a short-lived server-to-server JWT for invoking LiveKit RoomService Twirp APIs.
     */
    public String createServerApiToken(String roomName, boolean allowRoomCreate) {
        if (properties.apiKey() == null || properties.apiKey().isBlank()
                || properties.apiSecret() == null || properties.apiSecret().length() < 32) {
            throw new IllegalStateException("LiveKit server credentials are not properly configured");
        }

        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(60);

        Map<String, Object> videoGrant = new LinkedHashMap<>();
        videoGrant.put("roomAdmin", true);
        videoGrant.put("room", roomName);
        if (allowRoomCreate) {
            videoGrant.put("roomCreate", true);
        }

        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("iss", properties.apiKey());
        claims.put("sub", "jamsync-backend");
        claims.put("jti", UUID.randomUUID().toString());
        claims.put("nbf", now.getEpochSecond());
        claims.put("exp", expiresAt.getEpochSecond());
        claims.put("video", videoGrant);

        return sign(claims, roomName, "server-api", ParticipantRole.HOST);
    }

    private String serializeMetadata(ParticipantRole role) {
        try {
            return objectMapper.writeValueAsString(Map.of("role", role.name()));
        } catch (Exception ex) {
            return "{\"role\":\"" + role.name() + "\"}";
        }
    }

    private String sign(Map<String, Object> claims, String roomName, String identity, ParticipantRole role) {
        try {
            Map<String, Object> header = Map.of("alg", "HS256", "typ", "JWT");
            String encodedHeader = URL_ENCODER.encodeToString(objectMapper.writeValueAsBytes(header));
            String encodedPayload = URL_ENCODER.encodeToString(objectMapper.writeValueAsBytes(claims));
            String signingInput = encodedHeader + "." + encodedPayload;

            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(properties.apiSecret().getBytes(StandardCharsets.UTF_8), HMAC_ALGORITHM));
            byte[] signature = mac.doFinal(signingInput.getBytes(StandardCharsets.UTF_8));
            return signingInput + "." + URL_ENCODER.encodeToString(signature);
        } catch (Exception ex) {
            log.error("Failed to sign LiveKit access token room={} identity={} role={} errorType={}",
                    roomName, identity, role, ex.getClass().getSimpleName());
            throw new IllegalStateException("Failed to generate LiveKit access token", ex);
        }
    }

    public record IssuedLiveKitToken(String jwt, Instant expiresAt, boolean canPublish, boolean canSubscribe) {
    }
}
