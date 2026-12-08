package com.jamsync.streaming.livekit;

import com.jamsync.streaming.livekit.LiveKitModerationOutboxStore.ClaimedOutboxTask;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService.LiveKitSyncResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.UUID;

/**
 * Reconciles durable LiveKit moderation outbox entries outside any database transaction,
 * supporting both immediate post-commit dispatch and periodic crash/restart recovery.
 */
@Component
public class LiveKitModerationOutboxWorker {

    private static final Logger log = LoggerFactory.getLogger(LiveKitModerationOutboxWorker.class);

    private final LiveKitModerationOutboxStore outboxStore;
    private final LiveKitRoomModerationService moderationService;
    private final String workerId;
    private final int batchSize;
    private final boolean schedulerEnabled;

    @Autowired
    public LiveKitModerationOutboxWorker(
            LiveKitModerationOutboxStore outboxStore,
            LiveKitRoomModerationService moderationService,
            @Value("${jamsync.livekit.outbox.batch-size:20}") int batchSize,
            @Value("${jamsync.livekit.outbox.scheduler-enabled:true}") boolean schedulerEnabled
    ) {
        this(outboxStore, moderationService, "lk-worker-" + UUID.randomUUID().toString().substring(0, 8), batchSize, schedulerEnabled);
    }

    public LiveKitModerationOutboxWorker(
            LiveKitModerationOutboxStore outboxStore,
            LiveKitRoomModerationService moderationService,
            String workerId,
            int batchSize,
            boolean schedulerEnabled
    ) {
        this.outboxStore = outboxStore;
        this.moderationService = moderationService;
        this.workerId = workerId;
        this.batchSize = Math.max(1, batchSize);
        this.schedulerEnabled = schedulerEnabled;
    }

    @Scheduled(fixedDelayString = "${jamsync.livekit.outbox.poll-interval-ms:5000}")
    public void scheduledReconcile() {
        if (!schedulerEnabled) {
            return;
        }
        processDueEntries();
    }

    public int processDueEntries() {
        int processed = 0;
        while (true) {
            List<ClaimedOutboxTask> batch = outboxStore.claimDueEntries(workerId, batchSize);
            if (batch.isEmpty()) {
                return processed;
            }
            for (ClaimedOutboxTask task : batch) {
                executeAndRecord(task);
                processed++;
            }
            if (batch.size() < batchSize) {
                return processed;
            }
        }
    }

    public void dispatchEntryById(UUID entryId) {
        outboxStore.claimEntryById(entryId, workerId).ifPresent(this::executeAndRecord);
    }

    private void executeAndRecord(ClaimedOutboxTask task) {
        LiveKitSyncResult result;
        try {
            result = switch (task.operationType()) {
                case REMOVE_PARTICIPANT ->
                        moderationService.removeParticipant(task.roomCode(), task.participantIdentity());
                case DEMOTE_CO_HOST ->
                        moderationService.demoteParticipantToListener(task.roomCode(), task.participantIdentity());
                case DELETE_ROOM ->
                        moderationService.deleteRoom(task.roomCode());
            };
        } catch (RuntimeException ex) {
            log.error("Unexpected failure dispatching LiveKit outbox task id={} op={} roomCode={} errorType={}",
                    task.id(), task.operationType(), task.roomCode(), ex.getClass().getSimpleName());
            result = LiveKitSyncResult.failed(1, ex.getClass().getSimpleName());
        }
        outboxStore.recordOutcome(task.id(), workerId, result);
    }
}
