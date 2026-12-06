package com.jamsync.streaming.service;

import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.streaming.dto.StreamingTokenResponse;

public interface StreamingProvider {

    String getProviderName();

    StreamingTokenResponse issueRoomToken(
            String roomCode,
            String participantIdentity,
            String participantDisplayName,
            ParticipantRole role
    );
}
