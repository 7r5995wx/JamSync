package com.jamsync.streaming.service;

import com.jamsync.auth.security.JamSyncUserPrincipal;
import com.jamsync.streaming.dto.AudioCaptureCapabilitiesResponse;
import com.jamsync.streaming.dto.BroadcastSessionResponse;
import com.jamsync.streaming.dto.BroadcastStateRequest;
import com.jamsync.streaming.dto.StreamingTokenResponse;

import java.util.List;

public interface StreamingService {

    StreamingTokenResponse issueToken(String roomCode, JamSyncUserPrincipal principal);

    BroadcastSessionResponse updateBroadcastState(
            String roomCode,
            BroadcastStateRequest request,
            JamSyncUserPrincipal principal
    );

    BroadcastSessionResponse getBroadcastState(String roomCode, JamSyncUserPrincipal principal);

    AudioCaptureCapabilitiesResponse getAudioCaptureCapabilities();

    List<StreamingTokenResponse.IceServerDto> getIceServers();
}
