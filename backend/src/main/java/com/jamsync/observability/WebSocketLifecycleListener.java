package com.jamsync.observability;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.messaging.SessionConnectedEvent;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;

/**
 * Observes STOMP WebSocket session lifecycle events for active connection gauges
 * and diagnostic logging without exposing JWTs or flooding heartbeat frames.
 */
@Component
public class WebSocketLifecycleListener {

    private static final Logger log = LoggerFactory.getLogger(WebSocketLifecycleListener.class);

    private final JamSyncMetrics metrics;

    public WebSocketLifecycleListener(JamSyncMetrics metrics) {
        this.metrics = metrics;
    }

    @EventListener
    public void onSessionConnected(SessionConnectedEvent event) {
        metrics.recordWebSocketConnected();
        StompHeaderAccessor accessor = StompHeaderAccessor.wrap(event.getMessage());
        String actor = extractActor(accessor);
        log.info("WebSocket STOMP session established sessionId={} actor={}",
                SensitiveDataRedactor.redact(accessor.getSessionId()), actor);
    }

    @EventListener
    public void onSessionDisconnected(SessionDisconnectEvent event) {
        metrics.recordWebSocketDisconnected();
        StompHeaderAccessor accessor = StompHeaderAccessor.wrap(event.getMessage());
        CloseStatus closeStatus = event.getCloseStatus();
        String actor = extractActor(accessor);
        int code = closeStatus != null ? closeStatus.getCode() : -1;

        // Normal client close (1000/1001) at DEBUG; unexpected closes at WARN for diagnosis
        if (closeStatus == null || code == CloseStatus.NORMAL.getCode() || code == CloseStatus.GOING_AWAY.getCode()) {
            log.debug("WebSocket STOMP session closed sessionId={} actor={} closeCode={}",
                    SensitiveDataRedactor.redact(accessor.getSessionId()), actor, code);
        } else {
            log.warn("WebSocket STOMP unexpected disconnect sessionId={} actor={} closeCode={} reason={}",
                    SensitiveDataRedactor.redact(accessor.getSessionId()),
                    actor,
                    code,
                    SensitiveDataRedactor.redact(closeStatus.getReason()));
        }
    }

    private String extractActor(StompHeaderAccessor accessor) {
        if (accessor.getUser() instanceof UsernamePasswordAuthenticationToken auth
                && auth.getPrincipal() instanceof JamSyncUserPrincipal principal) {
            return principal.getActorKey();
        }
        return accessor.getUser() != null ? SensitiveDataRedactor.redact(accessor.getUser().getName()) : "anonymous";
    }
}
