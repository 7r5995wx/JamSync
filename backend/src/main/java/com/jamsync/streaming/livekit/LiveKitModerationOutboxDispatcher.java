package com.jamsync.streaming.livekit;

import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxOperationType;
import org.springframework.stereotype.Service;

import java.util.UUID;

/**
 * Persists LiveKit moderation commands inside the caller's PostgreSQL transaction
 * and schedules immediate post-commit execution without holding DB locks over HTTP.
 */
@Service
public class LiveKitModerationOutboxDispatcher implements LiveKitModerationDispatcher {

    private final LiveKitModerationOutboxStore outboxStore;
    private final LiveKitModerationOutboxWorker outboxWorker;

    public LiveKitModerationOutboxDispatcher(
            LiveKitModerationOutboxStore outboxStore,
            LiveKitModerationOutboxWorker outboxWorker
    ) {
        this.outboxStore = outboxStore;
        this.outboxWorker = outboxWorker;
    }

    @Override
    public void enqueueRemoveParticipant(String roomCode, String participantIdentity) {
        enqueueAndSchedule(LiveKitOutboxOperationType.REMOVE_PARTICIPANT, roomCode, participantIdentity);
    }

    @Override
    public void enqueueDemoteCoHost(String roomCode, String participantIdentity) {
        enqueueAndSchedule(LiveKitOutboxOperationType.DEMOTE_CO_HOST, roomCode, participantIdentity);
    }

    @Override
    public void enqueueDeleteRoom(String roomCode) {
        enqueueAndSchedule(LiveKitOutboxOperationType.DELETE_ROOM, roomCode, null);
    }

    private void enqueueAndSchedule(
            LiveKitOutboxOperationType operationType,
            String roomCode,
            String participantIdentity
    ) {
        LiveKitModerationOutboxEntry entry = outboxStore.enqueue(operationType, roomCode, participantIdentity);
        UUID entryId = entry.getId();
        LiveKitRoomModerationService.runAfterCommit(() -> outboxWorker.dispatchEntryById(entryId));
    }
}
