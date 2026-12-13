import {
  AudioPresets,
  DisconnectReason,
  LocalAudioTrack,
  RemoteAudioTrack,
  RemoteTrack,
  Room,
  RoomEvent,
  Track,
  type AudioCaptureOptions,
  type TrackPublishDefaults,
  type TrackPublishOptions,
} from "livekit-client";
import type {
  AudioCaptureErrorCode,
  RealtimeConnectionState,
  StreamingTokenResponse,
} from "@/types/jamsync";

export class AudioCaptureError extends Error {
  readonly code: AudioCaptureErrorCode;
  readonly guidance: string;

  constructor(code: AudioCaptureErrorCode, message: string, guidance: string) {
    super(message);
    this.name = "AudioCaptureError";
    this.code = code;
    this.guidance = guidance;
  }
}

export interface AudioCaptureResult {
  localTrack: LocalAudioTrack;
  mediaStream: MediaStream;
  rawTrack: MediaStreamTrack;
  sourceLabel: string;
  stopDisplayStream: () => void;
}

export interface CaptureOptions {
  mediaDevices?: Pick<MediaDevices, "getDisplayMedia">;
  createLocalAudioTrack?: (track: MediaStreamTrack) => LocalAudioTrack;
  createMediaStream?: (tracks: MediaStreamTrack[]) => MediaStream;
  onTrackEnded?: () => void;
  onTrackMuteChanged?: (muted: boolean) => void;
}

/** Target outgoing Opus stereo bitrate (128,000 bps = 128 kbps). */
export const JAMSYNC_AUDIO_TARGET_BITRATE_BPS = AudioPresets.musicHighQualityStereo.maxBitrate;

/**
 * Low-latency WebRTC receiver jitter-buffer target (25 ms ≈ 1.25 Opus frames).
 * Guides Chromium NetEq toward sub-30 ms baseline buffering while still allowing
 * automatic adaptive expansion under real WAN jitter or packet bursts.
 */
export const JAMSYNC_AUDIO_JITTER_BUFFER_TARGET_MS = 25;

/** Raw stereo capture defaults with speech-DSP disabled to preserve music fidelity. */
export const JAMSYNC_AUDIO_CAPTURE_OPTIONS: AudioCaptureOptions = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: 2,
  sampleRate: 48000,
};

const FALLBACK_AUDIO_CAPTURE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

/**
 * Canonical LiveKit audio publishing defaults for stereo music streaming at 128 kbps.
 * RED is explicitly disabled for stereo Opus because RFC 2198 redundancy doubles
 * uplink RTP payload (~258 kbps measured) and conflicts with LiveKit's stereo defaults.
 */
export const JAMSYNC_AUDIO_PUBLISH_DEFAULTS: Pick<
  TrackPublishDefaults,
  "audioPreset" | "forceStereo" | "dtx" | "red"
> = {
  audioPreset: AudioPresets.musicHighQualityStereo,
  forceStereo: true,
  dtx: false,
  red: false,
};

/** Resolve per-track LiveKit publish options while honoring mono-only capture sources gracefully. */
export function resolveAudioPublishOptions(localTrack?: LocalAudioTrack): TrackPublishOptions {
  const trackSettings = localTrack?.mediaStreamTrack?.getSettings?.();
  const forceStereo = trackSettings?.channelCount === 1 ? false : true;
  return {
    name: "jamsync-tab-audio",
    source: Track.Source.ScreenShareAudio,
    ...JAMSYNC_AUDIO_PUBLISH_DEFAULTS,
    forceStereo,
  };
}

/** Construct a JamSync-configured LiveKit Room for stereo 128 kbps Opus music streaming. */
export function createDefaultLiveKitRoom(): Room {
  return new Room({
    adaptiveStream: false,
    dynacast: false,
    audioCaptureDefaults: JAMSYNC_AUDIO_CAPTURE_OPTIONS,
    publishDefaults: JAMSYNC_AUDIO_PUBLISH_DEFAULTS,
  });
}

type ReceiverWithJitterBufferTarget = RTCRtpReceiver & { jitterBufferTarget?: number | null };

/**
 * Hint a low-latency music jitter-buffer target on the WebRTC RTCRtpReceiver where supported.
 * Browsers without `RTCRtpReceiver.jitterBufferTarget` (e.g., Safari/older engines) no-op safely.
 */
export function configureLowLatencyAudioReceiver(
  remoteTrack: Pick<RemoteTrack, "receiver"> | null | undefined,
  targetMs: number | null = JAMSYNC_AUDIO_JITTER_BUFFER_TARGET_MS
): boolean {
  const receiver = remoteTrack?.receiver as ReceiverWithJitterBufferTarget | undefined;
  if (!receiver || !("jitterBufferTarget" in receiver)) {
    return false;
  }
  try {
    receiver.jitterBufferTarget = targetMs;
    return true;
  } catch {
    return false;
  }
}

export interface SubscribedAudioTelemetry {
  codecMimeType: string | null;
  clockRate: number | null;
  channels: number | null;
  packetsReceived: number;
  packetsLost: number;
  bytesReceived: number;
  jitterMs: number | null;
  rttMs: number | null;
  jitterBufferDelaySec: number;
  jitterBufferTargetDelaySec: number;
  jitterBufferEmittedCount: number;
  totalPlayoutDelaySec: number;
  totalPlayoutSamples: number;
  concealedSamples: number;
  concealmentEvents: number;
  timestampMs: number;
  avgJitterBufferDelayMs: number | null;
  avgJitterBufferTargetDelayMs: number | null;
  avgPlayoutDelayMs: number | null;
  rxBitrateBps: number | null;
}

