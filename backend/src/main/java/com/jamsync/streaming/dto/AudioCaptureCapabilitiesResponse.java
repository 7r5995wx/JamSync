package com.jamsync.streaming.dto;

import java.util.List;

public record AudioCaptureCapabilitiesResponse(
        List<AudioCaptureSourceDescriptor> supportedSources,
        String recommendedCodec,
        int recommendedBitrateKbps
) {
    public record AudioCaptureSourceDescriptor(
            AudioSourceType type,
            String platform,
            String displayName,
            boolean availableInBrowser,
            String description
    ) {
    }
}
