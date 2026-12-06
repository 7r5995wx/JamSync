package com.jamsync.room.controller;

import com.jamsync.auth.security.SecurityUtils;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.response.ApiResponse;
import com.jamsync.room.dto.CreateInvitationRequest;
import com.jamsync.room.dto.CreateRoomRequest;
import com.jamsync.room.dto.LockRoomRequest;
import com.jamsync.room.dto.RoomDetailResponse;
import com.jamsync.room.dto.RoomInvitationResponse;
import com.jamsync.room.dto.RoomResponse;
import com.jamsync.room.dto.TransferHostRequest;
import com.jamsync.room.service.RoomService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/rooms")
@RequiredArgsConstructor
public class RoomController {

    private final RoomService roomService;

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<RoomDetailResponse> createRoom(@Valid @RequestBody CreateRoomRequest request) {
        UUID hostUserId = SecurityUtils.requireAuthenticatedUserId();
        return ApiResponse.ok(roomService.createRoom(hostUserId, request), "Listening room created");
    }

    @GetMapping("/public")
    public ApiResponse<List<RoomResponse>> listPublicRooms() {
        return ApiResponse.ok(roomService.listPublicRooms());
    }

    @GetMapping("/mine")
    public ApiResponse<List<RoomResponse>> listMyRooms() {
        UUID hostUserId = SecurityUtils.requireAuthenticatedUserId();
        return ApiResponse.ok(roomService.listHostedRooms(hostUserId));
    }

    @GetMapping("/{roomCode}")
    public ApiResponse<RoomDetailResponse> getRoom(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.getCurrentPrincipal().orElse(null);
        return ApiResponse.ok(roomService.getRoomDetails(roomCode, principal));
    }

    @GetMapping("/invitations/{token}")
    public ApiResponse<RoomResponse> resolveInvitation(@PathVariable String token) {
        return ApiResponse.ok(roomService.resolveInvitation(token));
    }

    @PostMapping("/{roomCode}/start")
    public ApiResponse<RoomDetailResponse> startParty(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(roomService.startParty(roomCode, principal), "Party started");
    }

    @PostMapping("/{roomCode}/end")
    public ApiResponse<RoomDetailResponse> endParty(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(roomService.endParty(roomCode, principal), "Party ended");
    }

    @PostMapping("/{roomCode}/lock")
    public ApiResponse<RoomDetailResponse> setLocked(
            @PathVariable String roomCode,
            @RequestBody LockRoomRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        String msg = request.locked() ? "Room locked" : "Room unlocked";
        return ApiResponse.ok(roomService.setRoomLocked(roomCode, request.locked(), principal), msg);
    }

    @PostMapping("/{roomCode}/invitations")
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResponse<RoomInvitationResponse> createInvitation(
            @PathVariable String roomCode,
            @Valid @RequestBody(required = false) CreateInvitationRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(roomService.createInvitation(roomCode, request, principal), "Invitation link generated");
    }

    @PostMapping("/{roomCode}/transfer-host")
    public ApiResponse<RoomDetailResponse> transferHost(
            @PathVariable String roomCode,
            @Valid @RequestBody TransferHostRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(roomService.transferHost(roomCode, request, principal), "Host privileges transferred");
    }
}