/**
 * Inspect WebRTC inbound-rtp, media-playout, and candidate-pair stats for a subscribed
 * RemoteAudioTrack, computing interval deltas for jitter-buffer and playout delays.
 */
export async function getSubscribedAudioTelemetry(
  remoteTrack: Pick<RemoteTrack, "getRTCStatsReport"> | null | undefined,
  previousSample?: Pick<
    SubscribedAudioTelemetry,
    | "bytesReceived"
    | "jitterBufferDelaySec"
    | "jitterBufferTargetDelaySec"
    | "jitterBufferEmittedCount"
    | "totalPlayoutDelaySec"
    | "totalPlayoutSamples"
    | "timestampMs"
  >
): Promise<SubscribedAudioTelemetry | null> {
  if (!remoteTrack || typeof remoteTrack.getRTCStatsReport !== "function") {
    return null;
  }
  const report = await remoteTrack.getRTCStatsReport();
  if (!report) {
    return null;
  }

  let inboundRtp: Record<string, unknown> | undefined;
  let mediaPlayout: Record<string, unknown> | undefined;
  let activePair: Record<string, unknown> | undefined;
  const codecs = new Map<string, { mimeType?: string; clockRate?: number; channels?: number }>();

  report.forEach((stat) => {
    const entry = stat as unknown as Record<string, unknown>;
    if (entry.type === "codec" && typeof entry.id === "string") {
      codecs.set(entry.id, {
        mimeType: typeof entry.mimeType === "string" ? entry.mimeType : undefined,
        clockRate: typeof entry.clockRate === "number" ? entry.clockRate : undefined,
        channels: typeof entry.channels === "number" ? entry.channels : undefined,
      });
    } else if (entry.type === "inbound-rtp" && (entry.kind === "audio" || entry.mediaType === "audio")) {
      inboundRtp = entry;
    } else if (entry.type === "media-playout" && (entry.kind === "audio" || entry.mediaType === "audio")) {
      mediaPlayout = entry;
    } else if (
      entry.type === "candidate-pair" &&
      (entry.nominated === true || entry.state === "succeeded")
    ) {
      activePair = entry;
    }
  });

  if (!inboundRtp) {
    return null;
  }

  const codec = typeof inboundRtp.codecId === "string" ? codecs.get(inboundRtp.codecId) : undefined;
  const num = (obj: Record<string, unknown> | undefined, key: string): number =>
    obj && typeof obj[key] === "number" ? (obj[key] as number) : 0;

  const bytesReceived = num(inboundRtp, "bytesReceived");
  const packetsReceived = num(inboundRtp, "packetsReceived");
  const packetsLost = num(inboundRtp, "packetsLost");
  const jitterBufferDelaySec = num(inboundRtp, "jitterBufferDelay");
  const jitterBufferTargetDelaySec = num(inboundRtp, "jitterBufferTargetDelay");
  const jitterBufferEmittedCount = num(inboundRtp, "jitterBufferEmittedCount");
  const totalPlayoutDelaySec = num(mediaPlayout, "totalPlayoutDelay");
  const totalPlayoutSamples = num(mediaPlayout, "totalSamplesCount");
  const concealedSamples = num(inboundRtp, "concealedSamples");
  const concealmentEvents = num(inboundRtp, "concealmentEvents");
  const timestampMs = num(inboundRtp, "timestamp");

  const dEmitted = previousSample
    ? jitterBufferEmittedCount - previousSample.jitterBufferEmittedCount
    : jitterBufferEmittedCount;
  const dJbDelay = previousSample
    ? jitterBufferDelaySec - previousSample.jitterBufferDelaySec
    : jitterBufferDelaySec;
  const dJbTarget = previousSample
    ? jitterBufferTargetDelaySec - previousSample.jitterBufferTargetDelaySec
    : jitterBufferTargetDelaySec;
  const dPlayoutSamples = previousSample
    ? totalPlayoutSamples - previousSample.totalPlayoutSamples
    : totalPlayoutSamples;
  const dPlayoutDelay = previousSample
    ? totalPlayoutDelaySec - previousSample.totalPlayoutDelaySec
    : totalPlayoutDelaySec;

  let rxBitrateBps: number | null = null;
  if (
    previousSample &&
    timestampMs > previousSample.timestampMs &&
    bytesReceived >= previousSample.bytesReceived
  ) {
    rxBitrateBps = Math.round(
      ((bytesReceived - previousSample.bytesReceived) * 8) / ((timestampMs - previousSample.timestampMs) / 1000)
    );
  }

  return {
    codecMimeType: codec?.mimeType ?? null,
    clockRate: codec?.clockRate ?? null,
    channels: codec?.channels ?? null,
    packetsReceived,
    packetsLost,
    bytesReceived,
    jitterMs:
      typeof inboundRtp.jitter === "number" ? Number((inboundRtp.jitter * 1000).toFixed(2)) : null,
    rttMs:
      activePair && typeof activePair.currentRoundTripTime === "number"
        ? Number((activePair.currentRoundTripTime * 1000).toFixed(2))
        : null,
    jitterBufferDelaySec,
    jitterBufferTargetDelaySec,
    jitterBufferEmittedCount,
    totalPlayoutDelaySec,
    totalPlayoutSamples,
    concealedSamples,
    concealmentEvents,
    timestampMs,
    avgJitterBufferDelayMs: dEmitted > 0 ? Number(((dJbDelay / dEmitted) * 1000).toFixed(2)) : null,
    avgJitterBufferTargetDelayMs:
      dEmitted > 0 ? Number(((dJbTarget / dEmitted) * 1000).toFixed(2)) : null,
    avgPlayoutDelayMs:
      dPlayoutSamples > 0 ? Number(((dPlayoutDelay / dPlayoutSamples) * 1000).toFixed(2)) : null,
    rxBitrateBps,
  };
}

