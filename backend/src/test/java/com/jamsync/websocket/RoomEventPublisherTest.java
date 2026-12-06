package com.jamsync.websocket;

import com.jamsync.websocket.event.RoomEventMessage;
import com.jamsync.websocket.event.RoomEventType;
import com.jamsync.websocket.handler.RoomEventPublisher;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.List;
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

    @Test
    void shouldDeferBroadcastUntilTransactionCommitsAndSuppressOnRollback() {
        SimpMessagingTemplate template = mock(SimpMessagingTemplate.class);
        RoomEventPublisher publisher = new RoomEventPublisher(template);

        TransactionSynchronizationManager.initSynchronization();
        TransactionSynchronizationManager.setActualTransactionActive(true);
        try {
            publisher.publish("JAM-TX01", RoomEventType.ROOM_STARTED, "Host", Map.of("status", "ACTIVE"));
            verifyNoInteractions(template);

            List<TransactionSynchronization> syncs = TransactionSynchronizationManager.getSynchronizations();
            assertEquals(1, syncs.size());
            syncs.forEach(TransactionSynchronization::afterCommit);

            verify(template, times(1)).convertAndSend(eq("/topic/rooms/JAM-TX01"), any(RoomEventMessage.class));
        } finally {
            TransactionSynchronizationManager.setActualTransactionActive(false);
            TransactionSynchronizationManager.clearSynchronization();
        }
    }
}
