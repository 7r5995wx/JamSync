package com.jamsync.participant.controller;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.auth.security.SecurityUtils;
import com.jamsync.common.response.ApiResponse;
import com.jamsync.participant.dto.JoinRoomRequest;
import com.jamsync.participant.dto.JoinRoomResponse;
import com.jamsync.participant.dto.ParticipantResponse;
import com.jamsync.participant.dto.UpdateConnectionStatusRequest;
import com.jamsync.participant.dto.UpdateParticipantRoleRequest;
import com.jamsync.participant.service.ParticipantService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rooms")
@RequiredArgsConstructor
public class ParticipantController {

    private final ParticipantService participantService;

    @PostMapping("/join")
    public ApiResponse<JoinRoomResponse> joinRoom(@Valid @RequestBody JoinRoomRequest request) {
        JamSyncUserPrincipal principal = SecurityUtils.getCurrentPrincipal().orElse(null);
        return ApiResponse.ok(participantService.joinRoom(request, principal), "Joined listening room");
    }

    @PostMapping("/{roomCode}/leave")
    public ApiResponse<Void> leaveRoom(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        participantService.leaveRoom(roomCode, principal);
        return ApiResponse.empty("Left listening room");
    }

    @GetMapping("/{roomCode}/participants")
    public ApiResponse<List<ParticipantResponse>> getParticipants(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.getCurrentPrincipal().orElse(null);
        return ApiResponse.ok(participantService.getActiveParticipants(roomCode, principal));
    }

    @DeleteMapping("/{roomCode}/participants/{participantId}")
    public ApiResponse<Void> removeParticipant(
            @PathVariable String roomCode,
            @PathVariable UUID participantId
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        participantService.removeParticipant(roomCode, participantId, principal);
        return ApiResponse.empty("Participant removed");
    }

    @PatchMapping("/{roomCode}/participants/{participantId}/role")
    public ApiResponse<ParticipantResponse> updateRole(
            @PathVariable String roomCode,
            @PathVariable UUID participantId,
            @Valid @RequestBody UpdateParticipantRoleRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(
                participantService.updateParticipantRole(roomCode, participantId, request.role(), principal),
                "Participant role updated"
        );
    }

    @PatchMapping("/{roomCode}/connection-status")
    public ApiResponse<ParticipantResponse> updateConnectionStatus(
            @PathVariable String roomCode,
            @Valid @RequestBody UpdateConnectionStatusRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(
                participantService.updateConnectionStatus(roomCode, request.status(), principal),
                "Connection status updated"
        );
    }
}