export interface PublishedAudioTelemetry {
  codecMimeType: string | null;
  clockRate: number | null;
  channels: number | null;
  sdpFmtpLine: string | null;
  configuredMaxBitrateBps: number | null;
  targetBitrateBps: number | null;
  bytesSent: number;
  packetsSent: number;
  timestampMs: number;
  measuredBitrateBps: number | null;
}

/**
 * Inspect WebRTC RTCRtpSender encoding parameters and outbound-rtp stats for a
 * published LiveKit audio track.
 */
export async function getPublishedAudioTelemetry(
  localTrack: LocalAudioTrack | null | undefined,
  previousSample?: { bytesSent: number; timestampMs: number }
): Promise<PublishedAudioTelemetry | null> {
  if (!localTrack || typeof localTrack.getRTCStatsReport !== "function") {
    return null;
  }
  const report = await localTrack.getRTCStatsReport();
  if (!report) {
    return null;
  }

  let outboundRtp:
    | {
        codecId?: string;
        bytesSent?: number;
        packetsSent?: number;
        targetBitrate?: number;
        timestamp?: number;
      }
    | undefined;
  const codecs = new Map<
    string,
    { mimeType?: string; clockRate?: number; channels?: number; sdpFmtpLine?: string }
  >();

  report.forEach((stat) => {
    const entry = stat as unknown as Record<string, unknown>;
    if (entry.type === "codec" && typeof entry.id === "string") {
      codecs.set(entry.id, {
        mimeType: typeof entry.mimeType === "string" ? entry.mimeType : undefined,
        clockRate: typeof entry.clockRate === "number" ? entry.clockRate : undefined,
        channels: typeof entry.channels === "number" ? entry.channels : undefined,
        sdpFmtpLine: typeof entry.sdpFmtpLine === "string" ? entry.sdpFmtpLine : undefined,
      });
    } else if (
      entry.type === "outbound-rtp" &&
      (entry.kind === "audio" || entry.mediaType === "audio")
    ) {
      outboundRtp = {
        codecId: typeof entry.codecId === "string" ? entry.codecId : undefined,
        bytesSent: typeof entry.bytesSent === "number" ? entry.bytesSent : undefined,
        packetsSent: typeof entry.packetsSent === "number" ? entry.packetsSent : undefined,
        targetBitrate: typeof entry.targetBitrate === "number" ? entry.targetBitrate : undefined,
        timestamp: typeof entry.timestamp === "number" ? entry.timestamp : undefined,
      };
    }
  });

  if (!outboundRtp) {
    return null;
  }

  const codec = outboundRtp.codecId ? codecs.get(outboundRtp.codecId) : undefined;
  const senderMaxBitrate = localTrack.sender?.getParameters?.()?.encodings?.[0]?.maxBitrate;
  const bytesSent = outboundRtp.bytesSent ?? 0;
  const timestampMs = outboundRtp.timestamp ?? 0;
  let measuredBitrateBps: number | null = null;
  if (previousSample && timestampMs > previousSample.timestampMs && bytesSent >= previousSample.bytesSent) {
    const dtSec = (timestampMs - previousSample.timestampMs) / 1000;
    measuredBitrateBps = Math.round(((bytesSent - previousSample.bytesSent) * 8) / dtSec);
  }

  return {
    codecMimeType: codec?.mimeType ?? null,
    clockRate: codec?.clockRate ?? null,
    channels: codec?.channels ?? null,
    sdpFmtpLine: codec?.sdpFmtpLine ?? null,
    configuredMaxBitrateBps: typeof senderMaxBitrate === "number" ? senderMaxBitrate : null,
    targetBitrateBps: typeof outboundRtp.targetBitrate === "number" ? outboundRtp.targetBitrate : null,
    bytesSent,
    packetsSent: outboundRtp.packetsSent ?? 0,
    timestampMs,
    measuredBitrateBps,
  };
}

/**
 * Captures browser tab or screen audio via getDisplayMedia without microphone fallback
 * or voice-processing filters so shared audio stays stereo.
 */
