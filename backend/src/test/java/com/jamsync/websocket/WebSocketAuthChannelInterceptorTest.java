package com.jamsync.websocket;

import com.jamsync.auth.repository.InMemoryTokenRevocationStore;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.UnauthorizedException;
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

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

class WebSocketAuthChannelInterceptorTest {

    private JwtTokenProvider jwtTokenProvider;
    private InMemoryTokenRevocationStore revocationStore;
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
        interceptor = new WebSocketAuthChannelInterceptor(jwtTokenProvider);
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
        revocationStore.revokeToken(generated.jti(), java.time.Duration.ofMinutes(10));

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
}
