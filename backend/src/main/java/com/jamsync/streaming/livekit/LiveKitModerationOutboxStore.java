package com.jamsync.streaming.livekit;

import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxOperationType;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxStatus;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService.LiveKitSyncResult;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService.LiveKitSyncStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * Transactional persistence boundary for the LiveKit moderation outbox.
 * Claim and outcome-update methods execute in isolated short transactions so no database
 * transaction or Hikari connection is held open during external LiveKit HTTP requests.
 */
@Component
public class LiveKitModerationOutboxStore {

    private static final Logger log = LoggerFactory.getLogger(LiveKitModerationOutboxStore.class);
    private static final List<LiveKitOutboxStatus> ACTIVE_STATUSES =
            List.of(LiveKitOutboxStatus.PENDING, LiveKitOutboxStatus.PROCESSING);

    private final LiveKitModerationOutboxRepository outboxRepository;
    private final JamSyncMetrics metrics;
    private final int defaultMaxAttempts;
    private final Duration baseRetryDelay;
    private final Duration maxRetryDelay;
    private final Duration processingLeaseDuration;

    @Autowired
    public LiveKitModerationOutboxStore(
            LiveKitModerationOutboxRepository outboxRepository,
            ObjectProvider<JamSyncMetrics> metricsProvider,
            @Value("${jamsync.livekit.outbox.max-attempts:8}") int defaultMaxAttempts,
            @Value("${jamsync.livekit.outbox.base-retry-delay-ms:5000}") long baseRetryDelayMs,
            @Value("${jamsync.livekit.outbox.max-retry-delay-ms:300000}") long maxRetryDelayMs,
            @Value("${jamsync.livekit.outbox.lease-duration-ms:30000}") long leaseDurationMs
    ) {
        this(
                outboxRepository,
                metricsProvider != null ? metricsProvider.getIfAvailable() : null,
                defaultMaxAttempts,
                Duration.ofMillis(Math.max(10L, baseRetryDelayMs)),
                Duration.ofMillis(Math.max(10L, maxRetryDelayMs)),
                Duration.ofMillis(Math.max(100L, leaseDurationMs))
        );
    }

    public LiveKitModerationOutboxStore(
            LiveKitModerationOutboxRepository outboxRepository,
            JamSyncMetrics metrics,
            int defaultMaxAttempts,
            Duration baseRetryDelay,
            Duration maxRetryDelay,
            Duration processingLeaseDuration
    ) {
        this.outboxRepository = outboxRepository;
        this.metrics = metrics;
        this.defaultMaxAttempts = Math.max(1, defaultMaxAttempts);
        this.baseRetryDelay = baseRetryDelay;
        this.maxRetryDelay = maxRetryDelay.compareTo(baseRetryDelay) < 0 ? baseRetryDelay : maxRetryDelay;
        this.processingLeaseDuration = processingLeaseDuration;
    }

