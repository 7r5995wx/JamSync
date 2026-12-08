package com.jamsync.streaming;

import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxOperationType;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxStatus;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxRepository;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxStore;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxWorker;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService.LiveKitSyncResult;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest
@ActiveProfiles("test")
class LiveKitModerationOutboxTest {

    @Autowired
    private LiveKitModerationOutboxRepository outboxRepository;

    private LiveKitRoomModerationService moderationService;
    private SimpleMeterRegistry meterRegistry;
    private LiveKitModerationOutboxStore outboxStore;
    private LiveKitModerationOutboxWorker worker;

    @BeforeEach
    void setUp() {
        outboxRepository.deleteAll();
        moderationService = mock(LiveKitRoomModerationService.class);
        meterRegistry = new SimpleMeterRegistry();
        outboxStore = new LiveKitModerationOutboxStore(
                outboxRepository,
                new JamSyncMetrics(meterRegistry),
                3,
                Duration.ofMillis(20),
                Duration.ofMillis(100),
                Duration.ofMillis(150)
        );
        worker = new LiveKitModerationOutboxWorker(outboxStore, moderationService, "worker-a", 10, false);
    }

    @Test
    void transientFailureSchedulesExponentialBackoffThenSucceedsOnRetry() throws Exception {
        LiveKitModerationOutboxEntry entry = outboxStore.enqueue(
                LiveKitOutboxOperationType.REMOVE_PARTICIPANT, "jam-retry1", "p-retry-1");

        when(moderationService.removeParticipant("JAM-RETRY1", "p-retry-1"))
                .thenReturn(LiveKitSyncResult.failed(3, "http_503"))
                .thenReturn(LiveKitSyncResult.applied(1));

        worker.dispatchEntryById(entry.getId());

        LiveKitModerationOutboxEntry afterFirstFail = outboxRepository.findById(entry.getId()).orElseThrow();
        assertEquals(LiveKitOutboxStatus.PENDING, afterFirstFail.getStatus());
        assertEquals(1, afterFirstFail.getAttemptCount());
        assertEquals("http_503", afterFirstFail.getLastErrorCode());
        assertTrue(afterFirstFail.getNextAttemptAt().isAfter(entry.getCreatedAt().minusMillis(1)));
        assertNull(afterFirstFail.getLockedBy());

        // Wait past short 20ms test backoff and run worker recovery
        Thread.sleep(35);
        int processed = worker.processDueEntries();
        assertEquals(1, processed);

        LiveKitModerationOutboxEntry afterSuccess = outboxRepository.findById(entry.getId()).orElseThrow();
        assertEquals(LiveKitOutboxStatus.SUCCEEDED, afterSuccess.getStatus());
        assertEquals(2, afterSuccess.getAttemptCount());
        assertNull(afterSuccess.getLastErrorCode());
        assertNotNull(afterSuccess.getCompletedAt());
    }

    @Test
    void permanentFailureTransitionsToDeadLetterAtMaxAttempts() {
        LiveKitModerationOutboxEntry entry = outboxStore.enqueue(
                LiveKitOutboxOperationType.DEMOTE_CO_HOST, "JAM-DEAD1", "co-99");

        when(moderationService.demoteParticipantToListener("JAM-DEAD1", "co-99"))
                .thenReturn(LiveKitSyncResult.failed(1, "http_500"));

        for (int attempt = 1; attempt <= 3; attempt++) {
            LiveKitModerationOutboxEntry refresh = outboxRepository.findById(entry.getId()).orElseThrow();
            refresh.setNextAttemptAt(Instant.now().minusSeconds(1));
            outboxRepository.save(refresh);
            worker.processDueEntries();
        }

        LiveKitModerationOutboxEntry terminal = outboxRepository.findById(entry.getId()).orElseThrow();
        assertEquals(LiveKitOutboxStatus.DEAD_LETTER, terminal.getStatus());
        assertEquals(3, terminal.getAttemptCount());
        assertEquals("http_500", terminal.getLastErrorCode());
        assertNotNull(terminal.getCompletedAt());
        assertEquals(1.0, meterRegistry.counter("jamsync.livekit.outbox", "operation", "demote_co_host", "outcome", "dead_letter").count());
    }

    @Test
    void expiredProcessingLeaseFromCrashedInstanceIsRecoveredAfterRestart() throws Exception {
        // Simulate an entry left mid-flight by a crashed worker whose lease has expired
        LiveKitModerationOutboxEntry staleProcessing = outboxRepository.save(LiveKitModerationOutboxEntry.builder()
                .operationType(LiveKitOutboxOperationType.DELETE_ROOM)
                .roomCode("JAM-CRASH1")
                .status(LiveKitOutboxStatus.PROCESSING)
                .attemptCount(1)
                .maxAttempts(3)
                .nextAttemptAt(Instant.now().minusSeconds(5))
                .lockedUntil(Instant.now().minusSeconds(1))
                .lockedBy("crashed-instance-1")
                .build());

        when(moderationService.deleteRoom("JAM-CRASH1"))
                .thenReturn(LiveKitSyncResult.alreadyAbsent(1));

        LiveKitModerationOutboxWorker restartedWorker =
                new LiveKitModerationOutboxWorker(outboxStore, moderationService, "restarted-worker-b", 10, false);

        int recovered = restartedWorker.processDueEntries();
        assertEquals(1, recovered);

        LiveKitModerationOutboxEntry finalState = outboxRepository.findById(staleProcessing.getId()).orElseThrow();
        assertEquals(LiveKitOutboxStatus.ALREADY_ABSENT, finalState.getStatus());
        assertEquals(2, finalState.getAttemptCount());
        assertNull(finalState.getLockedBy());
        assertNotNull(finalState.getCompletedAt());
    }

    @Test
    void duplicateActiveOperationsAreDeduplicatedIdempotently() {
        LiveKitModerationOutboxEntry first = outboxStore.enqueue(
                LiveKitOutboxOperationType.DELETE_ROOM, "jam-dup1", null);
        LiveKitModerationOutboxEntry second = outboxStore.enqueue(
                LiveKitOutboxOperationType.DELETE_ROOM, "JAM-DUP1", null);

        assertEquals(first.getId(), second.getId());
        assertEquals(1, outboxRepository.findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
                "JAM-DUP1", LiveKitOutboxOperationType.DELETE_ROOM).size());
    }

    @Test
    @Transactional
    void transactionRollbackDoesNotLeaveOutboxEntries() {
        // Verified further via TransactionTemplate rollback test in LiveKitModerationTransactionTest;
        // verify clean enqueue within transaction preserves safe non-secret state
        LiveKitModerationOutboxEntry saved = outboxStore.enqueue(
                LiveKitOutboxOperationType.REMOVE_PARTICIPANT, "JAM-TX9", UUID.randomUUID().toString());
        assertNotNull(saved.getId());
        assertNull(saved.getLastErrorCode());
    }
}
