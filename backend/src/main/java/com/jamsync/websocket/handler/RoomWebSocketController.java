package com.jamsync.websocket.handler;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.websocket.event.ChatReactionPayload;
import com.jamsync.websocket.event.RoomEventType;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.handler.annotation.Payload;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.stereotype.Controller;

import java.security.Principal;
import java.util.Map;

@Controller
@RequiredArgsConstructor
public class RoomWebSocketController {

    private final RoomEventPublisher eventPublisher;

    @MessageMapping("/rooms/{roomCode}/vibe")
    public void sendVibeOrChat(
            @DestinationVariable String roomCode,
            @Valid @Payload ChatReactionPayload payload,
            Principal principal
    ) {
        String actorName = extractActorName(principal);
        RoomEventType eventType = payload.reaction() ? RoomEventType.REACTION_SENT : RoomEventType.CHAT_MESSAGE;
        eventPublisher.publish(roomCode, eventType, actorName, Map.of(
                "content", payload.content(),
                "sender", actorName,
                "reaction", payload.reaction()
        ));
    }

    private String extractActorName(Principal principal) {
        if (principal instanceof UsernamePasswordAuthenticationToken auth
                && auth.getPrincipal() instanceof JamSyncUserPrincipal syncPrincipal) {
            return syncPrincipal.username();
        }
        return principal != null ? principal.getName() : "Listener";
    }
}
