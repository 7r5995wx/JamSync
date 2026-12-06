package com.jamsync.common.response;

import com.jamsync.observability.ObservabilityContext;

import java.time.Instant;
import java.util.Map;

public record ErrorResponse(
        boolean success,
        String errorCode,
        String message,
        String path,
        Map<String, String> fieldErrors,
        String correlationId,
        Instant timestamp
) {
    public static ErrorResponse of(String errorCode, String message, String path) {
        return new ErrorResponse(false, errorCode, message, path, null, ObservabilityContext.currentCorrelationId(), Instant.now());
    }

    public static ErrorResponse validation(String message, String path, Map<String, String> fieldErrors) {
        return new ErrorResponse(false, "VALIDATION_ERROR", message, path, fieldErrors, ObservabilityContext.currentCorrelationId(), Instant.now());
    }
}