export async function captureDeviceAudioForBroadcast(
  options: CaptureOptions = {}
): Promise<AudioCaptureResult> {
  const mediaDevices =
    options.mediaDevices ??
    (typeof navigator !== "undefined" ? navigator.mediaDevices : undefined);

  if (!mediaDevices || typeof mediaDevices.getDisplayMedia !== "function") {
    throw new AudioCaptureError(
      "UNSUPPORTED_BROWSER",
      "Your browser does not support tab or system audio capture (getDisplayMedia).",
      "Use a recent desktop Chrome or Edge browser to share browser tab or screen audio."
    );
  }

  let displayStream: MediaStream;
  try {
    try {
      displayStream = await mediaDevices.getDisplayMedia({
        video: true, // Required by Chromium/Safari to open the tab/window/screen audio picker
        audio: JAMSYNC_AUDIO_CAPTURE_OPTIONS as MediaTrackConstraints,
      });
    } catch (constraintErr) {
      const name = (constraintErr as { name?: string })?.name;
      if (name !== "OverconstrainedError") {
        throw constraintErr;
      }
      displayStream = await mediaDevices.getDisplayMedia({
        video: true,
        audio: FALLBACK_AUDIO_CAPTURE_CONSTRAINTS,
      });
    }
  } catch (err) {
    const domErr = err as { name?: string; message?: string };
    if (domErr?.name === "NotAllowedError" || domErr?.name === "PermissionDeniedError" || domErr?.name === "AbortError") {
      throw new AudioCaptureError(
        "PERMISSION_DENIED",
        "Audio capture permission was denied or cancelled.",
        "Click 'Share Browser Tab Audio' again, select the tab playing music, and enable 'Share tab audio'."
      );
    }
    if (domErr?.name === "InvalidStateError") {
      throw new AudioCaptureError(
        "PERMISSION_DENIED",
        "Tab audio capture requires the JamSync tab to be active and focused.",
        "Focus this JamSync tab and click 'Share Browser Tab Audio' again to open the browser picker."
      );
    }
    if (domErr?.name === "NotSupportedError" || domErr?.name === "NotFoundError") {
      throw new AudioCaptureError(
        "UNSUPPORTED_BROWSER",
        "No supported audio-capture source is available in this browser.",
        "Safari and Firefox restrict tab and screen audio capture. Switch to desktop Chrome or Edge and select a Browser Tab with 'Share tab audio' checked."
      );
    }
    throw new AudioCaptureError(
      "UNSUPPORTED_BROWSER",
      domErr?.message || "Failed to initialize device audio capture.",
      "Ensure screen/audio recording permissions are granted to your browser in OS settings."
    );
  }

  // Stop captured video immediately — JamSync only broadcasts audio (and never falls back to mic).
  displayStream.getVideoTracks().forEach((track) => {
    try {
      track.stop();
    } catch {
      // Ignore stop errors on already-ended video tracks
    }
  });

  const audioTracks = displayStream.getAudioTracks();
  if (audioTracks.length === 0) {
    throw new AudioCaptureError(
      "NO_AUDIO_TRACK",
      "No audio track was included in the shared source.",
      "In the browser picker, choose a Browser Tab and check 'Share tab audio' (or select Entire Screen + 'Share system audio' where supported on Windows/ChromeOS). JamSync never falls back to your microphone."
    );
  }

  const rawAudioTrack = audioTracks[0];
  if (rawAudioTrack.readyState === "ended") {
    audioTracks.forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore already-stopped track
      }
    });
    throw new AudioCaptureError(
      "TRACK_ENDED",
      "The selected audio source ended immediately.",
      "Make sure the target browser tab is still open and retry sharing."
    );
  }

  const audioOnlyStream = options.createMediaStream
    ? options.createMediaStream([rawAudioTrack])
    : new MediaStream([rawAudioTrack]);

  let localTrack: LocalAudioTrack;
  try {
    localTrack = options.createLocalAudioTrack
      ? options.createLocalAudioTrack(rawAudioTrack)
      : new LocalAudioTrack(rawAudioTrack, JAMSYNC_AUDIO_CAPTURE_OPTIONS as MediaTrackConstraints, true);
    if (!localTrack.source || localTrack.source === Track.Source.Unknown) {
      localTrack.source = Track.Source.ScreenShareAudio;
    }
  } catch (err) {
    audioTracks.forEach((t) => t.stop());
    throw err;
  }

  let cleanedUp = false;
  const handleEnded = () => {
    if (!cleanedUp) {
      options.onTrackEnded?.();
    }
  };
  const handleMute = () => {
    if (!cleanedUp) {
      options.onTrackMuteChanged?.(true);
    }
  };
  const handleUnmute = () => {
    if (!cleanedUp) {
      options.onTrackMuteChanged?.(false);
    }
  };

  rawAudioTrack.onended = handleEnded;
  rawAudioTrack.onmute = handleMute;
  rawAudioTrack.onunmute = handleUnmute;

  return {
    localTrack,
    mediaStream: audioOnlyStream,
    rawTrack: rawAudioTrack,
    sourceLabel: rawAudioTrack.label || "Browser Tab Audio",
    stopDisplayStream: () => {
      if (cleanedUp) return;
      cleanedUp = true;
      rawAudioTrack.onended = null;
      rawAudioTrack.onmute = null;
      rawAudioTrack.onunmute = null;
      audioTracks.forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore already-stopped track
        }
      });
      try {
        localTrack.stop();
      } catch {
        // Ignore already-stopped LocalAudioTrack
      }
    },
  };
}

