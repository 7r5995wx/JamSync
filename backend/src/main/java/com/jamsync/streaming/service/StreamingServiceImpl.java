package com.jamsync.streaming.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ConflictException;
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
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.streaming.dto.AudioCaptureCapabilitiesResponse;
import com.jamsync.streaming.dto.AudioSourceType;
import com.jamsync.streaming.dto.BroadcastSessionResponse;
import com.jamsync.streaming.dto.BroadcastStateRequest;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.livekit.LiveKitStreamingProvider;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class StreamingServiceImpl implements StreamingService {

    private static final Logger log = LoggerFactory.getLogger(StreamingServiceImpl.class);

    private final ListeningRoomRepository roomRepository;
    private final RoomParticipantRepository participantRepository;
    private final StreamingProvider streamingProvider;
    private final LiveKitStreamingProvider liveKitStreamingProvider;
    private final RoomPresenceStore presenceStore;
    private final RoomEventPublisher eventPublisher;
    private final List<AudioCaptureSource> audioCaptureSources;
    private JamSyncMetrics metrics;

    @Autowired(required = false)
    public void setMetrics(JamSyncMetrics metrics) {
        this.metrics = metrics;
    }

    @Override
    @Transactional(readOnly = true)
    public StreamingTokenResponse issueToken(String roomCode, JamSyncUserPrincipal principal) {
        long startNanos = System.nanoTime();
        ListeningRoom room = findRoom(roomCode);
        ObservabilityContext.setRoomCode(room.getRoomCode());
        if (room.getStatus() == RoomStatus.ENDED) {
            log.warn("Rejected LiveKit token request for ended roomCode={}", room.getRoomCode());
            if (metrics != null) {
                metrics.recordLiveKitToken(null, false, System.nanoTime() - startNanos);
            }
            throw new InvalidRoomStateException("Cannot issue a media token for an ended party");
        }

        RoomParticipant participant = requireActiveParticipant(room, principal);
        String identity = participant.getId().toString();

        try {
            StreamingTokenResponse response = streamingProvider.issueRoomToken(
                    room.getRoomCode(),
                    identity,
                    participant.getDisplayName(),
                    participant.getRole()
            );
            if (metrics != null) {
                metrics.recordLiveKitToken(participant.getRole(), true, System.nanoTime() - startNanos);
            }
            return response;
        } catch (RuntimeException ex) {
            if (metrics != null) {
                metrics.recordLiveKitToken(participant.getRole(), false, System.nanoTime() - startNanos);
            }
            log.error("Failed issuing streaming token roomCode={} participantId={} role={} errorType={}",
                    room.getRoomCode(), participant.getId(), participant.getRole(), ex.getClass().getSimpleName());
            throw ex;
        }
    }

    @Override
    @Transactional
    public BroadcastSessionResponse updateBroadcastState(
            String roomCode,
            BroadcastStateRequest request,
            JamSyncUserPrincipal principal
    ) {
        ListeningRoom room = findRoom(roomCode);
        if (room.getStatus() == RoomStatus.ENDED) {
            throw new InvalidRoomStateException("Cannot broadcast in an ended party");
        }

        RoomParticipant participant = requireActiveParticipant(room, principal);
        if (participant.getRole() != ParticipantRole.HOST && participant.getRole() != ParticipantRole.CO_HOST) {
            log.warn("Denied broadcast state update roomCode={} participantId={} role={}",
                    room.getRoomCode(), participant.getId(), participant.getRole());
            throw new ForbiddenException("Only the host or a co-host can broadcast audio");
        }

        boolean broadcasting = Boolean.TRUE.equals(request.broadcasting());
        AudioSourceType sourceType = request.sourceType() != null
                ? request.sourceType()
                : AudioSourceType.BROWSER_TAB_AUDIO;
        String sourceLabel = request.sourceLabel() != null && !request.sourceLabel().isBlank()
                ? request.sourceLabel().trim()
                : "Browser Tab Audio";

        Optional<RoomPresenceStore.BroadcastState> existingState = presenceStore.getBroadcastState(room.getId());

        if (broadcasting) {
            if (existingState.isPresent() && existingState.get().broadcasting()) {
                RoomPresenceStore.BroadcastState current = existingState.get();
                if (!participant.getId().equals(current.broadcasterParticipantId())) {
                    log.warn("Rejected concurrent broadcast roomCode={} activeBroadcaster={} challenger={}",
                            room.getRoomCode(), current.broadcasterParticipantId(), participant.getId());
                    throw new ConflictException(
                            "BROADCAST_ALREADY_ACTIVE",
                            current.broadcasterName() + " is already broadcasting audio in this room"
                    );
                }
                if (sourceType.name().equals(current.sourceType())
                        && sourceLabel.equals(current.sourceLabel())) {
                    return new BroadcastSessionResponse(
                            room.getRoomCode(),
                            true,
                            current.broadcasterParticipantId(),
                            current.broadcasterName(),
                            sourceType,
                            sourceLabel,
                            Instant.ofEpochMilli(current.updatedAtEpochMs())
                    );
                }
            }
        } else {
            if (existingState.isEmpty() || !existingState.get().broadcasting()) {
                return new BroadcastSessionResponse(
                        room.getRoomCode(), false, null, null, null, null, Instant.now()
                );
            }
            RoomPresenceStore.BroadcastState current = existingState.get();
            if (participant.getRole() != ParticipantRole.HOST
                    && !participant.getId().equals(current.broadcasterParticipantId())) {
                throw new ForbiddenException("Only the host or the active broadcaster can stop this stream");
            }
        }

        boolean wasBroadcasting = existingState.isPresent() && existingState.get().broadcasting();
        Instant now = Instant.now();
        if (broadcasting) {
            presenceStore.setBroadcastState(room.getId(), new RoomPresenceStore.BroadcastState(
                    true,
                    participant.getId(),
                    participant.getDisplayName(),
                    sourceType.name(),
                    sourceLabel,
                    now.toEpochMilli()
            ));
            if (!wasBroadcasting && metrics != null) {
                metrics.recordBroadcastStart();
            }
            log.info("Broadcast started roomCode={} participantId={} sourceType={} sourceLabel={}",
                    room.getRoomCode(), participant.getId(), sourceType, sourceLabel);
        } else {
            presenceStore.clearBroadcastState(room.getId());
            if (wasBroadcasting && metrics != null) {
                metrics.recordBroadcastStop("stop");
            }
            log.info("Broadcast stopped roomCode={} participantId={}",
                    room.getRoomCode(), participant.getId());
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("broadcasting", broadcasting);
        payload.put("broadcasterParticipantId", participant.getId().toString());
        payload.put("broadcasterName", participant.getDisplayName());
        payload.put("sourceType", sourceType.name());
        payload.put("sourceLabel", sourceLabel);

        eventPublisher.publish(
                room.getRoomCode(),
                broadcasting ? RoomEventType.BROADCAST_STARTED : RoomEventType.BROADCAST_STOPPED,
                participant.getDisplayName(),
                payload
        );

        return new BroadcastSessionResponse(
                room.getRoomCode(),
                broadcasting,
                broadcasting ? participant.getId() : null,
                broadcasting ? participant.getDisplayName() : null,
                broadcasting ? sourceType : null,
                broadcasting ? sourceLabel : null,
                now
        );
    }

    @Override
    @Transactional(readOnly = true)
    public BroadcastSessionResponse getBroadcastState(String roomCode, JamSyncUserPrincipal principal) {
        ListeningRoom room = findRoom(roomCode);
        requireActiveParticipant(room, principal);

        return presenceStore.getBroadcastState(room.getId())
                .map(state -> new BroadcastSessionResponse(
                        room.getRoomCode(),
                        state.broadcasting(),
                        state.broadcasterParticipantId(),
                        state.broadcasterName(),
                        parseSourceType(state.sourceType()),
                        state.sourceLabel(),
                        Instant.ofEpochMilli(state.updatedAtEpochMs())
                ))
                .orElse(new BroadcastSessionResponse(
                        room.getRoomCode(), false, null, null, null, null, Instant.now()
                ));
    }

    @Override
    public AudioCaptureCapabilitiesResponse getAudioCaptureCapabilities() {
        return new AudioCaptureCapabilitiesResponse(
                DefaultAudioCaptureSources.sortDescriptors(audioCaptureSources),
                "Opus Stereo (48kHz)",
                256
        );
    }

    @Override
    public List<StreamingTokenResponse.IceServerDto> getIceServers() {
        return liveKitStreamingProvider.buildIceServers();
    }

    private ListeningRoom findRoom(String roomCode) {
        return roomRepository.findByRoomCodeIgnoreCase(roomCode.trim())
                .orElseThrow(() -> new ResourceNotFoundException("Listening room not found: " + roomCode));
    }

    private RoomParticipant requireActiveParticipant(ListeningRoom room, JamSyncUserPrincipal principal) {
        if (principal == null) {
            throw new ForbiddenException("Join the room before requesting streaming access");
        }
        Optional<RoomParticipant> participantOpt;
        if (!principal.guest() && principal.userId() != null) {
            participantOpt = participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(room.getId(), principal.userId());
        } else if (principal.guestSessionId() != null) {
            participantOpt = participantRepository.findByRoomIdAndGuestSessionIdAndLeftAtIsNull(room.getId(), principal.guestSessionId());
        } else {
            throw new ForbiddenException("You must join the room before streaming");
        }

        RoomParticipant participant = participantOpt
                .orElseThrow(() -> new ForbiddenException("You must join the room before streaming"));
        if (participant.getConnectionStatus() == ConnectionStatus.KICKED
                || participant.getConnectionStatus() == ConnectionStatus.LEFT
                || participant.getLeftAt() != null) {
            throw new ForbiddenException("Removed or departed participants cannot obtain a streaming token");
        }
        return participant;
    }

    private AudioSourceType parseSourceType(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return AudioSourceType.valueOf(value);
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }
}
