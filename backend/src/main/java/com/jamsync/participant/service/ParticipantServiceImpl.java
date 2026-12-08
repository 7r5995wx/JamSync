package com.jamsync.participant.service;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.auth.dto.GuestTokenRequest;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.service.AuthService;
import com.jamsync.common.exception.BadRequestException;
import com.jamsync.common.exception.ConflictException;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.InvalidRoomStateException;
import com.jamsync.common.exception.ResourceNotFoundException;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.observability.ObservabilityContext;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.dto.ParticipantResponse;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomInvitation;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.mapper.RoomMapper;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
import com.jamsync.room.service.RoomAccessPolicy;
import com.jamsync.streaming.livekit.LiveKitModerationDispatcher;
import com.jamsync.streaming.livekit.LiveKitRoomModerationService;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

@Service
public class ParticipantServiceImpl implements ParticipantService {

    private static final Logger log = LoggerFactory.getLogger(ParticipantServiceImpl.class);

    private final ListeningRoomRepository roomRepository;
    private final RoomInvitationRepository invitationRepository;
    private final RoomParticipantRepository participantRepository;
    private final UserRepository userRepository;
    private final AuthService authService;
    private final RoomMapper roomMapper;
    private final RoomPresenceStore presenceStore;
    private final RoomEventPublisher eventPublisher;
    private final LiveKitModerationDispatcher moderationDispatcher;
    private JamSyncMetrics metrics;