export interface LiveKitConnectCallbacks {
  onRemoteAudioSubscribed: (track: RemoteAudioTrack, mediaStream: MediaStream, trackSid: string) => void;
  onRemoteAudioUnsubscribed: (trackSid?: string) => void;
  onRemoteAudioMutedChanged?: (muted: boolean) => void;
  onAudioPlaybackStatusChanged?: (canPlayback: boolean) => void;
  onConnectionStateChanged?: (
    state: RealtimeConnectionState,
    detail?: string,
    disconnectReason?: DisconnectReason
  ) => void;
  onLocalPermissionsChanged?: (canPublish: boolean) => void;
}

const DEFAULT_TOKEN_SKEW_MS = 15_000;
const NON_RECOVERABLE_DISCONNECT_REASONS = new Set<number>([
  DisconnectReason.CLIENT_INITIATED,
  DisconnectReason.DUPLICATE_IDENTITY,
  DisconnectReason.PARTICIPANT_REMOVED,
  DisconnectReason.ROOM_DELETED,
  DisconnectReason.ROOM_CLOSED,
]);

export function isStreamingTokenExpired(
  tokenInfo: Pick<StreamingTokenResponse, "expiresAt">,
  nowMs: number = Date.now(),
  skewMs: number = DEFAULT_TOKEN_SKEW_MS
): boolean {
  if (!tokenInfo.expiresAt) {
    return false;
  }
  const expiresAtMs = Date.parse(tokenInfo.expiresAt);
  if (!Number.isFinite(expiresAtMs)) {
    return true;
  }
  return expiresAtMs - Math.max(0, skewMs) <= nowMs;
}

export function isRecoverableLiveKitDisconnect(
  reason?: DisconnectReason | number
): boolean {
  if (reason === undefined || reason === null) {
    return true;
  }
  return !NON_RECOVERABLE_DISCONNECT_REASONS.has(Number(reason));
}

export function isTerminalStreamingError(err: unknown): boolean {
  const maybeStatus = (err as { status?: unknown } | null)?.status;
  return maybeStatus === 401 || maybeStatus === 403 || maybeStatus === 404 || maybeStatus === 409;
}

export interface ControlledReconnectOptions {
  fetchToken: () => Promise<StreamingTokenResponse>;
  connectWithToken: (token: StreamingTokenResponse) => Promise<void>;
  shouldContinue: () => boolean;
  expectedIdentity?: () => string | null | undefined;
  getEpoch?: () => number;
  isTerminalError?: (err: unknown) => boolean;
  onTerminalFailure?: (err: unknown) => void;
  onRetryExhausted?: (err: unknown) => void;
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Coordinates controlled recovery after an unexpected LiveKit disconnect by always
 * requesting a newly authorized backend token before reconnecting, aborting immediately
 * if invalidated by a newer connection epoch, kicked user, or ended room.
 */
export function createControlledLiveKitReconnector(options: ControlledReconnectOptions) {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 1000);
  const isTerminalError = options.isTerminalError ?? isTerminalStreamingError;

  let activePromise: Promise<boolean> | null = null;
  let generation = 0;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let cancelActiveSleep: (() => void) | null = null;

  const clearPendingSleep = () => {
    if (activeTimer !== null) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (cancelActiveSleep) {
      const resolveSleep = cancelActiveSleep;
      cancelActiveSleep = null;
      resolveSleep();
    }
  };

  const waitBackoff = (ms: number): Promise<void> => {
    if (options.sleep) {
      return options.sleep(ms);
    }
    return new Promise<void>((resolve) => {
      cancelActiveSleep = resolve;
      activeTimer = setTimeout(() => {
        activeTimer = null;
        if (cancelActiveSleep === resolve) {
          cancelActiveSleep = null;
        }
        resolve();
      }, ms);
    });
  };

  const invalidate = () => {
    generation += 1;
    clearPendingSleep();
  };

  return {
    isReconnecting: () => activePromise !== null,
    invalidate,
    trigger: (): Promise<boolean> => {
      if (activePromise) {
        return activePromise;
      }

      const myGeneration = generation;
      const triggerEpoch = options.getEpoch?.();
      const isStillValid = () =>
        generation === myGeneration &&
        (triggerEpoch === undefined || options.getEpoch?.() === triggerEpoch) &&
        options.shouldContinue();

      const promise = (async () => {
        let lastError: unknown = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (!isStillValid()) {
            return false;
          }
          if (attempt > 1 && baseDelayMs > 0) {
            await waitBackoff(baseDelayMs * 2 ** (attempt - 2));
            if (!isStillValid()) {
              return false;
            }
          }

          try {
            const freshToken = await options.fetchToken();
            if (!isStillValid()) {
              return false;
            }
            const expectedId = options.expectedIdentity?.();
            if (expectedId && freshToken.identity !== expectedId) {
              throw new Error("Participant identity mismatch during LiveKit token renewal.");
            }
            await options.connectWithToken(freshToken);
            return isStillValid();
          } catch (err) {
            if (!isStillValid()) {
              return false;
            }
            lastError = err;
            if (isTerminalError(err)) {
              options.onTerminalFailure?.(err);
              return false;
            }
          }
        }
        if (isStillValid()) {
          options.onRetryExhausted?.(lastError);
        }
        return false;
      })().finally(() => {
        clearPendingSleep();
        if (activePromise === promise) {
          activePromise = null;
        }
      });

      activePromise = promise;
      return promise;
    },
  };
}

