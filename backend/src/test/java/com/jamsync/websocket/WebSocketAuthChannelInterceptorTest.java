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
    private WebSocketAuthChannelInterceptor interceptor;
    private MessageChannel channel;

    @BeforeEach
    void setUp() {
        jwtTokenProvider = new JwtTokenProvider(
                "jamsync-ws-test-secret-key-at-least-32-bytes-long",
                3600000L,
                1800000L,
                new ObjectMapper(),
                new InMemoryTokenRevocationStore()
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
}
