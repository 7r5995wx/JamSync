package com.jamsync.websocket.interceptor;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.common.exception.ForbiddenException;
import com.jamsync.common.exception.UnauthorizedException;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.room.service.RoomAccessPolicy;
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

import java.time.Instant;
import java.util.List;

@Component
@RequiredArgsConstructor
public class WebSocketAuthChannelInterceptor implements ChannelInterceptor {

    private static final Logger log = LoggerFactory.getLogger(WebSocketAuthChannelInterceptor.class);
    private static final String BEARER_PREFIX = "Bearer ";
    private static final String ROOM_TOPIC_PREFIX = "/topic/rooms/";
    private static final String APP_ROOM_PREFIX = "/app/rooms/";
    private static final String VIBE_SUFFIX = "/vibe";

    private final JwtTokenProvider jwtTokenProvider;
    private final ListeningRoomRepository roomRepository;
    private final RoomParticipantRepository participantRepository;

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
        } else if (StompCommand.SUBSCRIBE.equals(accessor.getCommand())) {
            JamSyncUserPrincipal principal = requireActiveSessionPrincipal(accessor);
            authorizeSubscribe(accessor.getDestination(), principal);
        } else if (StompCommand.SEND.equals(accessor.getCommand())) {
            JamSyncUserPrincipal principal = requireActiveSessionPrincipal(accessor);
            authorizeSend(accessor.getDestination(), principal);
        }
        return message;
    }

    private JamSyncUserPrincipal requireActiveSessionPrincipal(StompHeaderAccessor accessor) {
        if (!(accessor.getUser() instanceof UsernamePasswordAuthenticationToken auth)
                || !(auth.getPrincipal() instanceof JamSyncUserPrincipal principal)) {
            throw new UnauthorizedException("Unauthenticated WebSocket operation");
        }
        if (auth.getCredentials() instanceof String rawToken) {
            return jwtTokenProvider.parseAndValidate(rawToken)
                    .orElseThrow(() -> new UnauthorizedException("WebSocket token has expired or been revoked"));
        }
        if (principal.expiresAt() != null && principal.expiresAt().isBefore(Instant.now())) {
            throw new UnauthorizedException("WebSocket token has expired");
        }
        return principal;
    }

    private void authorizeSubscribe(String destination, JamSyncUserPrincipal principal) {
        if (destination == null || destination.isBlank()
                || destination.contains("*") || destination.contains("#")) {
            throw new ForbiddenException("Invalid WebSocket subscription destination");
        }

        if (destination.startsWith("/user/queue/")) {
            return;
        }

        if (!destination.startsWith(ROOM_TOPIC_PREFIX)) {
            throw new ForbiddenException("Subscription destination is not permitted");
        }

        String roomCode = destination.substring(ROOM_TOPIC_PREFIX.length()).trim();
        if (roomCode.isEmpty() || roomCode.contains("/")) {
            throw new ForbiddenException("Invalid room topic destination");
        }

        ListeningRoom room = roomRepository.findByRoomCodeIgnoreCase(roomCode)
                .orElseThrow(() -> new ForbiddenException("Access denied to listening room topic"));

        if (room.getVisibility() == RoomVisibility.PRIVATE
                && !RoomAccessPolicy.hasRoomAccess(participantRepository, room, principal)) {
            log.warn("Blocked unauthorized STOMP SUBSCRIBE to private roomCode={} actor={}",
                    room.getRoomCode(), principal.getActorKey());
            throw new ForbiddenException("Access denied to private room topic");
        }
    }

    private void authorizeSend(String destination, JamSyncUserPrincipal principal) {
        if (destination == null || !destination.startsWith(APP_ROOM_PREFIX) || !destination.endsWith(VIBE_SUFFIX)) {
            throw new ForbiddenException("WebSocket message destination is not permitted");
        }
        String roomCode = destination.substring(APP_ROOM_PREFIX.length(), destination.length() - VIBE_SUFFIX.length()).trim();
        if (roomCode.isEmpty() || roomCode.contains("/")) {
            throw new ForbiddenException("Invalid room message destination");
        }

        ListeningRoom room = roomRepository.findByRoomCodeIgnoreCase(roomCode)
                .orElseThrow(() -> new ForbiddenException("Access denied to listening room"));

        if (room.getStatus() == RoomStatus.ENDED) {
            throw new ForbiddenException("Cannot send messages to an ended room");
        }

        if (RoomAccessPolicy.findActiveParticipant(participantRepository, room.getId(), principal).isEmpty()) {
            log.warn("Blocked unauthorized STOMP SEND to roomCode={} actor={}",
                    room.getRoomCode(), principal.getActorKey());
            throw new ForbiddenException("Join the room before sending messages or reactions");
        }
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
