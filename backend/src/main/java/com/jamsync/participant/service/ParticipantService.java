package com.jamsync.participant.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.dto.ParticipantResponse;
import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;

import java.util.List;
import java.util.UUID;

public interface ParticipantService {

    JoinRoomResponse joinRoom(JoinRoomRequest request, JamSyncUserPrincipal principal);

    void leaveRoom(String roomCode, JamSyncUserPrincipal principal);

    List<ParticipantResponse> getActiveParticipants(String roomCode, JamSyncUserPrincipal principal);

    void removeParticipant(String roomCode, UUID participantId, JamSyncUserPrincipal principal);

    ParticipantResponse updateParticipantRole(String roomCode, UUID participantId, ParticipantRole newRole, JamSyncUserPrincipal principal);

    ParticipantResponse updateConnectionStatus(String roomCode, ConnectionStatus status, JamSyncUserPrincipal principal);
}
