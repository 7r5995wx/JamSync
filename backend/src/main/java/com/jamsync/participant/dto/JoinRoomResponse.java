package com.jamsync.participant.dto;

import com.jamsync.auth.dto.AuthResponse;
import com.jamsync.room.dto.RoomDetailResponse;

public record JoinRoomResponse(
        RoomDetailResponse room,
        ParticipantResponse participant,
        AuthResponse guestAuth
) {
}