export interface LiveKitSessionCoordinatorOptions {
  fetchToken: () => Promise<StreamingTokenResponse>;
  callbacks: LiveKitConnectCallbacks;
  roomFactory?: () => Room;
  shouldContinue?: () => boolean;
  expectedIdentity?: () => string | null | undefined;
  maxReconnectAttempts?: number;
  baseReconnectDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRoomConnected?: (room: Room, token: StreamingTokenResponse) => void;
  onBroadcastDisconnected?: (reason?: DisconnectReason) => void;
  onDuplicateIdentityDisconnect?: () => void;
  onParticipantRemovedDisconnect?: () => void;
  onRoomDeletedDisconnect?: () => void;
  onTerminalReconnectFailure?: (err: unknown) => void;
  onRetryExhausted?: (err: unknown) => void;
}

/**
 * Coordinates a single LiveKit Room lifecycle with monotonic connection epochs so
 * manual reconnects, role-change reconnects, and disconnect recovery cannot race,
 * overwrite newer connections, or leave stale local broadcasting state behind.
 */
export function createLiveKitSessionCoordinator(options: LiveKitSessionCoordinatorOptions) {
  let epoch = 0;
  let activeRoom: Room | null = null;
  let disposed = false;
  const intentionalRooms = new WeakSet<Room>();

  const defaultRoomFactory = createDefaultLiveKitRoom;

  const disconnectRoomSafely = async (room: Room | null) => {
    if (!room) return;
    intentionalRooms.add(room);
    if (activeRoom === room) {
      activeRoom = null;
    }
    if (typeof room.disconnect === "function") {
      try {
        await room.disconnect();
      } catch {
        // Ignore disconnect cleanup errors on stale rooms
      }
    }
  };

  const canStayConnected = () => !disposed && (options.shouldContinue ? options.shouldContinue() : true);

  const connectWithEpoch = async (
    targetEpoch: number,
    prefetchedToken?: StreamingTokenResponse
  ): Promise<boolean> => {
    if (!canStayConnected() || epoch !== targetEpoch) {
      return false;
    }

    await disconnectRoomSafely(activeRoom);
    if (!canStayConnected() || epoch !== targetEpoch) {
      return false;
    }

    const token = prefetchedToken ?? (await options.fetchToken());
    if (!canStayConnected() || epoch !== targetEpoch) {
      return false;
    }

    const expectedId = options.expectedIdentity?.();
    if (expectedId && token.identity !== expectedId) {
      throw new Error("Participant identity mismatch during LiveKit connect.");
    }

    const candidateRoom = (options.roomFactory ?? defaultRoomFactory)();
    const isCurrentRoomEvent = () =>
      !disposed &&
      epoch === targetEpoch &&
      !intentionalRooms.has(candidateRoom) &&
      (activeRoom === null || activeRoom === candidateRoom);

    const connectedRoom = await connectToLiveKitRoom(
      token,
      {
        onRemoteAudioSubscribed: (track, stream, sid) => {
          if (isCurrentRoomEvent()) {
            options.callbacks.onRemoteAudioSubscribed(track, stream, sid);
          }
        },
        onRemoteAudioUnsubscribed: (sid) => {
          if (isCurrentRoomEvent()) {
            options.callbacks.onRemoteAudioUnsubscribed(sid);
          }
        },
        onRemoteAudioMutedChanged: (muted) => {
          if (isCurrentRoomEvent()) {
            options.callbacks.onRemoteAudioMutedChanged?.(muted);
          }
        },
        onAudioPlaybackStatusChanged: (canPlayback) => {
          if (isCurrentRoomEvent()) {
            options.callbacks.onAudioPlaybackStatusChanged?.(canPlayback);
          }
        },
        onLocalPermissionsChanged: (canPublish) => {
          if (isCurrentRoomEvent()) {
            options.callbacks.onLocalPermissionsChanged?.(canPublish);
          }
        },
        onConnectionStateChanged: (nextState, detail, reason) => {
          if (!isCurrentRoomEvent()) {
            return;
          }
          if (nextState === "disconnected") {
            if (activeRoom === candidateRoom) {
              activeRoom = null;
            }
            options.onBroadcastDisconnected?.(reason);
          }
          options.callbacks.onConnectionStateChanged?.(nextState, detail, reason);

          if (nextState !== "disconnected") {
            return;
          }
          if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
            epoch += 1;
            reconnector.invalidate();
            options.onParticipantRemovedDisconnect?.();
            return;
          }
          if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.ROOM_CLOSED) {
            epoch += 1;
            reconnector.invalidate();
            options.onRoomDeletedDisconnect?.();
            return;
          }
          if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
            epoch += 1;
            reconnector.invalidate();
            options.onDuplicateIdentityDisconnect?.();
            return;
          }
          if (reason === DisconnectReason.CLIENT_INITIATED) {
            reconnector.invalidate();
            return;
          }
          if (canStayConnected() && epoch === targetEpoch && isRecoverableLiveKitDisconnect(reason)) {
            void reconnector.trigger();
          }
        },
      },
      () => candidateRoom
    );

    if (!canStayConnected() || epoch !== targetEpoch) {
      await disconnectRoomSafely(connectedRoom);
      return false;
    }

    activeRoom = connectedRoom;
    options.onRoomConnected?.(connectedRoom, token);
    return true;
  };

  const reconnector = createControlledLiveKitReconnector({
    fetchToken: options.fetchToken,
    connectWithToken: async (freshToken) => {
      const targetEpoch = epoch;
      await connectWithEpoch(targetEpoch, freshToken);
    },
    shouldContinue: canStayConnected,
    expectedIdentity: options.expectedIdentity,
    getEpoch: () => epoch,
    onTerminalFailure: (err) => {
      epoch += 1;
      reconnector.invalidate();
      options.onTerminalReconnectFailure?.(err);
    },
    onRetryExhausted: (err) => {
      options.onRetryExhausted?.(err);
    },
    maxAttempts: options.maxReconnectAttempts,
    baseDelayMs: options.baseReconnectDelayMs,
    sleep: options.sleep,
  });

  return {
    getEpoch: () => epoch,
    getActiveRoom: () => activeRoom,
    isReconnecting: () => reconnector.isReconnecting(),
    connect: async (prefetchedToken?: StreamingTokenResponse): Promise<boolean> => {
      if (!canStayConnected()) {
        return false;
      }
      const nextEpoch = ++epoch;
      reconnector.invalidate();
      return connectWithEpoch(nextEpoch, prefetchedToken);
    },
    stop: async () => {
      epoch += 1;
      reconnector.invalidate();
      await disconnectRoomSafely(activeRoom);
    },
    dispose: async () => {
      disposed = true;
      epoch += 1;
      reconnector.invalidate();
      await disconnectRoomSafely(activeRoom);
    },
  };
}

