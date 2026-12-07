package com.jamsync.streaming.livekit;

import com.jamsync.config.LiveKitConfig;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.streaming.dto.StreamingTokenResponse;
import com.jamsync.streaming.service.StreamingProvider;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
@RequiredArgsConstructor
public class LiveKitStreamingProvider implements StreamingProvider {

    private final LiveKitTokenService tokenService;
    private final LiveKitConfig.LiveKitProperties liveKitProperties;
    private final LiveKitConfig.IceProperties iceProperties;

    @Override
    public String getProviderName() {
        return "LiveKit-SFU";
    }

    @Override
    public StreamingTokenResponse issueRoomToken(
            String roomCode,
            String participantIdentity,
            String participantDisplayName,
            ParticipantRole role
    ) {
        String normalizedRoom = roomCode.trim().toUpperCase();
        LiveKitTokenService.IssuedLiveKitToken issued = tokenService.createAccessToken(
                normalizedRoom,
                participantIdentity,
                participantDisplayName,
                role
        );

        return new StreamingTokenResponse(
                issued.jwt(),
                normalizePublicUrl(liveKitProperties.publicUrl()),
                normalizedRoom,
                participantIdentity,
                issued.canPublish(),
                issued.canSubscribe(),
                issued.expiresAt(),
                buildIceServers()
        );
    }

    private String normalizePublicUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalStateException("LiveKit public URL is not configured");
        }
        return rawUrl.trim().replaceAll("/+$", "");
    }

    public List<StreamingTokenResponse.IceServerDto> buildIceServers() {
        List<StreamingTokenResponse.IceServerDto> servers = new java.util.ArrayList<>();
        if (iceProperties.stunUrl() != null && !iceProperties.stunUrl().isBlank()) {
            servers.add(new StreamingTokenResponse.IceServerDto(List.of(iceProperties.stunUrl().trim()), null, null));
        }
        if (iceProperties.turnUrl() != null && !iceProperties.turnUrl().isBlank()) {
            String username = iceProperties.turnUsername() != null && !iceProperties.turnUsername().isBlank()
                    ? iceProperties.turnUsername().trim()
                    : null;
            String credential = iceProperties.turnCredential() != null && !iceProperties.turnCredential().isBlank()
                    ? iceProperties.turnCredential()
                    : null;
            servers.add(new StreamingTokenResponse.IceServerDto(
                    List.of(iceProperties.turnUrl().trim()),
                    username,
                    credential
            ));
        }
        return List.copyOf(servers);
    }
}
