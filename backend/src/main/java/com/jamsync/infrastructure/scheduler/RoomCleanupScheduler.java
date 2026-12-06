package com.jamsync.infrastructure.scheduler;

import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Component
@RequiredArgsConstructor
public class RoomCleanupScheduler {

    private static final Logger log = LoggerFactory.getLogger(RoomCleanupScheduler.class);

    private final ListeningRoomRepository roomRepository;
    private final RoomInvitationRepository invitationRepository;

    @Value("${jamsync.room.stale-created-room-hours:24}")
    private int staleCreatedRoomHours;

    @Scheduled(fixedDelayString = "PT15M")
    @Transactional
    public void cleanupExpiredResources() {
        Instant now = Instant.now();
        int deletedInvites = invitationRepository.deleteExpiredInvitations(now);
        int closedRooms = roomRepository.endStaleCreatedRooms(
                RoomStatus.CREATED,
                RoomStatus.ENDED,
                now.minus(staleCreatedRoomHours, ChronoUnit.HOURS),
                now
        );
        if (deletedInvites > 0 || closedRooms > 0) {
            log.info("Cleanup completed: removed {} expired invitations, closed {} stale rooms", deletedInvites, closedRooms);
        }
    }
}
