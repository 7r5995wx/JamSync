package com.jamsync.streaming.livekit;

import com.jamsync.observability.ObservabilityContext;
import org.slf4j.LoggerFactory;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Synchronizes participant removal, permission downgrades, and room termination
 * with LiveKit Server APIs after database state changes commit.
 */
public interface LiveKitRoomModerationService {

    LiveKitRoomModerationService NO_OP = new LiveKitRoomModerationService() {
        @Override
        public LiveKitSyncResult removeParticipant(String roomCode, String participantIdentity) {
            return LiveKitSyncResult.skipped("no_op");
        }

        @Override
        public LiveKitSyncResult demoteParticipantToListener(String roomCode, String participantIdentity) {
            return LiveKitSyncResult.skipped("no_op");
        }

        @Override
        public LiveKitSyncResult deleteRoom(String roomCode) {
            return LiveKitSyncResult.skipped("no_op");
        }
    };

    /**
     * Executes LiveKit synchronization only after an active database transaction commits,
     * preventing Hikari connections from being held open during external HTTP calls and
     * preventing LiveKit side effects when a database transaction rolls back.
     */
    static void runAfterCommit(Runnable task) {
        if (TransactionSynchronizationManager.isSynchronizationActive()
                && TransactionSynchronizationManager.isActualTransactionActive()) {
            Runnable contextAwareTask = ObservabilityContext.wrapWithMdc(task);
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status != STATUS_COMMITTED) {
                        return;
                    }
                    try {
                        contextAwareTask.run();
                    } catch (RuntimeException ex) {
                        LoggerFactory.getLogger(LiveKitRoomModerationService.class)
                                .error("Unexpected error in post-commit LiveKit synchronization errorType={}",
                                        ex.getClass().getSimpleName());
                    }
                }
            });
            return;
        }
        try {
            task.run();
        } catch (RuntimeException ex) {
            LoggerFactory.getLogger(LiveKitRoomModerationService.class)
                    .error("Unexpected error in LiveKit synchronization errorType={}",
                            ex.getClass().getSimpleName());
        }
    }

    LiveKitSyncResult removeParticipant(String roomCode, String participantIdentity);

    LiveKitSyncResult demoteParticipantToListener(String roomCode, String participantIdentity);

    LiveKitSyncResult deleteRoom(String roomCode);

    enum LiveKitSyncStatus {
        APPLIED,
        ALREADY_ABSENT,
        SKIPPED,
        FAILED
    }

    record LiveKitSyncResult(LiveKitSyncStatus status, int attempts, String failureReason) {

        public boolean isSyncedOrAbsent() {
            return status == LiveKitSyncStatus.APPLIED || status == LiveKitSyncStatus.ALREADY_ABSENT;
        }

        public static LiveKitSyncResult applied(int attempts) {
            return new LiveKitSyncResult(LiveKitSyncStatus.APPLIED, attempts, null);
        }

        public static LiveKitSyncResult alreadyAbsent(int attempts) {
            return new LiveKitSyncResult(LiveKitSyncStatus.ALREADY_ABSENT, attempts, null);
        }

        public static LiveKitSyncResult skipped(String reason) {
            return new LiveKitSyncResult(LiveKitSyncStatus.SKIPPED, 0, reason);
        }

        public static LiveKitSyncResult failed(int attempts, String reason) {
            return new LiveKitSyncResult(LiveKitSyncStatus.FAILED, attempts, reason);
        }
    }
}
