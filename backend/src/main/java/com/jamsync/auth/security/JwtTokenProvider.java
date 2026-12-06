package com.jamsync.auth.security;

import com.jamsync.auth.repository.TokenRevocationStore;
import com.jamsync.user.entity.UserRole;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Component
public class JwtTokenProvider {

    private static final String HMAC_ALGORITHM = "HmacSHA256";
    private static final Base64.Encoder URL_ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder URL_DECODER = Base64.getUrlDecoder();

    private final byte[] secretBytes;
    private final long expirationMs;
    private final long guestExpirationMs;
    private final ObjectMapper objectMapper;
    private final TokenRevocationStore tokenRevocationStore;

    public JwtTokenProvider(
            @Value("${jamsync.jwt.secret}") String secret,
            @Value("${jamsync.jwt.expiration-ms:86400000}") long expirationMs,
            @Value("${jamsync.jwt.guest-expiration-ms:21600000}") long guestExpirationMs,
            ObjectMapper objectMapper,
            TokenRevocationStore tokenRevocationStore
    ) {
        this.secretBytes = secret.getBytes(StandardCharsets.UTF_8);
        if (this.secretBytes.length < 32) {
            throw new IllegalArgumentException("jamsync.jwt.secret must be at least 32 bytes");
        }
        this.expirationMs = expirationMs;
        this.guestExpirationMs = guestExpirationMs;
        this.objectMapper = objectMapper;
        this.tokenRevocationStore = tokenRevocationStore;
    }

    public GeneratedToken generateUserToken(UUID userId, String username, UserRole role) {
        Instant now = Instant.now();
        Instant expiresAt = now.plusMillis(expirationMs);
        String jti = UUID.randomUUID().toString();

        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("sub", userId.toString());
        claims.put("username", username);
        claims.put("role", role.name());
        claims.put("guest", false);
        claims.put("jti", jti);
        claims.put("iat", now.getEpochSecond());
        claims.put("exp", expiresAt.getEpochSecond());

        return new GeneratedToken(signJwt(claims), expiresAt, jti);
    }

    public GeneratedToken generateGuestToken(String guestSessionId, String displayName) {
        Instant now = Instant.now();
        Instant expiresAt = now.plusMillis(guestExpirationMs);
        String jti = UUID.randomUUID().toString();

        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("sub", "guest:" + guestSessionId);
        claims.put("guestSessionId", guestSessionId);
        claims.put("username", displayName);
        claims.put("role", UserRole.LISTENER.name());
        claims.put("guest", true);
        claims.put("jti", jti);
        claims.put("iat", now.getEpochSecond());
        claims.put("exp", expiresAt.getEpochSecond());

        return new GeneratedToken(signJwt(claims), expiresAt, jti);
    }

    public Optional<JamSyncUserPrincipal> parseAndValidate(String token) {
        try {
            if (token == null || token.isBlank()) {
                return Optional.empty();
            }
            String[] parts = token.split("\\.");
            if (parts.length != 3) {
                return Optional.empty();
            }

            String signingInput = parts[0] + "." + parts[1];
            byte[] expectedSig = hmacSha256(signingInput);
            byte[] providedSig = URL_DECODER.decode(parts[2]);
            if (!MessageDigest.isEqual(expectedSig, providedSig)) {
                return Optional.empty();
            }

            Map<String, Object> claims = objectMapper.readValue(
                    URL_DECODER.decode(parts[1]),
                    new TypeReference<>() {}
            );

            long expSeconds = ((Number) claims.get("exp")).longValue();
            Instant expiresAt = Instant.ofEpochSecond(expSeconds);
            if (expiresAt.isBefore(Instant.now())) {
                return Optional.empty();
            }

            String jti = (String) claims.get("jti");
            if (tokenRevocationStore.isRevoked(jti)) {
                return Optional.empty();
            }

            boolean guest = Boolean.TRUE.equals(claims.get("guest"));
            String username = (String) claims.get("username");
            UserRole role = UserRole.valueOf((String) claims.get("role"));

            if (guest) {
                String guestSessionId = (String) claims.get("guestSessionId");
                return Optional.of(new JamSyncUserPrincipal(null, guestSessionId, username, role, true, jti, expiresAt));
            }

            UUID userId = UUID.fromString((String) claims.get("sub"));
            return Optional.of(new JamSyncUserPrincipal(userId, null, username, role, false, jti, expiresAt));
        } catch (Exception ex) {
            return Optional.empty();
        }
    }

    private String signJwt(Map<String, Object> claims) {
        Map<String, Object> header = Map.of("alg", "HS256", "typ", "JWT");
        String encodedHeader = URL_ENCODER.encodeToString(objectMapper.writeValueAsBytes(header));
        String encodedPayload = URL_ENCODER.encodeToString(objectMapper.writeValueAsBytes(claims));
        String signingInput = encodedHeader + "." + encodedPayload;
        String signature = URL_ENCODER.encodeToString(hmacSha256(signingInput));
        return signingInput + "." + signature;
    }

    private byte[] hmacSha256(String input) {
        try {
            Mac mac = Mac.getInstance(HMAC_ALGORITHM);
            mac.init(new SecretKeySpec(secretBytes, HMAC_ALGORITHM));
            return mac.doFinal(input.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to sign JWT", ex);
        }
    }

    public record GeneratedToken(String token, Instant expiresAt, String jti) {
    }
}