    @Transactional(propagation = Propagation.REQUIRED)
    public LiveKitModerationOutboxEntry enqueue(
            LiveKitOutboxOperationType operationType,
            String roomCode,
            String participantIdentity
    ) {
        String normalizedRoom = roomCode.trim().toUpperCase(Locale.ROOT);
        String normalizedIdentity = operationType == LiveKitOutboxOperationType.DELETE_ROOM
                ? null
                : participantIdentity.trim();

        Optional<LiveKitModerationOutboxEntry> existing =
                outboxRepository.findFirstByOperationTypeAndRoomCodeAndParticipantIdentityAndStatusIn(
                        operationType, normalizedRoom, normalizedIdentity, ACTIVE_STATUSES);

        if (existing.isPresent()) {
            recordMetric(operationType, "deduplicated");
            return existing.get();
        }

        Instant now = Instant.now();
        LiveKitModerationOutboxEntry created = outboxRepository.save(LiveKitModerationOutboxEntry.builder()
                .operationType(operationType)
                .roomCode(normalizedRoom)
                .participantIdentity(normalizedIdentity)
                .status(LiveKitOutboxStatus.PENDING)
                .attemptCount(0)
                .maxAttempts(defaultMaxAttempts)
                .nextAttemptAt(now)
                .build());
        recordMetric(operationType, "enqueued");
        return created;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<ClaimedOutboxTask> claimEntryById(UUID entryId, String workerId) {
        Instant now = Instant.now();
        return outboxRepository.lockDueEntryById(entryId, now)
                .map(entry -> markProcessing(entry, workerId, now));
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public List<ClaimedOutboxTask> claimDueEntries(String workerId, int batchSize) {
        Instant now = Instant.now();
        int boundedBatchSize = Math.max(1, Math.min(batchSize, 100));
        List<LiveKitModerationOutboxEntry> due = outboxRepository.lockDueEntries(now, boundedBatchSize);
        return due.stream()
                .map(entry -> markProcessing(entry, workerId, now))
                .toList();
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordOutcome(UUID entryId, String workerId, LiveKitSyncResult result) {
        Optional<LiveKitModerationOutboxEntry> optEntry = outboxRepository.findById(entryId);
        if (optEntry.isEmpty()) {
            return;
        }
        LiveKitModerationOutboxEntry entry = optEntry.get();
        if (entry.getStatus() != LiveKitOutboxStatus.PROCESSING || !workerId.equals(entry.getLockedBy())) {
            log.debug("Skipping stale outbox outcome update id={} workerId={} currentStatus={}",
                    entryId, workerId, entry.getStatus());
            return;
        }

        Instant now = Instant.now();
        int nextAttemptCount = entry.getAttemptCount() + 1;
        entry.setAttemptCount(nextAttemptCount);
        entry.setLockedBy(null);
        entry.setLockedUntil(null);

        LiveKitSyncStatus syncStatus = result != null ? result.status() : LiveKitSyncStatus.FAILED;
        if (syncStatus == LiveKitSyncStatus.APPLIED) {
            entry.setStatus(LiveKitOutboxStatus.SUCCEEDED);
            entry.setLastErrorCode(null);
            entry.setCompletedAt(now);
            outboxRepository.save(entry);
            recordMetric(entry.getOperationType(), "succeeded");
            return;
        }

        if (syncStatus == LiveKitSyncStatus.ALREADY_ABSENT) {
            entry.setStatus(LiveKitOutboxStatus.ALREADY_ABSENT);
            entry.setLastErrorCode(null);
            entry.setCompletedAt(now);
            outboxRepository.save(entry);
            recordMetric(entry.getOperationType(), "already_absent");
            return;
        }

        String safeError = sanitizeErrorCode(result != null ? result.failureReason() : "unknown");
        entry.setLastErrorCode(safeError);

        if (syncStatus == LiveKitSyncStatus.SKIPPED || nextAttemptCount >= entry.getMaxAttempts()) {
            entry.setStatus(LiveKitOutboxStatus.DEAD_LETTER);
            entry.setCompletedAt(now);
            outboxRepository.save(entry);
            recordMetric(entry.getOperationType(), "dead_letter");
            log.error("LiveKit outbox entry moved to DEAD_LETTER id={} op={} roomCode={} attempts={} errorCode={}",
                    entry.getId(), entry.getOperationType(), entry.getRoomCode(), nextAttemptCount, safeError);
            return;
        }

        Duration retryDelay = computeBackoff(nextAttemptCount);
        entry.setStatus(LiveKitOutboxStatus.PENDING);
        entry.setNextAttemptAt(now.plus(retryDelay));
        outboxRepository.save(entry);
        recordMetric(entry.getOperationType(), "retry_scheduled");
        log.warn("LiveKit outbox retry scheduled id={} op={} roomCode={} attempt={} maxAttempts={} nextAttemptAt={} errorCode={}",
                entry.getId(), entry.getOperationType(), entry.getRoomCode(),
                nextAttemptCount, entry.getMaxAttempts(), entry.getNextAttemptAt(), safeError);
    }

    Duration computeBackoff(int attemptCount) {
        int shift = Math.min(Math.max(0, attemptCount - 1), 16);
        long multiplier = 1L << shift;
        long candidateMs;
        try {
            candidateMs = Math.multiplyExact(baseRetryDelay.toMillis(), multiplier);
        } catch (ArithmeticException overflow) {
            candidateMs = maxRetryDelay.toMillis();
        }
        return Duration.ofMillis(Math.min(candidateMs, maxRetryDelay.toMillis()));
    }

    private ClaimedOutboxTask markProcessing(LiveKitModerationOutboxEntry entry, String workerId, Instant now) {
        entry.setStatus(LiveKitOutboxStatus.PROCESSING);
        entry.setLockedBy(workerId);
        entry.setLockedUntil(now.plus(processingLeaseDuration));
        LiveKitModerationOutboxEntry saved = outboxRepository.save(entry);
        return new ClaimedOutboxTask(
                saved.getId(),
                saved.getOperationType(),
                saved.getRoomCode(),
                saved.getParticipantIdentity()
        );
    }

    private void recordMetric(LiveKitOutboxOperationType op, String outcome) {
        if (metrics != null) {
            metrics.recordLiveKitOutboxOutcome(op.name().toLowerCase(Locale.ROOT), outcome);
        }
    }

    private static String sanitizeErrorCode(String raw) {
        if (raw == null || raw.isBlank()) {
            return "unknown";
        }
        String sanitized = raw.replaceAll("[^a-zA-Z0-9_.-]", "_");
        return sanitized.length() <= 64 ? sanitized : sanitized.substring(0, 64);
    }

    public record ClaimedOutboxTask(
            UUID id,
            LiveKitOutboxOperationType operationType,
            String roomCode,
            String participantIdentity
    ) {
    }
}
