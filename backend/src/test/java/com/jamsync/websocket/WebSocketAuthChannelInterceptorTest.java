package com.jamsync.websocket;

import com.jamsync.auth.repository.InMemoryTokenRevocationStore;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.UnauthorizedException;
import com.jamsync.observability.JamSyncMetrics;
import com.jamsync.participant.entity.ConnectionStatus;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.user.entity.UserRole;
import com.jamsync.websocket.interceptor.WebSocketAuthChannelInterceptor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.MessageBuilder;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import tools.jackson.databind.ObjectMapper;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class WebSocketAuthChannelInterceptorTest {

    private JwtTokenProvider jwtTokenProvider;
    private InMemoryTokenRevocationStore revocationStore;
    private ListeningRoomRepository roomRepository;
    private RoomParticipantRepository participantRepository;
    private WebSocketAuthChannelInterceptor interceptor;
    private MessageChannel channel;

    @BeforeEach
    void setUp() {
        revocationStore = new InMemoryTokenRevocationStore();
        jwtTokenProvider = new JwtTokenProvider(
                "jamsync-ws-test-secret-key-at-least-32-bytes-long",
                3600000L,
                1800000L,
                new ObjectMapper(),
                revocationStore
        );
        roomRepository = mock(ListeningRoomRepository.class);
        participantRepository = mock(RoomParticipantRepository.class);
        interceptor = new WebSocketAuthChannelInterceptor(jwtTokenProvider, roomRepository, participantRepository);
        channel = mock(MessageChannel.class);
    }

    @Test
    void connectWithValidJwtShouldPopulatePrincipal() {
        String token = jwtTokenProvider.generateUserToken(UUID.randomUUID(), "ws_host", UserRole.HOST).token();
        StompHeaderAccessor accessor = StompHeaderAccessor.create(StompCommand.CONNECT);
        accessor.setNativeHeader(HttpHeaders.AUTHORIZATION, "Bearer " + token);
        accessor.setLeaveMutable(true);

        Message<?> msg = MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());
        Message<?> result = interceptor.preSend(msg, channel);

        assertNotNull(result);
        StompHeaderAccessor outAccessor = StompHeaderAccessor.wrap(result);
        assertInstanceOf(UsernamePasswordAuthenticationToken.class, outAccessor.getUser());
        UsernamePasswordAuthenticationToken auth = (UsernamePasswordAuthenticationToken) outAccessor.getUser();
        assertInstanceOf(JamSyncUserPrincipal.class, auth.getPrincipal());
        assertEquals("ws_host", ((JamSyncUserPrincipal) auth.getPrincipal()).username());
    }

    @Test
    void connectWithoutTokenShouldThrowUnauthorized() {
        StompHeaderAccessor accessor = StompHeaderAccessor.create(StompCommand.CONNECT);
        Message<?> msg = MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());

        assertThrows(UnauthorizedException.class, () -> interceptor.preSend(msg, channel));
    }

    @Test
    void connectWithRevokedTokenShouldThrowUnauthorized() {
        JwtTokenProvider.GeneratedToken generated = jwtTokenProvider.generateUserToken(
                UUID.randomUUID(), "revoked_user", UserRole.HOST);
        revocationStore.revokeToken(generated.jti(), Duration.ofMinutes(10));

        StompHeaderAccessor accessor = StompHeaderAccessor.create(StompCommand.CONNECT);
        accessor.setNativeHeader(HttpHeaders.AUTHORIZATION, "Bearer " + generated.token());
        Message<?> msg = MessageBuilder.createMessage(new byte[0], accessor.getMessageHeaders());

        assertThrows(UnauthorizedException.class, () -> interceptor.preSend(msg, channel));
    }

    @Test
    void unauthenticatedSubscribeOrSendShouldThrowUnauthorized() {
        StompHeaderAccessor subscribeAccessor = StompHeaderAccessor.create(StompCommand.SUBSCRIBE);
        subscribeAccessor.setDestination("/topic/rooms/JAM-123456");
        Message<?> subMsg = MessageBuilder.createMessage(new byte[0], subscribeAccessor.getMessageHeaders());
        assertThrows(UnauthorizedException.class, () -> interceptor.preSend(subMsg, channel));

        StompHeaderAccessor sendAccessor = StompHeaderAccessor.create(StompCommand.SEND);
        sendAccessor.setDestination("/app/rooms/JAM-123456/vibe");
        Message<?> sendMsg = MessageBuilder.createMessage(new byte[0], sendAccessor.getMessageHeaders());
        assertThrows(UnauthorizedException.class, () -> interceptor.preSend(sendMsg, channel));
    }

    @Test
    void privateRoomSubscribeShouldDenyNonMemberAndAllowMember() {
        UUID roomId = UUID.randomUUID();
        UUID hostId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        ListeningRoom privateRoom = ListeningRoom.builder()
                .id(roomId).roomCode("JAM-PRIV01").name("VIP")
                .hostId(hostId).visibility(RoomVisibility.PRIVATE)
                .status(RoomStatus.ACTIVE).maxParticipants(10).build();
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PRIV01")).thenReturn(Optional.of(privateRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, outsiderId))
                .thenReturn(Optional.empty());
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, memberId))
                .thenReturn(Optional.of(RoomParticipant.builder()
                        .id(UUID.randomUUID()).roomId(roomId).userId(memberId)
                        .displayName("Member").role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build()));

        UsernamePasswordAuthenticationToken outsiderAuth = authForUser(outsiderId, "outsider", UserRole.LISTENER);
        StompHeaderAccessor deniedAcc = StompHeaderAccessor.create(StompCommand.SUBSCRIBE);
        deniedAcc.setUser(outsiderAuth);
        deniedAcc.setDestination("/topic/rooms/JAM-PRIV01");
        assertThrows(ForbiddenException.class,
                () -> interceptor.preSend(MessageBuilder.createMessage(new byte[0], deniedAcc.getMessageHeaders()), channel));

        // Wildcard subscriptions must always be denied
        StompHeaderAccessor wildcardAcc = StompHeaderAccessor.create(StompCommand.SUBSCRIBE);
        wildcardAcc.setUser(outsiderAuth);
        wildcardAcc.setDestination("/topic/rooms/*");
        assertThrows(ForbiddenException.class,
                () -> interceptor.preSend(MessageBuilder.createMessage(new byte[0], wildcardAcc.getMessageHeaders()), channel));

        UsernamePasswordAuthenticationToken memberAuth = authForUser(memberId, "member", UserRole.LISTENER);
        StompHeaderAccessor allowedAcc = StompHeaderAccessor.create(StompCommand.SUBSCRIBE);
        allowedAcc.setUser(memberAuth);
        allowedAcc.setDestination("/topic/rooms/JAM-PRIV01");
        assertNotNull(interceptor.preSend(MessageBuilder.createMessage(new byte[0], allowedAcc.getMessageHeaders()), channel));
    }

    @Test
    void sendVibeShouldDenyNonMembersEndedRoomsAndRevokedSessions() {
        UUID roomId = UUID.randomUUID();
        UUID outsiderId = UUID.randomUUID();
        UUID memberId = UUID.randomUUID();
        ListeningRoom publicRoom = ListeningRoom.builder()
                .id(roomId).roomCode("JAM-PUB001").name("Open Room")
                .hostId(UUID.randomUUID()).visibility(RoomVisibility.PUBLIC)
                .status(RoomStatus.ACTIVE).maxParticipants(10).build();
        when(roomRepository.findByRoomCodeIgnoreCase("JAM-PUB001")).thenReturn(Optional.of(publicRoom));
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, outsiderId))
                .thenReturn(Optional.empty());
        when(participantRepository.findByRoomIdAndUserIdAndLeftAtIsNull(roomId, memberId))
                .thenReturn(Optional.of(RoomParticipant.builder()
                        .id(UUID.randomUUID()).roomId(roomId).userId(memberId)
                        .displayName("Member").role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now()).connectionStatus(ConnectionStatus.CONNECTED).build()));

        UsernamePasswordAuthenticationToken outsiderAuth = authForUser(outsiderId, "outsider", UserRole.LISTENER);
        StompHeaderAccessor outsiderSend = StompHeaderAccessor.create(StompCommand.SEND);
        outsiderSend.setUser(outsiderAuth);
        outsiderSend.setDestination("/app/rooms/JAM-PUB001/vibe");
        assertThrows(ForbiddenException.class,
                () -> interceptor.preSend(MessageBuilder.createMessage(new byte[0], outsiderSend.getMessageHeaders()), channel));

        // Active member can send, until their JWT is revoked (logout)
        JwtTokenProvider.GeneratedToken memberToken = jwtTokenProvider.generateUserToken(memberId, "member", UserRole.LISTENER);
        JamSyncUserPrincipal memberPrincipal = jwtTokenProvider.parseAndValidate(memberToken.token()).orElseThrow();
        UsernamePasswordAuthenticationToken memberAuth = new UsernamePasswordAuthenticationToken(
                memberPrincipal, memberToken.token(), memberPrincipal.getAuthorities());

        StompHeaderAccessor memberSend = StompHeaderAccessor.create(StompCommand.SEND);
        memberSend.setUser(memberAuth);
        memberSend.setDestination("/app/rooms/JAM-PUB001/vibe");
        assertNotNull(interceptor.preSend(MessageBuilder.createMessage(new byte[0], memberSend.getMessageHeaders()), channel));

        revocationStore.revokeToken(memberToken.jti(), Duration.ofMinutes(10));
        StompHeaderAccessor revokedSend = StompHeaderAccessor.create(StompCommand.SEND);
        revokedSend.setUser(memberAuth);
        revokedSend.setDestination("/app/rooms/JAM-PUB001/vibe");
        assertThrows(UnauthorizedException.class,
                () -> interceptor.preSend(MessageBuilder.createMessage(new byte[0], revokedSend.getMessageHeaders()), channel));

        publicRoom.setStatus(RoomStatus.ENDED);
        UsernamePasswordAuthenticationToken otherMember = authForUser(memberId, "member", UserRole.LISTENER);
        StompHeaderAccessor endedSend = StompHeaderAccessor.create(StompCommand.SEND);
        endedSend.setUser(otherMember);
        endedSend.setDestination("/app/rooms/JAM-PUB001/vibe");
        assertThrows(ForbiddenException.class,
                () -> interceptor.preSend(MessageBuilder.createMessage(new byte[0], endedSend.getMessageHeaders()), channel));
    }

    @Test
    void recordsBoundedMetricsOnWebSocketAuthFailures() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        JamSyncMetrics metrics = new JamSyncMetrics(registry);
        WebSocketAuthChannelInterceptor meteredInterceptor = new WebSocketAuthChannelInterceptor(
                jwtTokenProvider, roomRepository, participantRepository, metrics);

        StompHeaderAccessor missingConnect = StompHeaderAccessor.create(StompCommand.CONNECT);
        assertThrows(UnauthorizedException.class,
                () -> meteredInterceptor.preSend(MessageBuilder.createMessage(new byte[0], missingConnect.getMessageHeaders()), channel));

        StompHeaderAccessor badSubscribe = StompHeaderAccessor.create(StompCommand.SUBSCRIBE);
        badSubscribe.setUser(authForUser(UUID.randomUUID(), "outsider", UserRole.LISTENER));
        badSubscribe.setDestination("/topic/rooms/*");
        assertThrows(ForbiddenException.class,
                () -> meteredInterceptor.preSend(MessageBuilder.createMessage(new byte[0], badSubscribe.getMessageHeaders()), channel));

        assertEquals(1.0, registry.counter("jamsync.websocket.auth.failures", "command", "CONNECT", "reason", "missing_token").count());
        assertEquals(1.0, registry.counter("jamsync.websocket.auth.failures", "command", "SUBSCRIBE", "reason", "forbidden").count());
    }

    private UsernamePasswordAuthenticationToken authForUser(UUID userId, String username, UserRole role) {
        JwtTokenProvider.GeneratedToken generated = jwtTokenProvider.generateUserToken(userId, username, role);
        JamSyncUserPrincipal principal = jwtTokenProvider.parseAndValidate(generated.token()).orElseThrow();
        return new UsernamePasswordAuthenticationToken(principal, generated.token(), principal.getAuthorities());
    }
}
