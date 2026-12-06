package com.jamsync.streaming.controller;

import com.jamsync.auth.security.SecurityUtils;
import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.common.response.ApiResponse;
import com.jamsync.streaming.dto.AudioCaptureCapabilitiesResponse;
import com.jamsync.streaming.dto.BroadcastSessionResponse;
import com.jamsync.streaming.dto.BroadcastStateRequest;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.service.StreamingService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/streaming")
@RequiredArgsConstructor
public class StreamingController {

    private final StreamingService streamingService;

    @PostMapping("/rooms/{roomCode}/token")
    public ApiResponse<StreamingTokenResponse> issueLiveKitToken(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(streamingService.issueToken(roomCode, principal), "LiveKit access token issued");
    }

    @PostMapping("/rooms/{roomCode}/broadcast")
    public ApiResponse<BroadcastSessionResponse> updateBroadcastState(
            @PathVariable String roomCode,
            @Valid @RequestBody BroadcastStateRequest request
    ) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(streamingService.updateBroadcastState(roomCode, request, principal));
    }

    @GetMapping("/rooms/{roomCode}/broadcast")
    public ApiResponse<BroadcastSessionResponse> getBroadcastState(@PathVariable String roomCode) {
        JamSyncUserPrincipal principal = SecurityUtils.requireCurrentPrincipal();
        return ApiResponse.ok(streamingService.getBroadcastState(roomCode, principal));
    }

    @GetMapping("/capabilities")
    public ApiResponse<AudioCaptureCapabilitiesResponse> getCapabilities() {
        return ApiResponse.ok(streamingService.getAudioCaptureCapabilities());
    }

    @GetMapping("/ice-servers")
    public ApiResponse<List<StreamingTokenResponse.IceServerDto>> getIceServers() {
        return ApiResponse.ok(streamingService.getIceServers());
    }
}
