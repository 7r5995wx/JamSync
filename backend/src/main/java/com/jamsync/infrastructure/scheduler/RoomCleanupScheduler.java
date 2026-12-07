package com.jamsync.infrastructure.scheduler;

import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;

@Component
public class RoomCleanupScheduler {

    private static final Logger log = LoggerFactory.getLogger(RoomCleanupScheduler.class);

    private final ListeningRoomRepository roomRepository;
    private final RoomInvitationRepository invitationRepository;
    private final RoomParticipantRepository participantRepository;
    private final RoomPresenceStore presenceStore;
    private final JamSyncMetrics metrics;
    private final RoomEventPublisher eventPublisher;

    @Value("${jamsync.room.stale-created-room-hours:24}")
    private int staleCreatedRoomHours;

    public RoomCleanupScheduler(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            RoomPresenceStore presenceStore
    ) {
        this(roomRepository, invitationRepository, participantRepository, presenceStore, (JamSyncMetrics) null, null);
    }

    @Autowired
    public RoomCleanupScheduler(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            RoomPresenceStore presenceStore,
            ObjectProvider<JamSyncMetrics> metricsProvider,
            ObjectProvider<RoomEventPublisher> eventPublisherProvider
    ) {
        this(roomRepository, invitationRepository, participantRepository, presenceStore,
                metricsProvider != null ? metricsProvider.getIfAvailable() : null,
                eventPublisherProvider != null ? eventPublisherProvider.getIfAvailable() : null);
    }

    public RoomCleanupScheduler(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            RoomPresenceStore presenceStore,
            JamSyncMetrics metrics
    ) {
        this(roomRepository, invitationRepository, participantRepository, presenceStore, metrics, null);
    }

    public RoomCleanupScheduler(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            RoomPresenceStore presenceStore,
            JamSyncMetrics metrics,
            RoomEventPublisher eventPublisher
    ) {
        this.roomRepository = roomRepository;
        this.invitationRepository = invitationRepository;
        this.participantRepository = participantRepository;
        this.presenceStore = presenceStore;
        this.metrics = metrics;
        this.eventPublisher = eventPublisher;
    }

    @Scheduled(fixedDelayString = "PT15M")
    @Transactional
    public void cleanupExpiredResources() {
        try {
            Instant now = Instant.now();
            int deletedInvites = invitationRepository.deleteExpiredInvitations(now);

            Instant cutoff = now.minus(staleCreatedRoomHours, ChronoUnit.HOURS);
            List<UUID> staleRoomIds = roomRepository.findIdsByStatusAndCreatedAtBefore(RoomStatus.CREATED, cutoff);
            List<String> staleRoomCodes = staleRoomIds.isEmpty()
                    ? List.of()
                    : roomRepository.findRoomCodesByIds(staleRoomIds);
            int closedRooms = staleRoomIds.isEmpty()
                    ? 0
                    : roomRepository.endStaleCreatedRooms(RoomStatus.CREATED, RoomStatus.ENDED, cutoff, now);

            if (!staleRoomIds.isEmpty()) {
                participantRepository.markAllLeftByRoomIds(staleRoomIds, now, ConnectionStatus.LEFT);
                for (UUID staleRoomId : staleRoomIds) {
                    boolean wasBroadcasting = presenceStore.getBroadcastState(staleRoomId)
                            .map(RoomPresenceStore.BroadcastState::broadcasting)
                            .orElse(false);
                    presenceStore.clearRoomPresence(staleRoomId);
                    presenceStore.clearBroadcastState(staleRoomId);
                    if (metrics != null && wasBroadcasting) {
                        metrics.recordBroadcastStop("auto_stop");
                    }
                }
                if (eventPublisher != null) {
                    staleRoomCodes.forEach(eventPublisher::resetSequence);
                }
            }

            if (metrics != null) {
                metrics.recordCleanupRun(true, deletedInvites, closedRooms);
                for (int i = 0; i < closedRooms; i++) {
                    metrics.recordRoomEnded("stale_cleanup");
                }
            }

            if (deletedInvites > 0 || closedRooms > 0) {
                log.info("Cleanup completed: removed {} expired invitations, closed {} stale rooms",
                        deletedInvites, closedRooms);
            }
        } catch (RuntimeException ex) {
            if (metrics != null) {
                metrics.recordCleanupRun(false, 0, 0);
                metrics.recordDbFailure("cleanup");
            }
            log.error("Scheduled cleanup failed errorType={}", ex.getClass().getSimpleName(), ex);
            throw ex;
        }
    }
}
