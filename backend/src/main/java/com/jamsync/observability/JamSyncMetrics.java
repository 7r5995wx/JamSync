package com.jamsync.observability;

import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Central Micrometer registry wrapper for JamSync business, WebSocket, LiveKit,
 * database, and Redis operational metrics using strictly bounded tags.
 */
@Component
public class JamSyncMetrics {

    private static final List<RoomStatus> ACTIVE_ROOM_STATUSES = List.of(RoomStatus.CREATED, RoomStatus.ACTIVE);

    private final MeterRegistry registry;
    private final ListeningRoomRepository roomRepository;
    private final RoomParticipantRepository participantRepository;

    private final AtomicLong activeBroadcasts = new AtomicLong(0);
    private final AtomicLong activeWebSocketSessions = new AtomicLong(0);
    private final AtomicInteger redisUp = new AtomicInteger(1);
    private final AtomicLong lastKnownActiveRooms = new AtomicLong(0);
    private final AtomicLong lastKnownActiveParticipants = new AtomicLong(0);

    public JamSyncMetrics(MeterRegistry registry) {
        this(registry, (ListeningRoomRepository) null, (RoomParticipantRepository) null);
    }

    @Autowired
    public JamSyncMetrics(
            MeterRegistry registry,
            ObjectProvider<ListeningRoomRepository> roomRepositoryProvider,
            ObjectProvider<RoomParticipantRepository> participantRepositoryProvider
    ) {
        this(
                registry,
                roomRepositoryProvider != null ? roomRepositoryProvider.getIfAvailable() : null,
                participantRepositoryProvider != null ? participantRepositoryProvider.getIfAvailable() : null
        );
    }

    public JamSyncMetrics(
            MeterRegistry registry,
            ListeningRoomRepository roomRepository,
            RoomParticipantRepository participantRepository
    ) {
        this.registry = registry;
        this.roomRepository = roomRepository;
        this.participantRepository = participantRepository;

        Gauge.builder("jamsync.rooms.active", this, JamSyncMetrics::sampleActiveRooms)
                .description("Number of non-ended listening rooms (CREATED or ACTIVE)")
                .register(registry);

        Gauge.builder("jamsync.participants.active", this, JamSyncMetrics::sampleActiveParticipants)
                .description("Number of active participants currently in rooms")
                .register(registry);

        Gauge.builder("jamsync.broadcasts.active", activeBroadcasts, AtomicLong::doubleValue)
                .description("Number of currently active room audio broadcasts")
                .register(registry);

        Gauge.builder("jamsync.websocket.connections.active", activeWebSocketSessions, AtomicLong::doubleValue)
                .description("Number of active STOMP WebSocket sessions")
                .register(registry);

        Gauge.builder("jamsync.redis.up", redisUp, AtomicInteger::doubleValue)
                .description("Latest observed Redis reachability (1=up, 0=down)")
                .register(registry);
    }

    private double sampleActiveRooms() {
        if (roomRepository == null) {
            return lastKnownActiveRooms.get();
        }
        try {
            long count = roomRepository.countByStatusIn(ACTIVE_ROOM_STATUSES);
            lastKnownActiveRooms.set(count);
            return count;
        } catch (RuntimeException ex) {
            recordDbFailure("rooms_gauge");
            return lastKnownActiveRooms.get();
        }
    }

    private double sampleActiveParticipants() {
        if (participantRepository == null) {
            return lastKnownActiveParticipants.get();
        }
        try {
            long count = participantRepository.countByLeftAtIsNull();
            lastKnownActiveParticipants.set(count);
            return count;
        } catch (RuntimeException ex) {
            recordDbFailure("participants_gauge");
            return lastKnownActiveParticipants.get();
        }
    }

    public void recordHttpError(int status) {
        String family = status >= 500 ? "5xx" : "4xx";
        Counter.builder("jamsync.http.errors")
                .description("HTTP error responses returned by API")
                .tag("status_family", family)
                .register(registry)
                .increment();
    }

    public void recordInvalidCorrelationId() {
        Counter.builder("jamsync.correlation.invalid")
                .description("Rejected externally supplied invalid correlation/request ID headers")
                .register(registry)
                .increment();
    }

    public void recordDbFailure(String operation) {
        Counter.builder("jamsync.db.failures")
                .description("Database query or persistence failures")
                .tag("operation", boundTag(operation))
                .register(registry)
                .increment();
    }

    public void recordRedisOperation(String operation, boolean success) {
        redisUp.set(success ? 1 : 0);
        Counter.builder("jamsync.redis.operations")
                .description("Redis store operations by operation and outcome")
                .tag("operation", boundTag(operation))
                .tag("outcome", success ? "success" : "failure")
                .register(registry)
                .increment();
    }