export function attachExistingRemoteAudio(
  room: Room,
  callbacks: LiveKitConnectCallbacks,
  getCurrentSid: () => string | null,
  setCurrentSid: (sid: string | null) => void
): void {
  const currentSid = getCurrentSid();
  let matchedTrack: { remoteTrack: RemoteAudioTrack; sid: string; isMuted: boolean } | null = null;

  for (const participant of room.remoteParticipants.values()) {
    for (const pub of participant.audioTrackPublications.values()) {
      if (pub.isSubscribed && pub.track && pub.track.kind === Track.Kind.Audio) {
        const remoteTrack = pub.track as RemoteAudioTrack;
        const sid = pub.trackSid || remoteTrack.sid || "remote-audio";
        matchedTrack = { remoteTrack, sid, isMuted: pub.isMuted };
        if (sid === currentSid) {
          return;
        }
        break;
      }
    }
    if (matchedTrack) {
      break;
    }
  }

  if (!matchedTrack) {
    if (currentSid !== null) {
      setCurrentSid(null);
      callbacks.onRemoteAudioUnsubscribed(currentSid);
    }
    return;
  }

  setCurrentSid(matchedTrack.sid);
  configureLowLatencyAudioReceiver(matchedTrack.remoteTrack);
  const stream = new MediaStream([matchedTrack.remoteTrack.mediaStreamTrack]);
  callbacks.onRemoteAudioSubscribed(matchedTrack.remoteTrack, stream, matchedTrack.sid);
  callbacks.onRemoteAudioMutedChanged?.(matchedTrack.isMuted);
}

export async function publishAudioTrackSafely(
  room: Room,
  localTrack: LocalAudioTrack
): Promise<void> {
  if (room.localParticipant.permissions && room.localParticipant.permissions.canPublish === false) {
    throw new AudioCaptureError(
      "PUBLISH_FAILED",
      "Only the room host or a co-host can publish audio.",
      "Ask the host to grant Co-Host privileges before sharing audio."
    );
  }
  const existingAudioPubs = Array.from(room.localParticipant.audioTrackPublications.values());
  if (existingAudioPubs.length > 0) {
    throw new AudioCaptureError(
      "PUBLISH_FAILED",
      "An audio broadcast track is already published in this session.",
      "Stop the current broadcast before starting a new audio source."
    );
  }
  await room.localParticipant.publishTrack(localTrack, resolveAudioPublishOptions(localTrack));
}

export function resolveLiveKitServerUrl(
  tokenLivekitUrl?: string | null,
  fallbackEnvUrl: string | undefined = process.env.NEXT_PUBLIC_LIVEKIT_URL,
  pageProtocol?: string
): string {
  const candidate = (tokenLivekitUrl || fallbackEnvUrl || "ws://localhost:7880").trim().replace(/\/+$/, "");
  if (!candidate.startsWith("wss://") && !candidate.startsWith("ws://")) {
    throw new Error("Invalid LiveKit WebSocket URL configuration: must start with wss:// or ws://.");
  }
  const activeProtocol = pageProtocol ?? (typeof window !== "undefined" ? window.location.protocol : undefined);
  if (activeProtocol === "https:" && candidate.startsWith("ws://")) {
    throw new Error("Insecure ws:// LiveKit URL cannot be used from an HTTPS page. Configure wss://.");
  }
  return candidate;
}

