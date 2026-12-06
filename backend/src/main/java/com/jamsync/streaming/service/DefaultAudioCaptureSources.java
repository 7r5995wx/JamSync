package com.jamsync.streaming.service;

import com.jamsync.streaming.dto.AudioCaptureCapabilitiesResponse.AudioCaptureSourceDescriptor;
import com.jamsync.streaming.dto.AudioSourceType;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
public class DefaultAudioCaptureSources {

    @Component
    public static class BrowserTabAudioSource implements AudioCaptureSource {
        @Override
        public AudioSourceType getType() {
            return AudioSourceType.BROWSER_TAB_AUDIO;
        }

        @Override
        public AudioCaptureSourceDescriptor describe() {
            return new AudioCaptureSourceDescriptor(
                    getType(),
                    "Web",
                    "Browser Tab Audio",
                    true,
                    "Captures real-time audio directly from a browser tab via WebRTC getDisplayMedia."
            );
        }
    }

    @Component
    public static class BrowserSystemAudioSource implements AudioCaptureSource {
        @Override
        public AudioSourceType getType() {
            return AudioSourceType.BROWSER_SYSTEM_AUDIO;
        }

        @Override
        public AudioCaptureSourceDescriptor describe() {
            return new AudioCaptureSourceDescriptor(
                    getType(),
                    "Web (Desktop OS)",
                    "Screen / System Audio (Browser)",
                    true,
                    "Captures screen or system audio output through the browser picker where supported by the browser and OS (e.g., Chrome/Edge on Windows or ChromeOS)."
            );
        }
    }

    public static List<AudioCaptureSourceDescriptor> sortDescriptors(List<AudioCaptureSource> sources) {
        return sources.stream().map(AudioCaptureSource::describe).toList();
    }
}
