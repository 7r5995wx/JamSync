package com.jamsync.websocket.interceptor;

import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.exception.UnauthorizedException;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.messaging.Message;
import org.springframework.messaging.MessageChannel;
import org.springframework.messaging.simp.stomp.StompCommand;
import org.springframework.messaging.simp.stomp.StompHeaderAccessor;
import org.springframework.messaging.support.ChannelInterceptor;
import org.springframework.messaging.support.MessageHeaderAccessor;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
@RequiredArgsConstructor
public class WebSocketAuthChannelInterceptor implements ChannelInterceptor {

    private static final Logger log = LoggerFactory.getLogger(WebSocketAuthChannelInterceptor.class);
    private static final String BEARER_PREFIX = "Bearer ";

    private final JwtTokenProvider jwtTokenProvider;

    @Override
    public Message<?> preSend(Message<?> message, MessageChannel channel) {
        StompHeaderAccessor accessor = MessageHeaderAccessor.getAccessor(message, StompHeaderAccessor.class);
        if (accessor == null) {
            return message;
        }

        if (StompCommand.CONNECT.equals(accessor.getCommand())) {
            String token = extractBearerToken(accessor);
            if (token == null) {
                log.warn("Rejected WebSocket STOMP CONNECT: missing authorization token");
                throw new UnauthorizedException("Missing WebSocket authorization token");
            }

            JamSyncUserPrincipal principal = jwtTokenProvider.parseAndValidate(token)
                    .orElseThrow(() -> {
                        log.warn("Rejected WebSocket STOMP CONNECT: invalid or expired token");
                        return new UnauthorizedException("Invalid or expired WebSocket token");
                    });

            UsernamePasswordAuthenticationToken auth = new UsernamePasswordAuthenticationToken(
                    principal, token, principal.getAuthorities());
            accessor.setUser(auth);
            log.debug("Authenticated WebSocket STOMP CONNECT actor={} guest={}",
                    principal.getActorKey(), principal.guest());
        } else if (StompCommand.SUBSCRIBE.equals(accessor.getCommand()) || StompCommand.SEND.equals(accessor.getCommand())) {
            if (accessor.getUser() == null) {
                throw new UnauthorizedException("Unauthenticated WebSocket operation");
            }
        }
        return message;
    }

    private String extractBearerToken(StompHeaderAccessor accessor) {
        List<String> authHeaders = accessor.getNativeHeader(HttpHeaders.AUTHORIZATION);
        if (authHeaders == null || authHeaders.isEmpty()) {
            authHeaders = accessor.getNativeHeader("authorization");
        }
        if (authHeaders != null && !authHeaders.isEmpty()) {
            String raw = authHeaders.getFirst();
            if (raw != null && raw.startsWith(BEARER_PREFIX)) {
                return raw.substring(BEARER_PREFIX.length()).trim();
            }
            return raw;
        }
        List<String> tokenHeaders = accessor.getNativeHeader("token");
        if (tokenHeaders != null && !tokenHeaders.isEmpty()) {
            return tokenHeaders.getFirst();
        }
        return null;
    }
}