export async function connectToLiveKitRoom(
  tokenInfo: StreamingTokenResponse,
  callbacks: LiveKitConnectCallbacks,
  roomFactory?: () => Room
): Promise<Room> {
  callbacks.onConnectionStateChanged?.("connecting");

  const validIceServers = (tokenInfo.iceServers ?? [])
    .map((s) => ({
      urls: (s.urls ?? []).map((u) => u.trim()).filter(Boolean),
      ...(s.username ? { username: s.username } : {}),
      ...(s.credential ? { credential: s.credential } : {}),
    }))
    .filter((s) => s.urls.length > 0);
  const connectOptions = validIceServers.length > 0 ? { rtcConfig: { iceServers: validIceServers } } : undefined;

  const room = roomFactory ? roomFactory() : createDefaultLiveKitRoom();

  let activeRemoteSid: string | null = null;
  const getCurrentSid = () => activeRemoteSid;
  const setCurrentSid = (sid: string | null) => {
    activeRemoteSid = sid;
  };

  room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, publication) => {
    if (track.kind === Track.Kind.Audio && track instanceof RemoteAudioTrack) {
      const sid = publication?.trackSid || track.sid || "remote-audio";
      if (activeRemoteSid === sid) {
        return;
      }
      activeRemoteSid = sid;
      configureLowLatencyAudioReceiver(track);
      const stream = new MediaStream([track.mediaStreamTrack]);
      callbacks.onRemoteAudioSubscribed(track, stream, sid);
      callbacks.onRemoteAudioMutedChanged?.(publication?.isMuted ?? false);
    }
  });

  room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, publication) => {
    if (track.kind === Track.Kind.Audio) {
      const sid = publication?.trackSid || track.sid;
      if (!activeRemoteSid || !sid || sid === activeRemoteSid) {
        activeRemoteSid = null;
        callbacks.onRemoteAudioUnsubscribed(sid);
      }
    }
  });

  room.on(RoomEvent.TrackUnpublished, (publication) => {
    if (publication.kind === Track.Kind.Audio) {
      const sid = publication.trackSid;
      if (!activeRemoteSid || !sid || sid === activeRemoteSid) {
        activeRemoteSid = null;
        callbacks.onRemoteAudioUnsubscribed(sid);
      }
    }
  });

  room.on(RoomEvent.ParticipantDisconnected, (participant) => {
    if (!activeRemoteSid) return;
    for (const pub of participant.audioTrackPublications.values()) {
      const sid = pub.trackSid || pub.track?.sid;
      if (sid === activeRemoteSid) {
        activeRemoteSid = null;
        callbacks.onRemoteAudioUnsubscribed(sid);
        return;
      }
    }
  });

  room.on(RoomEvent.TrackMuted, (publication) => {
    if (publication.kind === Track.Kind.Audio && publication.trackSid === activeRemoteSid) {
      callbacks.onRemoteAudioMutedChanged?.(true);
    }
  });

  room.on(RoomEvent.TrackUnmuted, (publication) => {
    if (publication.kind === Track.Kind.Audio && publication.trackSid === activeRemoteSid) {
      callbacks.onRemoteAudioMutedChanged?.(false);
    }
  });

  room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
    callbacks.onAudioPlaybackStatusChanged?.(room.canPlaybackAudio);
  });

  room.on(RoomEvent.Reconnecting, () => {
    callbacks.onConnectionStateChanged?.("reconnecting");
  });

  room.on(RoomEvent.Reconnected, () => {
    callbacks.onConnectionStateChanged?.("connected");
    attachExistingRemoteAudio(room, callbacks, getCurrentSid, setCurrentSid);
  });

  room.on(RoomEvent.Connected, () => {
    callbacks.onConnectionStateChanged?.("connected");
    callbacks.onAudioPlaybackStatusChanged?.(room.canPlaybackAudio);
    attachExistingRemoteAudio(room, callbacks, getCurrentSid, setCurrentSid);
  });

  room.on(RoomEvent.Disconnected, (reason) => {
    activeRemoteSid = null;
    callbacks.onRemoteAudioUnsubscribed();
    callbacks.onConnectionStateChanged?.(
      "disconnected",
      reason !== undefined ? String(reason) : undefined,
      reason
    );
  });

  room.on(RoomEvent.ParticipantPermissionsChanged, (_prevPermissions, participant) => {
    if (participant === room.localParticipant) {
      callbacks.onLocalPermissionsChanged?.(Boolean(room.localParticipant.permissions?.canPublish));
    }
  });

  room.on(RoomEvent.MediaDevicesError, (err) => {
    callbacks.onConnectionStateChanged?.("failed", err?.message || "Media device error");
  });

  if (isStreamingTokenExpired(tokenInfo)) {
    const expiredError = new Error("LiveKit streaming token has expired before connect.");
    callbacks.onConnectionStateChanged?.("failed", expiredError.message);
    throw expiredError;
  }

  const url = resolveLiveKitServerUrl(tokenInfo.livekitUrl);
  try {
    await room.connect(url, tokenInfo.token, connectOptions);
    // Also check immediately in case remote tracks were populated synchronously on connect
    attachExistingRemoteAudio(room, callbacks, getCurrentSid, setCurrentSid);
    return room;
  } catch (err) {
    callbacks.onConnectionStateChanged?.(
      "failed",
      err instanceof Error ? err.message : "Could not connect to LiveKit media server."
    );
    throw err;
  }
}
