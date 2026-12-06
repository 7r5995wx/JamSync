package com.jamsync.websocket.handler;

import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.observability.ObservabilityContext;
import com.jamsync.websocket.event.RoomEventMessage;
import com.jamsync.websocket.event.RoomEventType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

@Component
public class RoomEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(RoomEventPublisher.class);

    private final SimpMessagingTemplate messagingTemplate;
    private final JamSyncMetrics metrics;
    private final ConcurrentHashMap<String, AtomicLong> roomSequences = new ConcurrentHashMap<>();

    public RoomEventPublisher(SimpMessagingTemplate messagingTemplate) {
        this(messagingTemplate, (JamSyncMetrics) null);
    }

    @Autowired
    public RoomEventPublisher(
            SimpMessagingTemplate messagingTemplate,
            ObjectProvider<JamSyncMetrics> metricsProvider
    ) {
        this(messagingTemplate, metricsProvider != null ? metricsProvider.getIfAvailable() : null);
    }

    public RoomEventPublisher(SimpMessagingTemplate messagingTemplate, JamSyncMetrics metrics) {
        this.messagingTemplate = messagingTemplate;
        this.metrics = metrics;
    }

    public void publish(String roomCode, RoomEventType type, String actorName, Map<String, Object> payload) {
        String normalizedCode = roomCode.trim().toUpperCase();
        // Copy payload defensively so afterCommit emission sees a stable snapshot
        Map<String, Object> payloadSnapshot = payload != null ? Map.copyOf(payload) : Map.of();
        runAfterCommitOrNow(() -> emit(normalizedCode, type, actorName, payloadSnapshot));
    }

    public void resetSequence(String roomCode) {
        if (roomCode != null) {
            String normalizedCode = roomCode.trim().toUpperCase();
            runAfterCommitOrNow(() -> roomSequences.remove(normalizedCode));
        }
    }

    private void emit(String normalizedCode, RoomEventType type, String actorName, Map<String, Object> payload) {
        long sequence = roomSequences
                .computeIfAbsent(normalizedCode, ignored -> new AtomicLong(0))
                .incrementAndGet();
        String destination = "/topic/rooms/" + normalizedCode;

        log.debug("Publishing WebSocket event type={} roomCode={} seq={} actor={}", type, normalizedCode, sequence, actorName);
        try {
            messagingTemplate.convertAndSend(destination, RoomEventMessage.of(type, normalizedCode, actorName, payload, sequence));
            if (metrics != null) {
                metrics.recordWebSocketEventPublished(true);
            }
        } catch (RuntimeException ex) {
            if (metrics != null) {
                metrics.recordWebSocketEventPublished(false);
            }
            log.error("Failed publishing WebSocket event type={} roomCode={} seq={} errorType={}",
                    type, normalizedCode, sequence, ex.getClass().getSimpleName());
            throw ex;
        }
    }

    private void runAfterCommitOrNow(Runnable task) {
        // Wait for DB commit so clients calling GET on receipt never read uncommitted stale state
        if (TransactionSynchronizationManager.isSynchronizationActive()
                && TransactionSynchronizationManager.isActualTransactionActive()) {
            Runnable contextAwareTask = ObservabilityContext.wrapWithMdc(task);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    contextAwareTask.run();
                }
            });
            return;
        }
        task.run();
    }
}
