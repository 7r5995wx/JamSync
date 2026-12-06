package com.jamsync.streaming.service;

import com.jamsync.streaming.dto.AudioCaptureCapabilitiesResponse.AudioCaptureSourceDescriptor;
import com.jamsync.streaming.dto.AudioSourceType;

/**
 * Abstraction representing a browser audio capture mechanism capable of
 * feeding a LiveKit audio track into a JamSync listening room via WebRTC getDisplayMedia.
 */
public interface AudioCaptureSource {

    AudioSourceType getType();

    AudioCaptureSourceDescriptor describe();
}
