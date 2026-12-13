package com.jamsync.streaming;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.ConflictException;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.InvalidRoomStateException;
import com.jamsync.config.LiveKitConfig;
import com.jamsync.infrastructure.redis.InMemoryRoomPresenceStore;
import com.jamsync.infrastructure.redis.RoomPresenceStore;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.streaming.dto.AudioSourceType;
import com.jamsync.streaming.dto.BroadcastSessionResponse;
import com.jamsync.streaming.dto.BroadcastStateRequest;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.livekit.LiveKitStreamingProvider;
import com.jamsync.streaming.livekit.LiveKitTokenService;
import com.jamsync.streaming.service.StreamingServiceImpl;
import com.jamsync.user.entity.UserRole;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class StreamingServiceImplTest {

    @Mock
    private ListeningRoomRepository roomRepository;
    @Mock
    private RoomParticipantRepository participantRepository;
    @Mock
    private RoomEventPublisher eventPublisher;

    private RoomPresenceStore presenceStore;
    private StreamingServiceImpl streamingService;

    private UUID roomId;
    private UUID hostUserId;
    private UUID coHostUserId;
    private UUID listenerUserId;
    private ListeningRoom activeRoom;

    @BeforeEach
    void setUp() {
        presenceStore = new InMemoryRoomPresenceStore();
        LiveKitConfig.LiveKitProperties lkProps = new LiveKitConfig.LiveKitProperties(
                "ws://localhost:7880", "ws://localhost:7880", "devkey", "jamsync-livekit-secret-key-min-32-chars", 3600L);
        LiveKitConfig.IceProperties iceProps = new LiveKitConfig.IceProperties(
                "stun:stun.l.google.com:19302", "turn:localhost:3478", "jamsync", "secret");
        LiveKitStreamingProvider provider = new LiveKitStreamingProvider(
                new LiveKitTokenService(lkProps, new ObjectMapper()), lkProps, iceProps);

        streamingService = new StreamingServiceImpl(
                roomRepository,
                participantRepository,
                provider,
                provider,
                presenceStore,
                eventPublisher,
                List.of()
        );

        roomId = UUID.randomUUID();
        hostUserId = UUID.randomUUID();
        coHostUserId = UUID.randomUUID();
        listenerUserId = UUID.randomUUID();

        activeRoom = ListeningRoom.builder()
                .id(roomId)
                .roomCode("JAM-STREAM1")
                .name("Stream Test")
                .hostId(hostUserId)
                .visibility(RoomVisibility.PUBLIC)
                .status(RoomStatus.ACTIVE)
                .maxParticipants(25)
                .build();
    }

    @Test
    void listenerCannotStartBroadcast() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));
        RoomParticipant listener = RoomParticipant.builder()
                .id(UUID.randomUUID()).roomId(roomId).userId(listenerUserId)
                .displayName("Listener").role(ParticipantRole.LISTENER)
                .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build();
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, listenerUserId))
                .thenReturn(Optional.of(listener));

        JamSyncUserPrincipal principal = new JamSyncUserPrincipal(
                listenerUserId, null, "Listener", UserRole.LISTENER, false, "jti-1", Instant.now().plusSeconds(600));

        assertThrows(ForbiddenException.class, () -> streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(true, AudioSourceType.BROWSER_TAB_AUDIO, "YouTube"),
                principal
        ));
    }

    @Test
    void concurrentBroadcasterConflictShouldBeRejected() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));

        UUID hostPartId = UUID.randomUUID();
        RoomParticipant host = RoomParticipant.builder()
                .id(hostPartId).roomId(roomId).userId(hostUserId)
                .displayName("Host").role(ParticipantRole.HOST)
                .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build();
        RoomParticipant coHost = RoomParticipant.builder()
                .id(UUID.randomUUID()).roomId(roomId).userId(coHostUserId)
                .displayName("CoHost").role(ParticipantRole.CO_HOST)
                .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build();

        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId)).thenReturn(Optional.of(host));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, coHostUserId)).thenReturn(Optional.of(coHost));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "Host", UserRole.HOST, false, "jti-h", Instant.now().plusSeconds(600));
        JamSyncUserPrincipal coHostPrincipal = new JamSyncUserPrincipal(
                coHostUserId, null, "CoHost", UserRole.CO_HOST, false, "jti-c", Instant.now().plusSeconds(600));

        streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(true, AudioSourceType.BROWSER_SYSTEM_AUDIO, "Spotify"),
                hostPrincipal
        );

        assertThrows(ConflictException.class, () -> streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(true, AudioSourceType.BROWSER_TAB_AUDIO, "VLC"),
                coHostPrincipal
        ));
    }

    @Test
    void duplicateStartBySameHostShouldBeIdempotentWithoutDuplicateEvents() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));
        RoomParticipant host = RoomParticipant.builder()
                .id(UUID.randomUUID()).roomId(roomId).userId(hostUserId)
                .displayName("Host").role(ParticipantRole.HOST)
                .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build();
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, hostUserId)).thenReturn(Optional.of(host));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "Host", UserRole.HOST, false, "jti-h", Instant.now().plusSeconds(600));

        BroadcastStateRequest req = new BroadcastStateRequest(true, AudioSourceType.BROWSER_SYSTEM_AUDIO, "Spotify");
        BroadcastSessionResponse first = streamingService.updateBroadcastState("JAM-STREAM1", req, hostPrincipal);
        BroadcastSessionResponse second = streamingService.updateBroadcastState("JAM-STREAM1", req, hostPrincipal);

        assertTrue(first.broadcasting());
        assertTrue(second.broadcasting());
        verify(eventPublisher, times(1)).publish(eq("JAM-STREAM1"), eq(RoomEventType.BROADCAST_STARTED), eq("Host"), any());
    }

    @Test
    void endedRoomShouldRejectStreamingTokenIssuance() {
        activeRoom.setStatus(RoomStatus.ENDED);
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));

        JamSyncUserPrincipal hostPrincipal = new JamSyncUserPrincipal(
                hostUserId, null, "Host", UserRole.HOST, false, "jti-h", Instant.now().plusSeconds(600));

        assertThrows(InvalidRoomStateException.class, () ->
                streamingService.issueToken("JAM-STREAM1", hostPrincipal));
    }

    @Test
    void coHostCanStartAndHostCanStopBroadcastLifecycleCleanly() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));

        RoomParticipant coHost = RoomParticipant.builder()
                .id(UUID.randomUUID()).roomId(roomId).userId(coHostUserId)
                .displayName("CoHost").role(ParticipantRole.CO_HOST)
                .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build();
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, coHostUserId))
                .thenReturn(Optional.of(coHost));

        JamSyncUserPrincipal coHostPrincipal = new JamSyncUserPrincipal(
                coHostUserId, null, "CoHost", UserRole.LISTENER, false, "jti-c", Instant.now().plusSeconds(600));

        BroadcastSessionResponse started = streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(true, AudioSourceType.BROWSER_TAB_AUDIO, "YouTube"),
                coHostPrincipal
        );
        assertTrue(started.broadcasting());
        assertEquals(AudioSourceType.BROWSER_TAB_AUDIO, started.sourceType());
        assertTrue(presenceStore.getBroadcastState(roomId).isPresent());

        BroadcastSessionResponse stopped = streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(false, null, null),
                coHostPrincipal
        );
        assertFalse(stopped.broadcasting());
        assertTrue(presenceStore.getBroadcastState(roomId).isEmpty());
        verify(eventPublisher).publish(eq("JAM-STREAM1"), eq(RoomEventType.BROADCAST_STARTED), eq("CoHost"), any());
        verify(eventPublisher).publish(eq("JAM-STREAM1"), eq(RoomEventType.BROADCAST_STOPPED), eq("CoHost"), any());
    }

    @Test
    void nonParticipantShouldBeForbiddenFromStreamingTokenAndBroadcast() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));
        UUID outsiderId = UUID.randomUUID();
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, outsiderId))
                .thenReturn(Optional.empty());

        JamSyncUserPrincipal outsider = new JamSyncUserPrincipal(
                outsiderId, null, "Outsider", UserRole.LISTENER, false, "jti-o", Instant.now().plusSeconds(600));

        assertThrows(ForbiddenException.class, () -> streamingService.issueToken("JAM-STREAM1", outsider));
        assertThrows(ForbiddenException.class, () -> streamingService.updateBroadcastState(
                "JAM-STREAM1",
                new BroadcastStateRequest(true, AudioSourceType.BROWSER_TAB_AUDIO, "Tab"),
                outsider
        ));
    }

    @Test
    @SuppressWarnings("unchecked")
    void demotedParticipantReceivesListenerOnlyTokenIgnoringJwtRoleClaim() {
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-STREAM1")).thenReturn(Optional.of(activeRoom));
        UUID demotedParticipantId = UUID.randomUUID();
        RoomParticipant demotedListener = RoomParticipant.builder()
                .id(demotedParticipantId)
                .roomId(roomId)
                .userId(coHostUserId)
                .displayName("DemotedCoHost")
                .role(ParticipantRole.LISTENER)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build();
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, coHostUserId))
                .thenReturn(Optional.of(demotedListener));

        // Even if the caller's auth JWT carries UserRole.HOST, LiveKit token must obey persisted ParticipantRole.LISTENER
        JamSyncUserPrincipal staleClaimPrincipal = new JamSyncUserPrincipal(
                coHostUserId, null, "DemotedCoHost", UserRole.HOST, false, "jti-stale", Instant.now().plusSeconds(600));

        StreamingTokenResponse tokenResponse = streamingService.issueToken("JAM-STREAM1", staleClaimPrincipal);

        assertFalse(tokenResponse.canPublish());
        assertTrue(tokenResponse.canSubscribe());

        String[] parts = tokenResponse.token().split("\\.");
        byte[] decoded = Base64.getUrlDecoder().decode(parts[1]);
        Map<String, Object> payload = new ObjectMapper().readValue(decoded, Map.class);
        Map<String, Object> video = (Map<String, Object>) payload.get("video");
        assertEquals(false, video.get("canPublish"));
        assertEquals(false, video.get("roomAdmin"));
        assertNull(video.get("canPublishSources"));
    }

    @Test
    void audioCaptureCapabilitiesAdvertiseOpusStereoAt128Kbps() {
        var capabilities = streamingService.getAudioCaptureCapabilities();

        assertEquals("Opus Stereo (48kHz)", capabilities.recommendedCodec());
        assertEquals(128, capabilities.recommendedBitrateKbps());
    }
}
