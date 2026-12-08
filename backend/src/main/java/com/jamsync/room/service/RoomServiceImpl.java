package com.jamsync.room.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.BadRequestException;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.InvalidRoomStateException;
import com.jamsync.common.exception.ResourceNotFoundException;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.observability.ObservabilityContext;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.dto.CreateInvitationRequest;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.dto.RoomInvitationResponse;
import com.jamsync.room.dto.RoomResponse;
import com.jamsync.room.dto.TransferHostRequest;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomInvitation;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.mapper.RoomMapper;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.repository.RoomInvitationRepository;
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
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
public class RoomServiceImpl implements RoomService {

    private static final Logger log = LoggerFactory.getLogger(RoomServiceImpl.class);

    private final ListeningRoomRepository roomRepository;
    private final RoomInvitationRepository invitationRepository;
    private final RoomParticipantRepository participantRepository;
    private final UserRepository userRepository;
    private final RoomLifecycleStateMachine stateMachine;
    private final RoomCodeGenerator codeGenerator;
    private final RoomMapper roomMapper;
    private final RoomPresenceStore presenceStore;
    private final RoomEventPublisher eventPublisher;
    private final LiveKitModerationDispatcher moderationDispatcher;
    private JamSyncMetrics metrics;

    public RoomServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            RoomLifecycleStateMachine stateMachine,
            RoomCodeGenerator codeGenerator,
            RoomMapper roomMapper,
            RoomPresenceStore presenceStore,
            RoomEventPublisher eventPublisher
    ) {
        this(
                roomRepository,
                invitationRepository,
                participantRepository,
                userRepository,
                stateMachine,
                codeGenerator,
                roomMapper,
                presenceStore,
                eventPublisher,
                LiveKitModerationDispatcher.direct(LiveKitRoomModerationService.NO_OP)
        );
    }

    public RoomServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            RoomLifecycleStateMachine stateMachine,
            RoomCodeGenerator codeGenerator,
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
                stateMachine,
                codeGenerator,
                roomMapper,
                presenceStore,
                eventPublisher,
                LiveKitModerationDispatcher.direct(liveKitModerationService)
        );
    }

    @Autowired
    public RoomServiceImpl(
            ListeningRoomRepository roomRepository,
            RoomInvitationRepository invitationRepository,
            RoomParticipantRepository participantRepository,
            UserRepository userRepository,
            RoomLifecycleStateMachine stateMachine,
            RoomCodeGenerator codeGenerator,
            RoomMapper roomMapper,
            RoomPresenceStore presenceStore,
            RoomEventPublisher eventPublisher,
            LiveKitModerationDispatcher moderationDispatcher
    ) {
        this.roomRepository = roomRepository;
        this.invitationRepository = invitationRepository;
        this.participantRepository = participantRepository;
        this.userRepository = userRepository;
        this.stateMachine = stateMachine;
        this.codeGenerator = codeGenerator;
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

    @Value("${jamsync.room.frontend-base-url:http://localhost:3000}")
    private String frontendBaseUrl;

    @Value("${jamsync.room.default-invitation-ttl-hours:24}")
    private int defaultInvitationTtlHours;

    @Override
    @Transactional
    public RoomDetailResponse createRoom(UUID hostUserId, CreateRoomRequest request) {
        User host = userRepository.findById(hostUserId)
                .orElseThrow(() -> new ResourceNotFoundException("Host user not found"));

        String roomCode = generateUniqueRoomCode();
        ListeningRoom room = ListeningRoom.builder()
                .roomCode(roomCode)
                .name(request.name().trim())
                .hostId(host.getId())
                .visibility(request.visibility())
                .status(RoomStatus.CREATED)
                .locked(false)
                .maxParticipants(request.resolvedMaxParticipants())
                .build();

        ListeningRoom savedRoom = roomRepository.save(room);

        RoomParticipant hostParticipant = RoomParticipant.builder()
                .roomId(savedRoom.getId())
                .userId(host.getId())
                .displayName(host.getUsername())
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();

        RoomParticipant savedParticipant = participantRepository.save(hostParticipant);
        presenceStore.markParticipantOnline(savedRoom.getId(), savedParticipant.getId(), savedParticipant.getDisplayName());
        ObservabilityContext.setRoomCode(savedRoom.getRoomCode());
        if (metrics != null) {
            metrics.recordRoomCreated(savedRoom.getVisibility());
        }
        log.info("Created listening room roomCode={} visibility={} maxParticipants={} hostId={}",
                savedRoom.getRoomCode(), savedRoom.getVisibility(), savedRoom.getMaxParticipants(), host.getId());

        return roomMapper.toRoomDetailResponse(
                savedRoom,
                host.getUsername(),
                List.of(savedParticipant),
                Optional.empty()
        );
    }

    @Override
    @Transactional(readOnly = true)
    public List<RoomResponse> listPublicRooms() {
        List<ListeningRoom> rooms = roomRepository.findByVisibilityAndStatusInOrderByCreatedAtDesc(
                RoomVisibility.PUBLIC,
                List.of(RoomStatus.CREATED, RoomStatus.ACTIVE)
        );
        return mapRoomList(rooms);
    }

    @Override
    @Transactional(readOnly = true)
    public List<RoomResponse> listHostedRooms(UUID hostUserId) {
        List<ListeningRoom> rooms = roomRepository.findByHostIdAndStatusInOrderByCreatedAtDesc(
                hostUserId,
                List.of(RoomStatus.CREATED, RoomStatus.ACTIVE)
        );
        return mapRoomList(rooms);
    }

    @Override
    @Transactional(readOnly = true)
    public RoomDetailResponse getRoomDetails(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCode(roomCode);
        if (room.getVisibility() == RoomVisibility.PRIVATE) {
            if (principal == null || !hasRoomAccess(room, principal)) {
                throw new ForbiddenException("This room is private. Join using an invitation link or room code.");
            }
        }
        return buildRoomDetail(room);
    }

    @Override
    @Transactional(readOnly = true)
    public RoomResponse resolveInvitation(String invitationToken) {
        RoomInvitation invitation = invitationRepository.findByInvitationToken(invitationToken)
                .orElseThrow(() -> new ResourceNotFoundException("Invitation not found"));
        if (invitation.getExpiresAt().isBefore(Instant.now())) {
            throw new BadRequestException("INVITATION_EXPIRED", "This invitation link has expired");
        }
        ListeningRoom room = roomRepository.findById(invitation.getRoomId())
                .orElseThrow(() -> new ResourceNotFoundException("Room not found"));
        if (room.getStatus() == RoomStatus.ENDED) {
            throw new InvalidRoomStateException("This listening party has already ended");
        }
        String hostUsername = resolveUsername(room.getHostId());
        long count = participantRepository.countByRoomIdAndLeftAtIsNull(room.getId());
        return roomMapper.toRoomResponse(room, hostUsername, count, presenceStore.getBroadcastState(room.getId()));
    }

    @Override
    @Transactional
    public RoomDetailResponse startParty(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCodeForUpdate(roomCode);
        requireHostOrAdmin(room, principal);

        stateMachine.transition(room, RoomStatus.ACTIVE);
        ListeningRoom saved = roomRepository.save(room);
        log.info("Room lifecycle transition CREATED->ACTIVE roomCode={} actor={}", saved.getRoomCode(), principal.username());

        eventPublisher.publish(saved.getRoomCode(), RoomEventType.ROOM_STARTED, principal.username(), Map.of(
                "status", saved.getStatus().name(),
                "startedAt", saved.getStartedAt().toString()
        ));
        return buildRoomDetail(saved);
    }

    @Override
    @Transactional
    public RoomDetailResponse endParty(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCodeForUpdate(roomCode);
        requireHostOrAdmin(room, principal);

        if (room.getStatus() == RoomStatus.ENDED) {
            presenceStore.clearRoomPresence(room.getId());
            presenceStore.clearBroadcastState(room.getId());
            moderationDispatcher.enqueueDeleteRoom(room.getRoomCode());
            log.info("Idempotent end-party request handled for already ended roomCode={} actor={}",
                    room.getRoomCode(), principal.username());
            return buildRoomDetail(room);
        }

        RoomStatus previousStatus = room.getStatus();
        stateMachine.transition(room, RoomStatus.ENDED);
        ListeningRoom saved = roomRepository.save(room);

        boolean wasBroadcasting = presenceStore.getBroadcastState(saved.getId())
                .map(RoomPresenceStore.BroadcastState::broadcasting)
                .orElse(false);
        participantRepository.markAllLeftByRoomId(saved.getId(), Instant.now(), ConnectionStatus.LEFT);
        presenceStore.clearRoomPresence(saved.getId());
        presenceStore.clearBroadcastState(saved.getId());
        if (metrics != null) {
            metrics.recordRoomEnded("host_ended");
            if (wasBroadcasting) {
                metrics.recordBroadcastStop("auto_stop");
            }
        }
        log.info("Room lifecycle transition {}->ENDED roomCode={} actor={}",
                previousStatus, saved.getRoomCode(), principal.username());

        eventPublisher.publish(saved.getRoomCode(), RoomEventType.ROOM_ENDED, principal.username(), Map.of(
                "status", saved.getStatus().name(),
                "endedAt", saved.getEndedAt().toString()
        ));
        eventPublisher.resetSequence(saved.getRoomCode());

        moderationDispatcher.enqueueDeleteRoom(saved.getRoomCode());
        return buildRoomDetail(saved);
    }

    @Override
    @Transactional
    public RoomDetailResponse setRoomLocked(String roomCode, boolean locked, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCodeForUpdate(roomCode);
        requireHostOrAdmin(room, principal);
        requireNotEnded(room);

        room.setLocked(locked);
        ListeningRoom saved = roomRepository.save(room);

        RoomEventType eventType = locked ? RoomEventType.ROOM_LOCKED : RoomEventType.ROOM_UNLOCKED;
        eventPublisher.publish(saved.getRoomCode(), eventType, principal.username(), Map.of("locked", locked));
        return buildRoomDetail(saved);
    }

    @Override
    @Transactional
    public RoomInvitationResponse createInvitation(String roomCode, CreateInvitationRequest request, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCode(roomCode);
        requireHostOrAdmin(room, principal);
        requireNotEnded(room);

        int ttlHours = request != null ? request.resolvedExpiresInHours(defaultInvitationTtlHours) : defaultInvitationTtlHours;
        RoomInvitation invitation = RoomInvitation.builder()
                .roomId(room.getId())
                .invitationToken(codeGenerator.generateInvitationToken())
                .createdByUserId(principal.userId())
                .expiresAt(Instant.now().plus(ttlHours, ChronoUnit.HOURS))
                .build();

        RoomInvitation saved = invitationRepository.save(invitation);
        return roomMapper.toInvitationResponse(saved, room.getRoomCode(), frontendBaseUrl);
    }

    @Override
    @Transactional
    public RoomDetailResponse transferHost(String roomCode, TransferHostRequest request, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoomByCodeForUpdate(roomCode);
        requireHostOrAdmin(room, principal);
        requireNotEnded(room);

        RoomParticipant target = participantRepository.findByIdAndRoomIdAndLeftAtIsNull(request.targetParticipantId(), room.getId())
                .orElseThrow(() -> new ResourceNotFoundException("Target participant is not active in this room"));

        if (target.isGuest() || target.getUserId() == null) {
            throw new BadRequestException("CANNOT_TRANSFER_TO_GUEST", "Host privileges can only be transferred to a registered user");
        }
        if (target.getUserId().equals(room.getHostId())) {
            throw new BadRequestException("ALREADY_HOST", "Target participant is already the host");
        }

        participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(room.getId(), room.getHostId())
                .ifPresent(currentHost -> {
                    currentHost.setRole(ParticipantRole.CO_HOST);
                    participantRepository.save(currentHost);
                });

        target.setRole(ParticipantRole.HOST);
        participantRepository.save(target);

        room.setHostId(target.getUserId());
        ListeningRoom savedRoom = roomRepository.save(room);

        eventPublisher.publish(savedRoom.getRoomCode(), RoomEventType.HOST_TRANSFERRED, principal.username(), Map.of(
                "newHostId", target.getUserId().toString(),
                "newHostParticipantId", target.getId().toString(),
                "newHostName", target.getDisplayName()
        ));

        return buildRoomDetail(savedRoom);
    }

    private List<RoomResponse> mapRoomList(List<ListeningRoom> rooms) {
        if (rooms.isEmpty()) {
            return List.of();
        }
        List<UUID> roomIds = rooms.stream().map(ListeningRoom::getId).toList();
        Map<UUID, Long> countsByRoom = participantRepository.countActiveByRoomIds(roomIds).stream()
                .collect(Collectors.toMap(row -> (UUID) row[0], row -> (Long) row[1]));

        Set<UUID> hostIds = rooms.stream().map(ListeningRoom::getHostId).collect(Collectors.toSet());
        Map<UUID, String> hostNames = userRepository.findAllById(hostIds).stream()
                .collect(Collectors.toMap(User::getId, User::getUsername));
        Map<UUID, RoomPresenceStore.BroadcastState> broadcastStates = presenceStore.getBroadcastStates(roomIds);

        return rooms.stream()
                .map(room -> roomMapper.toRoomResponse(
                        room,
                        hostNames.getOrDefault(room.getHostId(), "Host"),
                        countsByRoom.getOrDefault(room.getId(), 0L),
                        Optional.ofNullable(broadcastStates.get(room.getId()))
                ))
                .toList();
    }

    private RoomDetailResponse buildRoomDetail(ListeningRoom room) {
        List<RoomParticipant> participants = room.getStatus() == RoomStatus.ENDED
                ? Collections.emptyList()
                : participantRepository.findByRoomIdAndLeftAtIsNullOrderByJoinedAtAsc(room.getId());
        String hostUsername = resolveUsername(room.getHostId());
        return roomMapper.toRoomDetailResponse(room, hostUsername, participants, presenceStore.getBroadcastState(room.getId()));
    }

    private String resolveUsername(UUID userId) {
        return userRepository.findById(userId).map(User::getUsername).orElse("Host");
    }

    private ListeningRoom findRoomByCode(String roomCode) {
        return roomRepository.findByRoomCodeIgnoreCase(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found: " + roomCode));
    }

    private ListeningRoom findRoomByCodeForUpdate(String roomCode) {
        return roomRepository.findByRoomCodeForUpdate(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found: " + roomCode));
    }

    private void requireHostOrAdmin(ListeningRoom room, JamSyncUserPrincipal principal) {
        if (principal == null || principal.guest() || principal.userId() == null) {
            throw new ForbiddenException("Only the room host can perform this operation");
        }
        boolean isAdmin = principal.role() == UserRole.ADMIN;
        boolean isHost = room.getHostId().equals(principal.userId());
        if (!isHost && !isAdmin) {
            throw new ForbiddenException("Only the room host can perform this operation");
        }
    }

    private boolean hasRoomAccess(ListeningRoom room, JamSyncUserPrincipal principal) {
        return RoomAccessPolicy.hasRoomAccess(participantRepository, room, principal);
    }

    private void requireNotEnded(ListeningRoom room) {
        if (room.getStatus() == RoomStatus.ENDED) {
            throw new InvalidRoomStateException("Cannot modify a listening party that has already ended");
        }
    }

    private String generateUniqueRoomCode() {
        for (int attempt = 0; attempt < 10; attempt++) {
            String candidate = codeGenerator.generateRoomCode();
            if (!roomRepository.existsByRoomCodeIgnoreCase(candidate)) {
                return candidate;
            }
        }
        throw new IllegalStateException("Unable to generate a unique room code");
    }
}