    public ParticipantServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            AuthService authService,
            RoomMapper roomMapper,
            RoomPresenceStore presenceStore,
            RoomEventPublisher eventPublisher
    ) {
        this(
                roomRepository,
                invitationRepository,
                participantRepository,
                userRepository,
                authService,
                roomMapper,
                presenceStore,
                eventPublisher,
                LiveKitModerationDispatcher.direct(LiveKitRoomModerationService.NO_OP)
        );
    }

    public ParticipantServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            AuthService authService,
            RoomMapper roomMapper,
            RoomPresenceStore presenceStore,
            RoomEventPublisher eventPublisher,
            LiveKitRoomModerationService liveKitModerationService
    ) {
        this(
                roomRepository,
                invitationRepository,
                participantRepository,
                userRepository,
                authService,
                roomMapper,
                presenceStore,
                eventPublisher,
                LiveKitModerationDispatcher.direct(liveKitModerationService)
        );
    }

    @Autowired
    public ParticipantServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            AuthService authService,
            RoomMapper roomMapper,
            RoomPresenceStore presenceStore,
            RoomEventPublisher eventPublisher,
            LiveKitModerationDispatcher moderationDispatcher
    ) {
        this.roomRepository = roomRepository;
        this.invitationRepository = invitationRepository;
        this.participantRepository = participantRepository;
        this.userRepository = userRepository;
        this.authService = authService;
        this.roomMapper = roomMapper;
        this.presenceStore = presenceStore;
        this.eventPublisher = eventPublisher;
        this.moderationDispatcher = moderationDispatcher != null
                ? moderationDispatcher
                : LiveKitModerationDispatcher.direct(LiveKitRoomModerationService.NO_OP);
    }

    @Autowired(required = false)
    public void setMetrics(JamSyncMetrics metrics) {
        this.metrics = metrics;
    }

    @Override
    @Transactional
    public JoinRoomResponse joinRoom(JoinRoomRequest request, JamSyncUserPrincipal principal) {
        boolean joinedViaInvitation = request.invitationToken() != null && !request.invitationToken().isBlank();
        ListeningRoom room = resolveTargetRoomForUpdate(request);
        ObservabilityContext.setRoomCode(room.getRoomCode());
        if (room.getStatus() == RoomStatus.ENDED) {
            recordJoinFailure("ended");
            throw new InvalidRoomStateException("This listening party has already ended");
        }

        UUID existingUserId = (principal != null && !principal.guest()) ? principal.userId() : null;
        String existingGuestId = (principal != null && principal.guest()) ? principal.guestSessionId() : null;
        Optional<RoomParticipant> existingActive = RoomAccessPolicy.findActiveParticipant(participantRepository, room.getId(), principal);

        if (room.getVisibility() == RoomVisibility.PRIVATE && !joinedViaInvitation) {
            boolean isHostOrAdmin = RoomAccessPolicy.isRoomHost(room, principal) || RoomAccessPolicy.isAdmin(principal);
            if (!isHostOrAdmin && existingActive.isEmpty()) {
                recordJoinFailure("private_forbidden");
                log.warn("Blocked unauthorized private room join by roomCode roomCode={} authenticated={}",
                        room.getRoomCode(), principal != null);
                throw new ForbiddenException("This room is private. A valid invitation link is required to join.");
            }
        }

        AuthResponse generatedGuestAuth = null;
        UUID userId = existingUserId;
        String guestSessionId = existingGuestId;
        String resolvedDisplayName;

        if (principal == null) {
            if (request.displayName() == null || request.displayName().isBlank()) {
                throw new BadRequestException("DISPLAY_NAME_REQUIRED", "Display name is required to join as a guest");
            }
            generatedGuestAuth = authService.createGuestSession(new GuestTokenRequest(request.displayName().trim()));
            guestSessionId = generatedGuestAuth.guestSessionId();
            resolvedDisplayName = generatedGuestAuth.displayName();
        } else {
            resolvedDisplayName = resolveDisplayName(request.displayName(), principal.username());
        }

        if (existingActive.isPresent()) {
            RoomParticipant existing = existingActive.get();
            ConnectionStatus previousStatus = existing.getConnectionStatus();
            existing.setDisplayName(resolvedDisplayName);
            existing.setConnectionStatus(ConnectionStatus.CONNECTED);
            RoomParticipant saved = participantRepository.save(existing);
            presenceStore.markParticipantOnline(room.getId(), saved.getId(), saved.getDisplayName());

            log.info("Participant reconnected roomCode={} participantId={} role={} prevStatus={}",
                    room.getRoomCode(), saved.getId(), saved.getRole(), previousStatus);

            if (saved.getRole() == ParticipantRole.HOST && previousStatus != ConnectionStatus.CONNECTED) {
                eventPublisher.publish(room.getRoomCode(), RoomEventType.HOST_CONNECTION_CHANGED, saved.getDisplayName(), Map.of(
                        "participantId", saved.getId().toString(),
                        "connectionStatus", ConnectionStatus.CONNECTED.name()
                ));
            }
            return buildJoinResponse(room, saved, generatedGuestAuth);
        }

        boolean wasKicked = userId != null
                ? participantRepository.existsByRoomIdAndUserIdAndConnectionStatus(room.getId(), userId, ConnectionStatus.KICKED)
                : participantRepository.existsByRoomIdAndGuestSessionIdAndConnectionStatus(room.getId(), guestSessionId, ConnectionStatus.KICKED);
        if (wasKicked) {
            recordJoinFailure("kicked");
            log.warn("Blocked kicked participant from rejoining roomCode={} guest={}", room.getRoomCode(), userId == null);
            throw new ForbiddenException("You have been removed from this listening room");
        }

        if (room.isLocked() && (userId == null || !room.getHostId().equals(userId))) {
            recordJoinFailure("locked");
            log.info("Blocked join to locked roomCode={}", room.getRoomCode());
            throw new ForbiddenException("This room is currently locked by the host");
        }

        long activeCount = participantRepository.countByRoomIdAndLeftAtIsNull(room.getId());
        if (activeCount >= room.getMaxParticipants()) {
            recordJoinFailure("full");
            log.info("Blocked join to full roomCode={} activeCount={} max={}",
                    room.getRoomCode(), activeCount, room.getMaxParticipants());
            throw new ConflictException("ROOM_FULL", "This listening room has reached its maximum participant limit");
        }

        ParticipantRole role = (userId != null && room.getHostId().equals(userId))
                ? ParticipantRole.HOST
                : ParticipantRole.LISTENER;

        RoomParticipant newParticipant = RoomParticipant.builder()
                .roomId(room.getId())
                .userId(userId)
                .guestSessionId(guestSessionId)
                .displayName(resolvedDisplayName)
                .role(role)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        RoomParticipant saved = participantRepository.save(newParticipant);
        presenceStore.markParticipantOnline(room.getId(), saved.getId(), saved.getDisplayName());

        log.info("Participant joined roomCode={} participantId={} role={} guest={}",
                room.getRoomCode(), saved.getId(), saved.getRole(), saved.isGuest());

        eventPublisher.publish(room.getRoomCode(), RoomEventType.PARTICIPANT_JOINED, saved.getDisplayName(), Map.of(
                "participant", roomMapper.toParticipantResponse(saved)
        ));

        return buildJoinResponse(room, saved, generatedGuestAuth);
    }

    @Override
    @Transactional
    public void leaveRoom(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = roomRepository.findByRoomCodeIgnoreCase(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found"));

        RoomParticipant participant = findActiveParticipant(room.getId(), principal)
                .orElseThrow(() -> new ResourceNotFoundException("You are not an active participant in this room"));

        participant.setLeftAt(Instant.now());
        participant.setConnectionStatus(ConnectionStatus.LEFT);
        participantRepository.save(participant);
        presenceStore.markParticipantOffline(room.getId(), participant.getId());

        // Clear orphaned broadcast state if the leaving participant was actively broadcasting
        presenceStore.getBroadcastState(room.getId())
                .filter(state -> state.broadcasting() && participant.getId().equals(state.broadcasterParticipantId()))
                .ifPresent(state -> {
                    presenceStore.clearBroadcastState(room.getId());
                    recordAutoStopBroadcast();
                    log.info("Cleared active broadcast on participant leave roomCode={} participantId={}",
                            room.getRoomCode(), participant.getId());
                    eventPublisher.publish(room.getRoomCode(), RoomEventType.BROADCAST_STOPPED, participant.getDisplayName(), Map.of(
                            "broadcasting", false,
                            "broadcasterParticipantId", participant.getId().toString(),
                            "broadcasterName", participant.getDisplayName(),
                            "reason", "BROADCASTER_LEFT"
                    ));
                });

        log.info("Participant left roomCode={} participantId={} role={}",
                room.getRoomCode(), participant.getId(), participant.getRole());

        eventPublisher.publish(room.getRoomCode(), RoomEventType.PARTICIPANT_LEFT, participant.getDisplayName(), Map.of(
                "participantId", participant.getId().toString(),
                "displayName", participant.getDisplayName()
        ));
    }

    @Override
    @Transactional(readOnly = true)
    public List<ParticipantResponse> getActiveParticipants(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = roomRepository.findByRoomCodeIgnoreCase(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found"));

        if (room.getVisibility() == RoomVisibility.PRIVATE && !hasAccess(room, principal)) {
            throw new ForbiddenException("Access denied to private room participants");
        }

        return participantRepository.findByRoomIdAndLeftAtIsNullOrderByJoinedAtAsc(room.getId()).stream()
                .map(roomMapper::toParticipantResponse)
                .toList();
    }

    @Override
    @Transactional
    public void removeParticipant(String roomCode, UUID participantId, JamSyncUserPrincipal principal) {
        ListeningRoom room = roomRepository.findByRoomCodeForUpdate(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found"));

        requireHostOrAdmin(room, principal);

        Optional<RoomParticipant> activeTarget = participantRepository.findByIdAndRoomIdAndLeftAtIsNull(participantId, room.getId());
        if (activeTarget.isEmpty()) {
            RoomParticipant existingTarget = participantRepository.findByIdAndRoomId(participantId, room.getId())
                    .orElseThrow(() -> new ResourceNotFoundException("Participant not found in room"));
            if (existingTarget.getRole() == ParticipantRole.HOST) {
                throw new BadRequestException("CANNOT_REMOVE_HOST", "The host cannot be removed. Transfer host privileges or end the party instead.");
            }
            presenceStore.markParticipantOffline(room.getId(), existingTarget.getId());
            moderationDispatcher.enqueueRemoveParticipant(room.getRoomCode(), existingTarget.getId().toString());
            log.info("Idempotent remove for already removed participant roomCode={} targetParticipantId={} actor={}",
                    room.getRoomCode(), existingTarget.getId(), principal.username());
            return;
        }

        RoomParticipant target = activeTarget.get();
        if (target.getRole() == ParticipantRole.HOST) {
            throw new BadRequestException("CANNOT_REMOVE_HOST", "The host cannot be removed. Transfer host privileges or end the party instead.");
        }

        target.setLeftAt(Instant.now());
        target.setConnectionStatus(ConnectionStatus.KICKED);
        participantRepository.save(target);
        presenceStore.markParticipantOffline(room.getId(), target.getId());

        presenceStore.getBroadcastState(room.getId())
                .filter(state -> state.broadcasting() && target.getId().equals(state.broadcasterParticipantId()))
                .ifPresent(state -> {
                    presenceStore.clearBroadcastState(room.getId());
                    recordAutoStopBroadcast();
                    eventPublisher.publish(room.getRoomCode(), RoomEventType.BROADCAST_STOPPED, principal.username(), Map.of(
                            "broadcasting", false,
                            "broadcasterParticipantId", target.getId().toString(),
                            "broadcasterName", target.getDisplayName(),
                            "reason", "BROADCASTER_REMOVED"
                    ));
                });

        log.info("Participant removed roomCode={} targetParticipantId={} actor={}",
                room.getRoomCode(), target.getId(), principal.username());

        eventPublisher.publish(room.getRoomCode(), RoomEventType.PARTICIPANT_REMOVED, principal.username(), Map.of(
                "participantId", target.getId().toString(),
                "userId", target.getUserId() != null ? target.getUserId().toString() : "",
                "guestSessionId", target.getGuestSessionId() != null ? target.getGuestSessionId() : "",
                "displayName", target.getDisplayName()
        ));

        moderationDispatcher.enqueueRemoveParticipant(room.getRoomCode(), target.getId().toString());
    }

    @Override
    @Transactional
    public ParticipantResponse updateParticipantRole(
            String roomCode,
            UUID participantId,
            ParticipantRole newRole,
            JamSyncUserPrincipal principal
    ) {
        if (newRole == ParticipantRole.HOST) {
            throw new BadRequestException("USE_TRANSFER_HOST", "Use the transfer-host endpoint to assign a new host");
        }

        ListeningRoom room = roomRepository.findByRoomCodeForUpdate(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found"));

        requireHostOrAdmin(room, principal);

        RoomParticipant target = participantRepository.findByIdAndRoomIdAndLeftAtIsNull(participantId, room.getId())
                .orElseThrow(() -> new ResourceNotFoundException("Participant not found in room"));

        if (target.getRole() == ParticipantRole.HOST) {
            throw new BadRequestException("CANNOT_DEMOTE_HOST", "Transfer host privileges before changing the host's role");
        }
        if (newRole == ParticipantRole.CO_HOST && target.isGuest()) {
            throw new BadRequestException("GUEST_CANNOT_BE_COHOST", "Guest participants cannot be promoted to co-host");
        }

        ParticipantRole previousRole = target.getRole();
        target.setRole(newRole);
        RoomParticipant saved = participantRepository.save(target);

        if (newRole == ParticipantRole.LISTENER) {
            presenceStore.getBroadcastState(room.getId())
                    .filter(state -> state.broadcasting() && saved.getId().equals(state.broadcasterParticipantId()))
                    .ifPresent(state -> {
                        presenceStore.clearBroadcastState(room.getId());
                        recordAutoStopBroadcast();
                        log.info("Cleared active broadcast on co-host demotion roomCode={} participantId={}",
                                room.getRoomCode(), saved.getId());
                        eventPublisher.publish(room.getRoomCode(), RoomEventType.BROADCAST_STOPPED, principal.username(), Map.of(
                                "broadcasting", false,
                                "broadcasterParticipantId", saved.getId().toString(),
                                "broadcasterName", saved.getDisplayName(),
                                "reason", "BROADCASTER_DEMOTED"
                        ));
                    });
        }

        log.info("Participant role updated roomCode={} participantId={} newRole={}",
                room.getRoomCode(), saved.getId(), newRole);

        eventPublisher.publish(room.getRoomCode(), RoomEventType.PARTICIPANT_ROLE_UPDATED, principal.username(), Map.of(
                "participantId", saved.getId().toString(),
                "displayName", saved.getDisplayName(),
                "role", saved.getRole().name()
        ));

        if (previousRole == ParticipantRole.CO_HOST && newRole == ParticipantRole.LISTENER) {
            moderationDispatcher.enqueueDemoteCoHost(room.getRoomCode(), saved.getId().toString());
        }

        return roomMapper.toParticipantResponse(saved);
    }

    @Override
    @Transactional
    public ParticipantResponse updateConnectionStatus(
            String roomCode,
            ConnectionStatus status,
            JamSyncUserPrincipal principal
    ) {
        if (status == ConnectionStatus.LEFT || status == ConnectionStatus.KICKED) {
            throw new BadRequestException("INVALID_CONNECTION_STATUS", "Use leave or remove endpoints for terminal participant states");
        }

        ListeningRoom room = roomRepository.findByRoomCodeIgnoreCase(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found"));

        RoomParticipant participant = findActiveParticipant(room.getId(), principal)
                .orElseThrow(() -> new ResourceNotFoundException("You are not an active participant in this room"));

        if (participant.getConnectionStatus() == status) {
            return roomMapper.toParticipantResponse(participant);
        }

        participant.setConnectionStatus(status);
        RoomParticipant saved = participantRepository.save(participant);

        if (status == ConnectionStatus.DISCONNECTED) {
            presenceStore.markParticipantOffline(room.getId(), saved.getId());
            presenceStore.getBroadcastState(room.getId())
                    .filter(state -> state.broadcasting() && saved.getId().equals(state.broadcasterParticipantId()))
                    .ifPresent(state -> {
                        presenceStore.clearBroadcastState(room.getId());
                        recordAutoStopBroadcast();
                        log.info("Cleared active broadcast on broadcaster disconnect roomCode={} participantId={}",
                                room.getRoomCode(), saved.getId());
                        eventPublisher.publish(room.getRoomCode(), RoomEventType.BROADCAST_STOPPED, saved.getDisplayName(), Map.of(
                                "broadcasting", false,
                                "broadcasterParticipantId", saved.getId().toString(),
                                "broadcasterName", saved.getDisplayName(),
                                "reason", "BROADCASTER_DISCONNECTED"
                        ));
                    });
        } else {
            presenceStore.markParticipantOnline(room.getId(), saved.getId(), saved.getDisplayName());
        }

        if (saved.getRole() == ParticipantRole.HOST || saved.getRole() == ParticipantRole.CO_HOST) {
            log.info("Broadcaster connection status changed roomCode={} participantId={} status={}",
                    room.getRoomCode(), saved.getId(), status);
            eventPublisher.publish(room.getRoomCode(), RoomEventType.HOST_CONNECTION_CHANGED, saved.getDisplayName(), Map.of(
                    "participantId", saved.getId().toString(),
                    "connectionStatus", status.name()
            ));
        }

        return roomMapper.toParticipantResponse(saved);
    }

    private ListeningRoom resolveTargetRoomForUpdate(JoinRoomRequest request) {
        if (request.invitationToken() != null && !request.invitationToken().isBlank()) {
            RoomInvitation invitation = invitationRepository.findByInvitationToken(request.invitationToken().trim())
                    .orElseThrow(() -> {
                        recordJoinFailure("invalid_invitation");
                        return new ResourceNotFoundException("Invalid invitation link");
                    });
            if (invitation.getExpiresAt().isBefore(Instant.now())) {
                recordJoinFailure("invalid_invitation");
                throw new BadRequestException("INVITATION_EXPIRED", "This invitation link has expired");
            }
            ListeningRoom invitedRoom = roomRepository.findByIdForUpdate(invitation.getRoomId())
                    .orElseThrow(() -> {
                        recordJoinFailure("not_found");
                        return new ResourceNotFoundException("Listening room not found");
                    });
            if (request.roomCode() != null && !request.roomCode().isBlank()
                    && !invitedRoom.getRoomCode().equalsIgnoreCase(request.roomCode().trim())) {
                recordJoinFailure("invalid_invitation");
                throw new BadRequestException("INVITATION_ROOM_MISMATCH", "Invitation link does not match the specified room");
            }
            return invitedRoom;
        }

        if (request.roomCode() != null && !request.roomCode().isBlank()) {
            return roomRepository.findByRoomCodeForUpdate(request.roomCode().trim())
                    .orElseThrow(() -> {
                        recordJoinFailure("not_found");
                        return new ResourceNotFoundException("Listening room not found: " + request.roomCode());
                    });
        }

        recordJoinFailure("other");
        throw new BadRequestException("ROOM_IDENTIFIER_REQUIRED", "Provide either a roomCode or an invitationToken");
    }

    private void recordJoinFailure(String reason) {
        if (metrics != null) {
            metrics.recordRoomJoinFailure(reason);
        }
    }

    private void recordAutoStopBroadcast() {
        if (metrics != null) {
            metrics.recordBroadcastStop("auto_stop");
        }
    }

    private Optional<RoomParticipant> findActiveParticipant(UUID roomId, JamSyncUserPrincipal principal) {
        return RoomAccessPolicy.findActiveParticipant(participantRepository, roomId, principal);
    }

    private boolean hasAccess(ListeningRoom room, JamSyncUserPrincipal principal) {
        return RoomAccessPolicy.hasRoomAccess(participantRepository, room, principal);
    }

    private void requireHostOrAdmin(ListeningRoom room, JamSyncUserPrincipal principal) {
        if (principal == null || principal.guest() || principal.userId() == null) {
            throw new ForbiddenException("Only the room host can perform this operation");
        }
        if (!room.getHostId().equals(principal.userId()) && principal.role() != UserRole.ADMIN) {
            throw new ForbiddenException("Only the room host can perform this operation");
        }
    }

    private String resolveDisplayName(String requested, String fallback) {
        if (requested != null && !requested.isBlank()) {
            return requested.trim();
        }
        return fallback;
    }

    private JoinRoomResponse buildJoinResponse(ListeningRoom room, RoomParticipant participant, AuthResponse guestAuth) {
        List<RoomParticipant> activeParticipants = participantRepository.findByRoomIdAndLeftAtIsNullOrderByJoinedAtAsc(room.getId());
        String hostUsername = userRepository.findById(room.getHostId()).map(User::getUsername).orElse("Host");
        RoomDetailResponse detail = roomMapper.toRoomDetailResponse(
                room, hostUsername, activeParticipants, presenceStore.getBroadcastState(room.getId()));
        return new JoinRoomResponse(detail, roomMapper.toParticipantResponse(participant), guestAuth);
    }
}
