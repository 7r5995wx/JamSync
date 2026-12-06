package com.jamsync.config;

import com.jamsync.common.response.ErrorResponse;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Lightweight per-IP fixed-window rate limiter protecting authentication,
 * guest session minting, and invitation/join endpoints against brute-force attacks.
 */
@Component
public class RateLimitingFilter extends OncePerRequestFilter {

    private static final long WINDOW_MILLIS = 60_000L;
    private static final int MAX_TRACKED_KEYS = 10_000;

    private final ObjectMapper objectMapper;
    private final boolean enabled;
    private final int authRequestsPerMinute;
    private final int joinRequestsPerMinute;
    private final ConcurrentHashMap<String, WindowCounter> counters = new ConcurrentHashMap<>();

    public RateLimitingFilter(
            ObjectMapper objectMapper,
            @Value("${jamsync.security.rate-limit.enabled:true}") boolean enabled,
            @Value("${jamsync.security.rate-limit.auth-requests-per-minute:30}") int authRequestsPerMinute,
            @Value("${jamsync.security.rate-limit.join-requests-per-minute:60}") int joinRequestsPerMinute
    ) {
        this.objectMapper = objectMapper;
        this.enabled = enabled;
        this.authRequestsPerMinute = authRequestsPerMinute;
        this.joinRequestsPerMinute = joinRequestsPerMinute;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        if (!enabled) {
            filterChain.doFilter(request, response);
            return;
        }

        RateLimitRule rule = resolveRule(request);
        if (rule == null) {
            filterChain.doFilter(request, response);
            return;
        }

        long nowMs = Instant.now().toEpochMilli();
        evictIfNeeded(nowMs);

        String clientKey = rule.bucket() + ":" + resolveClientAddress(request);
        WindowCounter counter = counters.compute(clientKey, (ignored, existing) -> {
            if (existing == null || nowMs - existing.windowStartMs() >= WINDOW_MILLIS) {
                return new WindowCounter(nowMs, new AtomicInteger(1));
            }
            existing.count().incrementAndGet();
            return existing;
        });

        if (counter.count().get() > rule.limit()) {
            long retryAfterSeconds = Math.max(1L, (WINDOW_MILLIS - (nowMs - counter.windowStartMs())) / 1000L);
            response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
            response.setHeader("Retry-After", String.valueOf(retryAfterSeconds));
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(
                    response.getOutputStream(),
                    ErrorResponse.of(
                            "RATE_LIMIT_EXCEEDED",
                            "Too many requests. Please wait before trying again.",
                            request.getRequestURI()
                    )
            );
            return;
        }

        filterChain.doFilter(request, response);
    }

    private RateLimitRule resolveRule(HttpServletRequest request) {
        String uri = request.getRequestURI();
        String method = request.getMethod();
        if ("POST".equalsIgnoreCase(method) && (
                "/api/v1/auth/login".equals(uri)
                        || "/api/v1/auth/register".equals(uri)
                        || "/api/v1/auth/guest".equals(uri))) {
            return new RateLimitRule("auth", authRequestsPerMinute);
        }
        if (("POST".equalsIgnoreCase(method) && "/api/v1/rooms/join".equals(uri))
                || ("GET".equalsIgnoreCase(method) && uri.startsWith("/api/v1/rooms/invitations/"))) {
            return new RateLimitRule("join", joinRequestsPerMinute);
        }
        return null;
    }

    private String resolveClientAddress(HttpServletRequest request) {
        String remoteAddr = request.getRemoteAddr();
        return remoteAddr != null && !remoteAddr.isBlank() ? remoteAddr : "unknown";
    }

    private void evictIfNeeded(long nowMs) {
        if (counters.size() < MAX_TRACKED_KEYS) {
            return;
        }
        for (Map.Entry<String, WindowCounter> entry : counters.entrySet()) {
            if (nowMs - entry.getValue().windowStartMs() >= WINDOW_MILLIS) {
                counters.remove(entry.getKey(), entry.getValue());
            }
        }
    }

    private record RateLimitRule(String bucket, int limit) {
    }

    private record WindowCounter(long windowStartMs, AtomicInteger count) {
    }
}
