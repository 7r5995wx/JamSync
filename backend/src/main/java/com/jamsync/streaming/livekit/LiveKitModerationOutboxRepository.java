package com.jamsync.streaming.livekit;

import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxOperationType;
import com.jamsync.streaming.livekit.LiveKitModerationOutboxEntry.LiveKitOutboxStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface LiveKitModerationOutboxRepository extends JpaRepository<LiveKitModerationOutboxEntry, UUID> {

    Optional<LiveKitModerationOutboxEntry> findFirstByOperationTypeAndRoomCodeAndParticipantIdentityAndStatusIn(
            LiveKitOutboxOperationType operationType,
            String roomCode,
            String participantIdentity,
            Collection<LiveKitOutboxStatus> statuses
    );

    List<LiveKitModerationOutboxEntry> findByRoomCodeAndOperationTypeOrderByCreatedAtAsc(
            String roomCode,
            LiveKitOutboxOperationType operationType
    );

    @Query(value = """
            SELECT * FROM livekit_moderation_outbox
            WHERE (status = 'PENDING' AND next_attempt_at <= :now)
               OR (status = 'PROCESSING' AND locked_until < :now)
            ORDER BY next_attempt_at ASC, created_at ASC
            LIMIT :batchSize
            FOR UPDATE SKIP LOCKED
            """, nativeQuery = true)
    List<LiveKitModerationOutboxEntry> lockDueEntries(
            @Param("now") Instant now,
            @Param("batchSize") int batchSize
    );

    @Query(value = """
            SELECT * FROM livekit_moderation_outbox
            WHERE id = :id
              AND ((status = 'PENDING' AND next_attempt_at <= :now)
                OR (status = 'PROCESSING' AND locked_until < :now))
            FOR UPDATE SKIP LOCKED
            """, nativeQuery = true)
    Optional<LiveKitModerationOutboxEntry> lockDueEntryById(
            @Param("id") UUID id,
            @Param("now") Instant now
    );
}
