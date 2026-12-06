package com.jamsync.room.dto;

import com.jamsync.participant.dto.ParticipantResponse;

import java.util.List;

public record RoomDetailResponse(
        RoomResponse room,
        List<ParticipantResponse> participants
) {
}
