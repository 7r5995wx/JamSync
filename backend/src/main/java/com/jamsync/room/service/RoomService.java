package com.jamsync.room.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.room.dto.CreateInvitationRequest;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.dto.RoomInvitationResponse;
import com.jamsync.room.dto.RoomResponse;
import com.jamsync.room.dto.TransferHostRequest;

import java.util.List;
import java.util.UUID;

public interface RoomService {

    RoomDetailResponse createRoom(UUID hostUserId, CreateRoomRequest request);

    List<RoomResponse> listPublicRooms();

    List<RoomResponse> listHostedRooms(UUID hostUserId);

    RoomDetailResponse getRoomDetails(String roomCode, JamSyncUserPrincipal principal);

    RoomResponse resolveInvitation(String invitationToken);

    RoomDetailResponse startParty(String roomCode, JamSyncUserPrincipal principal);

    RoomDetailResponse endParty(String roomCode, JamSyncUserPrincipal principal);

    RoomDetailResponse setRoomLocked(String roomCode, boolean locked, JamSyncUserPrincipal principal);

    RoomInvitationResponse createInvitation(String roomCode, CreateInvitationRequest request, JamSyncUserPrincipal principal);

    RoomDetailResponse transferHost(String roomCode, TransferHostRequest request, JamSyncUserPrincipal principal);
}
