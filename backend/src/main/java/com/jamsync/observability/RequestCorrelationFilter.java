package com.jamsync.observability;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Generates/validates request and correlation IDs, prevents header/log injection,
 * attaches response headers, populates MDC, and logs HTTP request outcomes cleanly.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestCorrelationFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(RequestCorrelationFilter.class);
    private static final Pattern ROOM_PATH_PATTERN = Pattern.compile("^/api/v1/(?:streaming/)?rooms/([A-Za-z0-9-]+)(?:/.*)?$");
    private static final Set<String> NON_ROOM_SEGMENTS = Set.of("PUBLIC", "MINE", "JOIN", "INVITATIONS");

    private final JamSyncMetrics metrics;

    public RequestCorrelationFilter(JamSyncMetrics metrics) {
        this.metrics = metrics;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        long startNanos = System.nanoTime();

        String rawCorrelation = request.getHeader(ObservabilityContext.CORRELATION_ID_HEADER);
        String rawRequest = request.getHeader(ObservabilityContext.REQUEST_ID_HEADER);

        boolean rejectedExternalCorrelation = rawCorrelation != null && !rawCorrelation.isBlank()
                && !SensitiveDataRedactor.isValidCorrelationId(rawCorrelation);
        boolean rejectedExternalRequest = rawRequest != null && !rawRequest.isBlank()
                && !SensitiveDataRedactor.isValidCorrelationId(rawRequest);

        String requestId = SensitiveDataRedactor.isValidCorrelationId(rawRequest)
                ? rawRequest
                : UUID.randomUUID().toString();
        String correlationId = SensitiveDataRedactor.isValidCorrelationId(rawCorrelation)
                ? rawCorrelation
                : requestId;

        String method = request.getMethod();
        String path = SensitiveDataRedactor.redact(request.getRequestURI());

        MDC.put(ObservabilityContext.MDC_REQUEST_ID, requestId);
        MDC.put(ObservabilityContext.MDC_CORRELATION_ID, correlationId);
        MDC.put(ObservabilityContext.MDC_HTTP_METHOD, method);
        MDC.put(ObservabilityContext.MDC_HTTP_PATH, path);
        extractRoomCode(request.getRequestURI());

        request.setAttribute(ObservabilityContext.REQUEST_ID_ATTRIBUTE, requestId);
        request.setAttribute(ObservabilityContext.CORRELATION_ID_ATTRIBUTE, correlationId);
        response.setHeader(ObservabilityContext.REQUEST_ID_HEADER, requestId);
        response.setHeader(ObservabilityContext.CORRELATION_ID_HEADER, correlationId);

        if (rejectedExternalCorrelation || rejectedExternalRequest) {
            metrics.recordInvalidCorrelationId();
            log.warn("Rejected invalid external correlation/request header; generated fresh IDs");
        }

        Throwable unhandledFailure = null;
        try {
            filterChain.doFilter(request, response);
        } catch (Throwable ex) {
            unhandledFailure = ex;
            throw ex;
        } finally {
            long durationMs = Math.max(0L, (System.nanoTime() - startNanos) / 1_000_000L);
            int status = unhandledFailure != null && response.getStatus() < 400
                    ? HttpServletResponse.SC_INTERNAL_SERVER_ERROR
                    : response.getStatus();

            Authentication auth = SecurityContextHolder.getContext().getAuthentication();
            if (auth != null && auth.getPrincipal() instanceof JamSyncUserPrincipal principal) {
                ObservabilityContext.setUserPrincipal(principal);
            }

            MDC.put(ObservabilityContext.MDC_HTTP_STATUS, String.valueOf(status));
            MDC.put(ObservabilityContext.MDC_DURATION_MS, String.valueOf(durationMs));

            if (status >= 400 && !path.startsWith("/actuator")) {
                metrics.recordHttpError(status);
            }

            logRequestCompletion(method, path, status, durationMs, unhandledFailure);
            ObservabilityContext.clearAll();
        }
    }

    private void extractRoomCode(String uri) {
        if (uri == null) {
            return;
        }
        Matcher matcher = ROOM_PATH_PATTERN.matcher(uri);
        if (matcher.matches()) {
            String candidate = matcher.group(1).toUpperCase();
            if (!NON_ROOM_SEGMENTS.contains(candidate)) {
                ObservabilityContext.setRoomCode(candidate);
            }
        }
    }

    private void logRequestCompletion(String method, String path, int status, long durationMs, Throwable ex) {
        if (path.startsWith("/actuator/health") && status < 400) {
            log.debug("HTTP request completed method={} path={} status={} durationMs={}", method, path, status, durationMs);
            return;
        }
        if (ex != null || status >= 500) {
            log.error("HTTP request failed method={} path={} status={} durationMs={} exceptionType={}",
                    method, path, status, durationMs, ex != null ? ex.getClass().getSimpleName() : "HTTP_5XX");
        } else if (status >= 400) {
            log.warn("HTTP request rejected method={} path={} status={} durationMs={}", method, path, status, durationMs);
        } else {
            log.info("HTTP request completed method={} path={} status={} durationMs={}", method, path, status, durationMs);
        }
    }
}
