package com.jamsync.observability;

import java.util.regex.Pattern;

/**
 * Redacts credentials, tokens, passwords, and control characters from log messages
 * and validates externally supplied correlation identifiers against log injection.
 */
public final class SensitiveDataRedactor {

    private static final int MAX_LOG_MESSAGE_LENGTH = 2048;
    private static final Pattern VALID_CORRELATION_ID = Pattern.compile("^[A-Za-z0-9._-]{1,64}$");
    private static final Pattern BEARER_PATTERN = Pattern.compile("(?i)(Bearer\\s+)[A-Za-z0-9._~+/=-]+");
    private static final Pattern JWT_PATTERN = Pattern.compile("eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}");
    private static final Pattern JSON_SECRET_PATTERN = Pattern.compile(
            "(?i)(\"(?:password|currentPassword|newPassword|jwtSecret|secret|apiSecret|turnCredential|turnPassword|credential|accessToken|refreshToken|invitationToken|token)\"\\s*:\\s*\")[^\"]*(\")"
    );
    private static final Pattern KV_SECRET_PATTERN = Pattern.compile(
            "(?i)((?:password|secret|apiKey|apiSecret|turnCredential|turnPassword|credential|accessToken|refreshToken|invitationToken|token|authorization)\\s*[=:]\\s*)[^\\s,;\"'}]+"
    );

    private SensitiveDataRedactor() {
    }

    public static boolean isValidCorrelationId(String candidate) {
        return candidate != null && VALID_CORRELATION_ID.matcher(candidate).matches();
    }

    public static String redact(String input) {
        if (input == null) {
            return null;
        }
        String sanitized = input
                .replace('\r', ' ')
                .replace('\n', ' ')
                .replace('\t', ' ');

        sanitized = BEARER_PATTERN.matcher(sanitized).replaceAll("$1[REDACTED]");
        sanitized = JWT_PATTERN.matcher(sanitized).replaceAll("[REDACTED_JWT]");
        sanitized = JSON_SECRET_PATTERN.matcher(sanitized).replaceAll("$1[REDACTED]$2");
        sanitized = KV_SECRET_PATTERN.matcher(sanitized).replaceAll("$1[REDACTED]");

        if (sanitized.length() > MAX_LOG_MESSAGE_LENGTH) {
            return sanitized.substring(0, MAX_LOG_MESSAGE_LENGTH) + "...[truncated]";
        }
        return sanitized;
    }
}
