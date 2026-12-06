package com.jamsync.websocket;

import com.jamsync.websocket.event.RoomEventMessage;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.messaging.simp.SimpMessagingTemplate;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

class RoomEventPublisherTest {

    @Test
    void shouldPublishMonotonicSequenceNumbersPerRoomAndResetOnEnd() {
        SimpMessagingTemplate template = mock(SimpMessagingTemplate.class);
        RoomEventPublisher publisher = new RoomEventPublisher(template);

        publisher.publish("jam-abc1", RoomEventType.ROOM_STARTED, "Host", Map.of("status", "ACTIVE"));
        publisher.publish("JAM-ABC1", RoomEventType.BROADCAST_STARTED, "Host", Map.of("broadcasting", true));
        publisher.resetSequence("JAM-ABC1");
        publisher.publish("JAM-ABC1", RoomEventType.PARTICIPANT_JOINED, "Listener", Map.of());

        ArgumentCaptor<RoomEventMessage> captor = ArgumentCaptor.forClass(RoomEventMessage.class);
        verify(template, times(3)).convertAndSend(eq("/topic/rooms/JAM-ABC1"), captor.capture());

        assertEquals(1L, captor.getAllValues().get(0).sequence());
        assertEquals(2L, captor.getAllValues().get(1).sequence());
        assertEquals(1L, captor.getAllValues().get(2).sequence());
    }
}
