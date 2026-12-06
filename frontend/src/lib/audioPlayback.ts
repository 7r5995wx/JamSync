export interface PlaybackAudioElement {
  srcObject: MediaProvider | null;
  volume: number;
  muted: boolean;
  play: () => Promise<void>;
  pause: () => void;
}

export interface AudioPlaybackSettings {
  volume: number;
  muted: boolean;
}

export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 0.85;
  }
  return Math.min(1, Math.max(0, volume));
}

export function syncAudioElementSettings(
  audioEl: Pick<PlaybackAudioElement, "volume" | "muted">,
  settings: AudioPlaybackSettings
): void {
  const safeVolume = clampVolume(settings.volume);
  audioEl.volume = settings.muted ? 0 : safeVolume;
  audioEl.muted = settings.muted;
}

export function detachAudioElement(
  audioEl: Pick<PlaybackAudioElement, "pause" | "srcObject">
): void {
  audioEl.pause();
  audioEl.srcObject = null;
}

export async function attachRemoteStreamToAudio(
  audioEl: PlaybackAudioElement,
  remoteStream: MediaStream | null,
  settings: AudioPlaybackSettings
): Promise<{ autoplayBlocked: boolean }> {
  if (!remoteStream) {
    detachAudioElement(audioEl);
    return { autoplayBlocked: false };
  }

  syncAudioElementSettings(audioEl, settings);
  audioEl.srcObject = remoteStream;
  try {
    await audioEl.play();
    return { autoplayBlocked: false };
  } catch {
    return { autoplayBlocked: true };
  }
}

export async function unlockAudioPlayback(
  audioEl: PlaybackAudioElement | null,
  resumeRoomAudio: () => Promise<void>,
  settings: AudioPlaybackSettings
): Promise<{ autoplayBlocked: boolean }> {
  await resumeRoomAudio().catch(() => undefined);
  if (!audioEl) {
    return { autoplayBlocked: false };
  }
  syncAudioElementSettings(audioEl, settings);
  try {
    await audioEl.play();
    return { autoplayBlocked: false };
  } catch {
    return { autoplayBlocked: true };
  }
}