    public void setRedisUp(boolean up) {
        redisUp.set(up ? 1 : 0);
    }

    public void recordRoomCreated(RoomVisibility visibility) {
        Counter.builder("jamsync.rooms.created")
                .description("Listening rooms created")
                .tag("visibility", visibility != null ? visibility.name() : "UNKNOWN")
                .register(registry)
                .increment();
    }

    public void recordRoomEnded(String reason) {
        Counter.builder("jamsync.rooms.ended")
                .description("Listening rooms transitioned to ENDED")
                .tag("reason", boundTag(reason))
                .register(registry)
                .increment();
    }

    public void recordRoomJoinFailure(String reason) {
        Counter.builder("jamsync.rooms.join.failures")
                .description("Failed attempts to join a listening room")
                .tag("reason", boundTag(reason))
                .register(registry)
                .increment();
    }

    public void recordBroadcastStart() {
        activeBroadcasts.incrementAndGet();
        Counter.builder("jamsync.broadcasts.events")
                .description("Audio sharing start and stop lifecycle events")
                .tag("action", "start")
                .register(registry)
                .increment();
    }

    public void recordBroadcastStop(String action) {
        activeBroadcasts.updateAndGet((curr) -> Math.max(0L, curr - 1L));
        Counter.builder("jamsync.broadcasts.events")
                .description("Audio sharing start and stop lifecycle events")
                .tag("action", boundTag(action))
                .register(registry)
                .increment();
    }

    public void recordLiveKitToken(ParticipantRole role, boolean success, long durationNanos) {
        String roleTag = role != null ? role.name() : "UNKNOWN";
        Counter.builder("jamsync.livekit.tokens")
                .description("LiveKit token issuance outcomes")
                .tag("role", roleTag)
                .tag("outcome", success ? "success" : "failure")
                .register(registry)
                .increment();
        Timer.builder("jamsync.livekit.token.duration")
                .description("LiveKit access token issuance latency")
                .tag("role", roleTag)
                .register(registry)
                .record(durationNanos, TimeUnit.NANOSECONDS);
    }

    public void recordLiveKitModeration(String operation, String outcome) {
        Counter.builder("jamsync.livekit.moderation")
                .description("LiveKit server-side moderation and room cleanup outcomes")
                .tag("operation", boundTag(operation))
                .tag("outcome", boundTag(outcome))
                .register(registry)
                .increment();
    }

    public void recordLiveKitOutboxOutcome(String operation, String outcome) {
        Counter.builder("jamsync.livekit.outbox")
                .description("Durable LiveKit moderation outbox outcomes")
                .tag("operation", boundTag(operation))
                .tag("outcome", boundTag(outcome))
                .register(registry)
                .increment();
    }

    public void recordWebSocketConnected() {
        activeWebSocketSessions.incrementAndGet();
        Counter.builder("jamsync.websocket.connections")
                .description("WebSocket STOMP session lifecycle events")
                .tag("event", "connected")
                .register(registry)
                .increment();
    }

    public void recordWebSocketDisconnected() {
        activeWebSocketSessions.updateAndGet((curr) -> Math.max(0L, curr - 1L));
        Counter.builder("jamsync.websocket.connections")
                .description("WebSocket STOMP session lifecycle events")
                .tag("event", "disconnected")
                .register(registry)
                .increment();
    }

    public void recordWebSocketAuthFailure(String command, String reason) {
        Counter.builder("jamsync.websocket.auth.failures")
                .description("WebSocket STOMP authentication and authorization failures")
                .tag("command", boundTag(command))
                .tag("reason", boundTag(reason))
                .register(registry)
                .increment();
    }

    public void recordWebSocketEventPublished(boolean success) {
        Counter.builder("jamsync.websocket.events.published")
                .description("Room events published over STOMP")
                .tag("outcome", success ? "success" : "failure")
                .register(registry)
                .increment();
    }

    public void recordCleanupRun(boolean success, int removedInvitations, int closedRooms) {
        Counter.builder("jamsync.cleanup.runs")
                .description("Scheduled room and invitation cleanup executions")
                .tag("outcome", success ? "success" : "failure")
                .register(registry)
                .increment();
        if (removedInvitations > 0) {
            Counter.builder("jamsync.cleanup.invitations.removed")
                    .description("Expired room invitations deleted by scheduler")
                    .register(registry)
                    .increment(removedInvitations);
        }
        if (closedRooms > 0) {
            Counter.builder("jamsync.cleanup.rooms.closed")
                    .description("Stale CREATED rooms closed by scheduler")
                    .register(registry)
                    .increment(closedRooms);
        }
    }

    private static String boundTag(String raw) {
        if (raw == null || raw.isBlank()) {
            return "unknown";
        }
        return raw.length() <= 40 ? raw : raw.substring(0, 40);
    }
}
