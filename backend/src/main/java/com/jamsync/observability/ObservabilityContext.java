package com.jamsync.observability;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import org.slf4j.MDC;
import org.springframework.core.task.TaskDecorator;

import java.util.Map;

/**
 * Shared MDC keys and async context-propagation helpers for JamSync observability.
 */
public final class ObservabilityContext {

    public static final String REQUEST_ID_HEADER = "X-Request-Id";
    public static final String CORRELATION_ID_HEADER = "X-Correlation-Id";
    public static final String REQUEST_ID_ATTRIBUTE = "jamsync.requestId";
    public static final String CORRELATION_ID_ATTRIBUTE = "jamsync.correlationId";

    public static final String MDC_REQUEST_ID = "requestId";
    public static final String MDC_CORRELATION_ID = "correlationId";
    public static final String MDC_HTTP_METHOD = "httpMethod";
    public static final String MDC_HTTP_PATH = "httpPath";
    public static final String MDC_HTTP_STATUS = "httpStatus";
    public static final String MDC_DURATION_MS = "durationMs";
    public static final String MDC_USER_ID = "userId";
    public static final String MDC_ROOM_CODE = "roomCode";

    private ObservabilityContext() {
    }

    public static String currentCorrelationId() {
        return MDC.get(MDC_CORRELATION_ID);
    }

    public static String currentRequestId() {
        return MDC.get(MDC_REQUEST_ID);
    }

    public static void setRoomCode(String roomCode) {
        if (roomCode != null && !roomCode.isBlank()) {
            MDC.put(MDC_ROOM_CODE, SensitiveDataRedactor.redact(roomCode.trim().toUpperCase()));
        }
    }

    public static void setUserPrincipal(JamSyncUserPrincipal principal) {
        if (principal == null) {
            return;
        }
        if (!principal.guest() && principal.userId() != null) {
            MDC.put(MDC_USER_ID, principal.userId().toString());
        } else if (principal.guestSessionId() != null) {
            MDC.put(MDC_USER_ID, "guest:" + principal.guestSessionId());
        }
    }

    public static void clearAll() {
        MDC.remove(MDC_REQUEST_ID);
        MDC.remove(MDC_CORRELATION_ID);
        MDC.remove(MDC_HTTP_METHOD);
        MDC.remove(MDC_HTTP_PATH);
        MDC.remove(MDC_HTTP_STATUS);
        MDC.remove(MDC_DURATION_MS);
        MDC.remove(MDC_USER_ID);
        MDC.remove(MDC_ROOM_CODE);
    }

    public static Runnable wrapWithMdc(Runnable delegate) {
        Map<String, String> captured = MDC.getCopyOfContextMap();
        return () -> {
            Map<String, String> previous = MDC.getCopyOfContextMap();
            try {
                if (captured != null) {
                    MDC.setContextMap(captured);
                } else {
                    MDC.clear();
                }
                delegate.run();
            } finally {
                if (previous != null) {
                    MDC.setContextMap(previous);
                } else {
                    MDC.clear();
                }
            }
        };
    }

    /**
     * TaskDecorator propagating SLF4J MDC correlation keys into Spring async/scheduler threads.
     */
    public static final class MdcTaskDecorator implements TaskDecorator {
        @Override
        public Runnable decorate(Runnable runnable) {
            return wrapWithMdc(runnable);
        }
    }
}
