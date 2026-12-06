package com.jamsync.streaming.dto;

import java.time.Instant;
import java.util.List;

public record StreamingTokenResponse(
        String token,
        String livekitUrl,
        String roomName,
        String identity,
        boolean canPublish,
        boolean canSubscribe,
        Instant expiresAt,
        List<IceServerDto> iceServers
) {
    public record IceServerDto(
            List<String> urls,
            String username,
            String credential
    ) {
    }
}
