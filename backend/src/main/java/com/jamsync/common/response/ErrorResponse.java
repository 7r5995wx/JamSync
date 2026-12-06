package com.jamsync.common.response;

import java.time.Instant;
import java.util.Map;

public record ErrorResponse(
        boolean success,
        String errorCode,
        String message,
        String path,
        Map<String, String> fieldErrors,
        Instant timestamp
) {
    public static ErrorResponse of(String errorCode, String message, String path) {
        return new ErrorResponse(false, errorCode, message, path, null, Instant.now());
    }

    public static ErrorResponse validation(String message, String path, Map<String, String> fieldErrors) {
        return new ErrorResponse(false, "VALIDATION_ERROR", message, path, fieldErrors, Instant.now());
    }
}
