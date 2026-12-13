import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  AudioPresets,
  DisconnectReason,
  RemoteAudioTrack,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type Room,
} from "livekit-client";
import {
  AudioCaptureError,
  JAMSYNC_AUDIO_CAPTURE_OPTIONS,
  JAMSYNC_AUDIO_JITTER_BUFFER_TARGET_MS,
  JAMSYNC_AUDIO_PUBLISH_DEFAULTS,
  JAMSYNC_AUDIO_TARGET_BITRATE_BPS,
  captureDeviceAudioForBroadcast,
  configureLowLatencyAudioReceiver,
  connectToLiveKitRoom,
  createControlledLiveKitReconnector,
  createDefaultLiveKitRoom,
  createLiveKitSessionCoordinator,
  getPublishedAudioTelemetry,
  getSubscribedAudioTelemetry,
  isRecoverableLiveKitDisconnect,
  isStreamingTokenExpired,
  publishAudioTrackSafely,
  resolveAudioPublishOptions,
  resolveLiveKitServerUrl,
} from "../src/lib/livekit";
import {
  attachRemoteStreamToAudio,
  detachAudioElement,
  syncAudioElementSettings,
  unlockAudioPlayback,
  type PlaybackAudioElement,
} from "../src/lib/audioPlayback";
import type { RealtimeConnectionState, StreamingTokenResponse } from "../src/types/jamsync";

// Minimal MediaStream polyfill for Node unit test environment
class FakeMediaStream {
  tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) {
    this.tracks = tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === "audio");
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === "video");
  }
}

if (typeof (globalThis as unknown as { MediaStream?: unknown }).MediaStream === "undefined") {
  (globalThis as unknown as { MediaStream: unknown }).MediaStream = FakeMediaStream;
}

function createFakeTrack(
  kind: "audio" | "video",
  label = "Spotify Tab Audio",
  readyState: MediaStreamTrackState = "live"
) {
  let stopped = false;
  const track = {
    kind,
    label,
    readyState,
    onended: null as (() => void) | null,
    onmute: null as (() => void) | null,
    onunmute: null as (() => void) | null,
    stop() {
      stopped = true;
      track.readyState = "ended";
    },
    isStopped() {
      return stopped;
    },
  };
  return track as unknown as MediaStreamTrack & { isStopped: () => boolean };
}

class FakeRoom extends EventEmitter {
  canPlaybackAudio = true;
  remoteParticipants = new Map<string, { audioTrackPublications: Map<string, unknown> }>();
  localParticipant = {
    permissions: { canPublish: true } as { canPublish: boolean } | undefined,
    audioTrackPublications: new Map<string, unknown>(),
    published: [] as Array<{ track: LocalAudioTrack; options?: unknown }>,
    async publishTrack(track: LocalAudioTrack, options?: unknown) {
      this.audioTrackPublications.set("pub-1", { track });
      this.published.push({ track, options });
    },
  };
  connectCalls: Array<{ url: string; token: string; options?: unknown }> = [];
  disconnectCalls = 0;
  shouldFailConnect = false;
  connectGate: Promise<void> | null = null;

  async connect(url: string, token: string, options?: unknown) {
    this.connectCalls.push({ url, token, options });
    if (this.connectGate) {
      await this.connectGate;
    }
    if (this.shouldFailConnect) {
      throw new Error("Connection refused");
    }
    this.emit(RoomEvent.Connected);
  }

  async disconnect() {
    this.disconnectCalls += 1;
    this.emit(RoomEvent.Disconnected, DisconnectReason.CLIENT_INITIATED);
  }
}

const sampleToken: StreamingTokenResponse = {
  token: "lk-jwt-stub",
  livekitUrl: "ws://localhost:7880",
  roomName: "JAM-TEST1",
  identity: "participant-1",
  canPublish: true,
  canSubscribe: true,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }],
};

test("captureDeviceAudioForBroadcast stops video tracks, attaches lifecycle hooks, and cleans up idempotently", async () => {
  const videoTrack = createFakeTrack("video", "Screen");
  const audioTrack = createFakeTrack("audio", "Spotify Web Player");
  let localTrackStopped = false;
  let endedFired = 0;
  const muteStates: boolean[] = [];

  const result = await captureDeviceAudioForBroadcast({
    mediaDevices: {
      getDisplayMedia: async () =>
        new FakeMediaStream([videoTrack, audioTrack]) as unknown as MediaStream,
    },
    createLocalAudioTrack: (raw) =>
      ({
        mediaStreamTrack: raw,
        stop() {
          localTrackStopped = true;
        },
      }) as unknown as LocalAudioTrack,
    createMediaStream: (tracks) => new FakeMediaStream(tracks) as unknown as MediaStream,
    onTrackEnded: () => {
      endedFired += 1;
    },
    onTrackMuteChanged: (muted) => {
      muteStates.push(muted);
    },
  });

  assert.equal(videoTrack.isStopped(), true);
  assert.equal(audioTrack.isStopped(), false);
  assert.equal(result.sourceLabel, "Spotify Web Player");

  audioTrack.onmute?.(new Event("mute"));
  audioTrack.onunmute?.(new Event("unmute"));
  audioTrack.onended?.(new Event("ended"));
  assert.deepEqual(muteStates, [true, false]);
  assert.equal(endedFired, 1);

  result.stopDisplayStream();
  result.stopDisplayStream(); // Idempotent second call
  assert.equal(audioTrack.isStopped(), true);
  assert.equal(localTrackStopped, true);
  assert.equal(audioTrack.onended, null);
  assert.equal(audioTrack.onmute, null);
});

test("captureDeviceAudioForBroadcast throws NO_AUDIO_TRACK and never falls back to mic when user shares without audio", async () => {
  const videoTrack = createFakeTrack("video", "Window");

  await assert.rejects(
    () =>
      captureDeviceAudioForBroadcast({
        mediaDevices: {
          getDisplayMedia: async () =>
            new FakeMediaStream([videoTrack]) as unknown as MediaStream,
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof AudioCaptureError);
      assert.equal(err.code, "NO_AUDIO_TRACK");
      assert.equal(videoTrack.isStopped(), true);
      return true;
    }
  );
});

test("captureDeviceAudioForBroadcast maps NotAllowedError, AbortError, and InvalidStateError to PERMISSION_DENIED with actionable guidance", async () => {
  for (const errorName of ["NotAllowedError", "AbortError", "InvalidStateError"]) {
    await assert.rejects(
      () =>
        captureDeviceAudioForBroadcast({
          mediaDevices: {
            getDisplayMedia: async () => {
              const err = new Error(`Rejected with ${errorName}`);
              err.name = errorName;
              throw err;
            },
          },
        }),
      (err: unknown) => {
        assert.ok(err instanceof AudioCaptureError);
        assert.equal(err.code, "PERMISSION_DENIED");
        assert.ok(err.guidance.length > 0);
        return true;
      }
    );
  }
});

test("captureDeviceAudioForBroadcast throws UNSUPPORTED_BROWSER when getDisplayMedia is unavailable or NotSupportedError occurs", async () => {
  await assert.rejects(
    () =>
      captureDeviceAudioForBroadcast({
        mediaDevices: {} as unknown as Pick<MediaDevices, "getDisplayMedia">,
      }),
    (err: unknown) => err instanceof AudioCaptureError && err.code === "UNSUPPORTED_BROWSER"
  );

  await assert.rejects(
    () =>
      captureDeviceAudioForBroadcast({
        mediaDevices: {
          getDisplayMedia: async () => {
            const err = new Error("Not supported");
            err.name = "NotSupportedError";
            throw err;
          },
        },
      }),
    (err: unknown) => err instanceof AudioCaptureError && err.code === "UNSUPPORTED_BROWSER"
  );
});

test("publishAudioTrackSafely publishes with ScreenShareAudio source, prevents duplicate publishing, and blocks listeners", async () => {
  const fakeRoom = new FakeRoom();
  const track = { sid: "t-1" } as unknown as LocalAudioTrack;

  await publishAudioTrackSafely(fakeRoom as unknown as Room, track);
  assert.equal(fakeRoom.localParticipant.published.length, 1);
  assert.deepEqual(
    (fakeRoom.localParticipant.published[0].options as { source?: Track.Source; forceStereo?: boolean }),
    {
      name: "jamsync-tab-audio",
      source: Track.Source.ScreenShareAudio,
      audioPreset: AudioPresets.musicHighQualityStereo,
      forceStereo: true,
      dtx: false,
      red: false,
    }
  );
  assert.equal(
    (fakeRoom.localParticipant.published[0].options as { audioPreset?: { maxBitrate?: number } }).audioPreset
      ?.maxBitrate,
    128_000
  );

  await assert.rejects(
    () => publishAudioTrackSafely(fakeRoom as unknown as Room, track),
    (err: unknown) => err instanceof AudioCaptureError && err.code === "PUBLISH_FAILED"
  );

  const listenerRoom = new FakeRoom();
  listenerRoom.localParticipant.permissions = { canPublish: false };
  await assert.rejects(
    () => publishAudioTrackSafely(listenerRoom as unknown as Room, track),
    (err: unknown) => err instanceof AudioCaptureError && err.code === "PUBLISH_FAILED"
  );
});

test("connectToLiveKitRoom clears stale remote tracks on TrackUnpublished, ParticipantDisconnected, and Reconnected", async () => {
  const fakeRoom = new FakeRoom();
  const rawTrack = createFakeTrack("audio", "YouTube Tab");
  const fakeRemoteTrack = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(fakeRemoteTrack, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(fakeRemoteTrack, "sid", { value: "sid-yt-1" });
  Object.defineProperty(fakeRemoteTrack, "mediaStreamTrack", { value: rawTrack });

  const pubs = new Map([
    [
      "sid-yt-1",
      {
        trackSid: "sid-yt-1",
        isSubscribed: true,
        isMuted: false,
        track: fakeRemoteTrack,
      },
    ],
  ]);
  fakeRoom.remoteParticipants.set("host-1", { audioTrackPublications: pubs });

  let subscribed = 0;
  let unsubscribed = 0;
  await connectToLiveKitRoom(
    sampleToken,
    {
      onRemoteAudioSubscribed: () => {
        subscribed += 1;
      },
      onRemoteAudioUnsubscribed: () => {
        unsubscribed += 1;
      },
    },
    () => fakeRoom as unknown as Room
  );

  assert.equal(subscribed, 1);

  // Simulate host stopping broadcast while listener is reconnecting
  fakeRoom.remoteParticipants.clear();
  fakeRoom.emit(RoomEvent.Reconnected);
  assert.equal(unsubscribed, 1);

  // Re-attach and verify ParticipantDisconnected clears it cleanly
  fakeRoom.remoteParticipants.set("host-1", { audioTrackPublications: pubs });
  fakeRoom.emit(RoomEvent.TrackSubscribed, fakeRemoteTrack, { trackSid: "sid-yt-1", isMuted: false });
  assert.equal(subscribed, 2);

  fakeRoom.emit(RoomEvent.ParticipantDisconnected, { audioTrackPublications: pubs });
  assert.equal(unsubscribed, 2);

  // TrackUnpublished clears active track as well
  fakeRoom.emit(RoomEvent.TrackSubscribed, fakeRemoteTrack, { trackSid: "sid-yt-1", isMuted: false });
  fakeRoom.emit(RoomEvent.TrackUnpublished, { kind: Track.Kind.Audio, trackSid: "sid-yt-1" });
  assert.equal(unsubscribed, 3);
});

test("connectToLiveKitRoom attaches existing tracks for late joiners, deduplicates subscriptions, and handles reconnection & playback failure", async () => {
  const fakeRoom = new FakeRoom();
  const rawTrack = createFakeTrack("audio", "Host Audio");
  const fakeRemoteTrack = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(fakeRemoteTrack, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(fakeRemoteTrack, "sid", { value: "sid-host-1" });
  Object.defineProperty(fakeRemoteTrack, "mediaStreamTrack", { value: rawTrack });

  fakeRoom.remoteParticipants.set("host-1", {
    audioTrackPublications: new Map([
      [
        "sid-host-1",
        {
          trackSid: "sid-host-1",
          isSubscribed: true,
          isMuted: false,
          track: fakeRemoteTrack,
        },
      ],
    ]),
  });

  const states: RealtimeConnectionState[] = [];
  let subscribedCount = 0;
  let unsubscribedCount = 0;
  const mutedEvents: boolean[] = [];
  const playbackStates: boolean[] = [];

  await connectToLiveKitRoom(
    sampleToken,
    {
      onRemoteAudioSubscribed: () => {
        subscribedCount += 1;
      },
      onRemoteAudioUnsubscribed: () => {
        unsubscribedCount += 1;
      },
      onRemoteAudioMutedChanged: (muted) => {
        mutedEvents.push(muted);
      },
      onAudioPlaybackStatusChanged: (canPlay) => {
        playbackStates.push(canPlay);
      },
      onConnectionStateChanged: (state) => {
        states.push(state);
      },
    },
    () => fakeRoom as unknown as Room
  );

  // Attached once on Connected; duplicate TrackSubscribed for same SID must be ignored
  assert.equal(subscribedCount, 1);
  fakeRoom.emit(RoomEvent.TrackSubscribed, fakeRemoteTrack, { trackSid: "sid-host-1", isMuted: false });
  assert.equal(subscribedCount, 1);

  // Autoplay blocked / playback status change propagation
  fakeRoom.canPlaybackAudio = false;
  fakeRoom.emit(RoomEvent.AudioPlaybackStatusChanged);
  assert.deepEqual(playbackStates, [true, false]);

  // Host mutes / unmutes track
  fakeRoom.emit(RoomEvent.TrackMuted, { kind: Track.Kind.Audio, trackSid: "sid-host-1" });
  fakeRoom.emit(RoomEvent.TrackUnmuted, { kind: Track.Kind.Audio, trackSid: "sid-host-1" });
  assert.deepEqual(mutedEvents, [false, true, false]);

  // Reconnecting -> Reconnected lifecycle
  fakeRoom.emit(RoomEvent.Reconnecting);
  fakeRoom.emit(RoomEvent.Reconnected);
  fakeRoom.emit(RoomEvent.TrackUnsubscribed, fakeRemoteTrack, { trackSid: "sid-host-1" });
  fakeRoom.emit(RoomEvent.Disconnected, "CLIENT_INITIATED");

  assert.equal(unsubscribedCount, 2); // 1 on TrackUnsubscribed + 1 on Disconnected
  assert.deepEqual(states, ["connecting", "connected", "reconnecting", "connected", "disconnected"]);
});

test("connectToLiveKitRoom transitions to failed state on connection error", async () => {
  const fakeRoom = new FakeRoom();
  fakeRoom.shouldFailConnect = true;
  const states: RealtimeConnectionState[] = [];

  await assert.rejects(() =>
    connectToLiveKitRoom(
      sampleToken,
      {
        onRemoteAudioSubscribed: () => undefined,
        onRemoteAudioUnsubscribed: () => undefined,
        onConnectionStateChanged: (s) => states.push(s),
      },
      () => fakeRoom as unknown as Room
    )
  );

  assert.deepEqual(states, ["connecting", "failed"]);
});

test("connectToLiveKitRoom omits rtcConfig override when iceServers is empty for LiveKit Cloud", async () => {
  const cloudRoom = new FakeRoom();
  await connectToLiveKitRoom(
    { ...sampleToken, livekitUrl: "wss://example.livekit.cloud", iceServers: [] },
    {
      onRemoteAudioSubscribed: () => undefined,
      onRemoteAudioUnsubscribed: () => undefined,
    },
    () => cloudRoom as unknown as Room
  );

  assert.equal(cloudRoom.connectCalls.length, 1);
  assert.equal(cloudRoom.connectCalls[0].options, undefined);
});

test("captureDeviceAudioForBroadcast requests stereo 48kHz audio without DSP and rejects pre-ended tracks cleanly", async () => {
  let capturedConstraints: DisplayMediaStreamOptions | undefined;
  const endedAudioTrack = createFakeTrack("audio", "Closed Tab", "ended");

  await assert.rejects(
    () =>
      captureDeviceAudioForBroadcast({
        mediaDevices: {
          getDisplayMedia: async (constraints) => {
            capturedConstraints = constraints;
            return new FakeMediaStream([endedAudioTrack]) as unknown as MediaStream;
          },
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof AudioCaptureError);
      assert.equal(err.code, "TRACK_ENDED");
      assert.equal(endedAudioTrack.isStopped(), true);
      return true;
    }
  );

  assert.equal(capturedConstraints?.video, true);
  assert.deepEqual(capturedConstraints?.audio, {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 2,
    sampleRate: 48000,
  });
});

test("connectToLiveKitRoom ignores video tracks, replaces old audio SID cleanly, and propagates MediaDevicesError", async () => {
  const fakeRoom = new FakeRoom();
  const track1 = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(track1, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(track1, "sid", { value: "sid-1" });
  Object.defineProperty(track1, "mediaStreamTrack", { value: createFakeTrack("audio", "Tab 1") });

  const track2 = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(track2, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(track2, "sid", { value: "sid-2" });
  Object.defineProperty(track2, "mediaStreamTrack", { value: createFakeTrack("audio", "Tab 2") });

  const videoTrack = { kind: Track.Kind.Video, sid: "vid-1" };

  const subscribedSids: string[] = [];
  let unsubscribedCount = 0;
  const states: RealtimeConnectionState[] = [];

  await connectToLiveKitRoom(
    sampleToken,
    {
      onRemoteAudioSubscribed: (_t, _s, sid) => subscribedSids.push(sid),
      onRemoteAudioUnsubscribed: () => {
        unsubscribedCount += 1;
      },
      onConnectionStateChanged: (s) => states.push(s),
    },
    () => fakeRoom as unknown as Room
  );

  fakeRoom.emit(RoomEvent.TrackSubscribed, videoTrack, { trackSid: "vid-1" });
  assert.deepEqual(subscribedSids, []);

  fakeRoom.emit(RoomEvent.TrackSubscribed, track1, { trackSid: "sid-1", isMuted: false });
  fakeRoom.emit(RoomEvent.TrackSubscribed, track2, { trackSid: "sid-2", isMuted: false });
  // Stale unsubscribe for sid-1 must not tear down active sid-2
  fakeRoom.emit(RoomEvent.TrackUnsubscribed, track1, { trackSid: "sid-1" });

  assert.deepEqual(subscribedSids, ["sid-1", "sid-2"]);
  assert.equal(unsubscribedCount, 0);

  fakeRoom.emit(RoomEvent.MediaDevicesError, new Error("Device busy"));
  assert.equal(states.at(-1), "failed");
});

test("audioPlayback helpers handle volume clamping, autoplay blocking, user-gesture unlock, and cleanup", async () => {
  let playShouldFail = true;
  let paused = false;
  const fakeAudio: PlaybackAudioElement = {
    srcObject: null,
    volume: 1,
    muted: false,
    async play() {
      if (playShouldFail) {
        throw new Error("NotAllowedError");
      }
      paused = false;
    },
    pause() {
      paused = true;
    },
  };

  const stream = new FakeMediaStream([createFakeTrack("audio", "YouTube")]) as unknown as MediaStream;
  const initialResult = await attachRemoteStreamToAudio(fakeAudio, stream, { volume: 1.4, muted: false });
  assert.equal(initialResult.autoplayBlocked, true);
  assert.equal(fakeAudio.volume, 1);
  assert.equal(fakeAudio.srcObject, stream);

  let resumedRoomAudio = 0;
  playShouldFail = false;
  const unlockedResult = await unlockAudioPlayback(
    fakeAudio,
    async () => {
      resumedRoomAudio += 1;
    },
    { volume: 0.4, muted: false }
  );
  assert.equal(resumedRoomAudio, 1);
  assert.equal(unlockedResult.autoplayBlocked, false);
  assert.equal(fakeAudio.volume, 0.4);

  syncAudioElementSettings(fakeAudio, { volume: 0.7, muted: true });
  assert.equal(fakeAudio.muted, true);
  assert.equal(fakeAudio.volume, 0);

  detachAudioElement(fakeAudio);
  assert.equal(paused, true);
  assert.equal(fakeAudio.srcObject, null);
});

test("resolveLiveKitServerUrl normalizes wss URLs, prefers backend URL, and blocks insecure ws on HTTPS pages", () => {
  assert.equal(
    resolveLiveKitServerUrl("wss://jamsync-prod.livekit.cloud/", "ws://localhost:7880", "https:"),
    "wss://jamsync-prod.livekit.cloud"
  );
  assert.equal(resolveLiveKitServerUrl(undefined, "wss://fallback.livekit.cloud/", "https:"), "wss://fallback.livekit.cloud");
  assert.throws(() => resolveLiveKitServerUrl("ws://localhost:7880", undefined, "https:"), /Insecure ws:\/\//i);
  assert.throws(() => resolveLiveKitServerUrl("http://localhost:7880", undefined, "http:"), /must start with wss:\/\/ or ws:\/\//i);
});

test("short-lived LiveKit token expiry check rejects stale tokens before connect", async () => {
  const expiredToken: StreamingTokenResponse = {
    ...sampleToken,
    expiresAt: new Date(Date.now() - 10_000).toISOString(),
  };
  assert.equal(isStreamingTokenExpired(expiredToken), true);
  assert.equal(isStreamingTokenExpired(sampleToken), false);

  const fakeRoom = new FakeRoom();
  await assert.rejects(
    () =>
      connectToLiveKitRoom(
        expiredToken,
        {
          onRemoteAudioSubscribed: () => {},
          onRemoteAudioUnsubscribed: () => {},
        },
        () => fakeRoom as unknown as Room
      ),
    /expired/i
  );
  assert.equal(fakeRoom.connectCalls.length, 0);
});

test("controlled LiveKit reconnector fetches fresh token, preserves identity, and aborts for kicked/ended rooms", async () => {
  assert.equal(isRecoverableLiveKitDisconnect(DisconnectReason.PARTICIPANT_REMOVED), false);
  assert.equal(isRecoverableLiveKitDisconnect(DisconnectReason.ROOM_DELETED), false);
  assert.equal(isRecoverableLiveKitDisconnect(DisconnectReason.CLIENT_INITIATED), false);
  assert.equal(isRecoverableLiveKitDisconnect(DisconnectReason.SERVER_SHUTDOWN), true);
  assert.equal(isRecoverableLiveKitDisconnect(DisconnectReason.SIGNAL_CLOSE), true);

  // 1. Transient failure retries with newly issued token from backend
  let fetchCount = 0;
  let connectedTokenValue = "";
  const recoverable = createControlledLiveKitReconnector({
    fetchToken: async () => {
      fetchCount += 1;
      return { ...sampleToken, token: `fresh-token-${fetchCount}` };
    },
    connectWithToken: async (tok) => {
      if (fetchCount === 1) {
        throw new Error("Transient transport failure");
      }
      connectedTokenValue = tok.token;
    },
    shouldContinue: () => true,
    expectedIdentity: () => "participant-1",
    maxAttempts: 3,
    baseDelayMs: 0,
  });

  const recovered = await recoverable.trigger();
  assert.equal(recovered, true);
  assert.equal(fetchCount, 2);
  assert.equal(connectedTokenValue, "fresh-token-2");

  // 2. Removed/ended terminal errors (403/409) abort immediately without retrying
  let terminalFetchAttempts = 0;
  let terminalCallbackFired = 0;
  const aborted = createControlledLiveKitReconnector({
    fetchToken: async () => {
      terminalFetchAttempts += 1;
      const err = new Error("Forbidden") as Error & { status: number };
      err.status = 403;
      throw err;
    },
    connectWithToken: async () => {},
    shouldContinue: () => true,
    onTerminalFailure: () => {
      terminalCallbackFired += 1;
    },
    maxAttempts: 3,
    baseDelayMs: 0,
  });

  const abortedResult = await aborted.trigger();
  assert.equal(abortedResult, false);
  assert.equal(terminalFetchAttempts, 1);
  assert.equal(terminalCallbackFired, 1);

  // 3. Identity mismatch is refused cleanly
  let identityMismatchExhausted = 0;
  const mismatch = createControlledLiveKitReconnector({
    fetchToken: async () => ({ ...sampleToken, identity: "different-identity" }),
    connectWithToken: async () => {
      throw new Error("Should not connect on wrong identity");
    },
    shouldContinue: () => true,
    expectedIdentity: () => "participant-1",
    maxAttempts: 1,
    baseDelayMs: 0,
    onRetryExhausted: () => {
      identityMismatchExhausted += 1;
    },
  });
  assert.equal(await mismatch.trigger(), false);
  assert.equal(identityMismatchExhausted, 1);
});

test("RoomEvent.ParticipantPermissionsChanged notifies local permission downgrade immediately", async () => {
  const fakeRoom = new FakeRoom();
  const permUpdates: boolean[] = [];

  await connectToLiveKitRoom(
    sampleToken,
    {
      onRemoteAudioSubscribed: () => {},
      onRemoteAudioUnsubscribed: () => {},
      onLocalPermissionsChanged: (canPublish) => permUpdates.push(canPublish),
    },
    () => fakeRoom as unknown as Room
  );

  fakeRoom.localParticipant.permissions = { canPublish: false };
  fakeRoom.emit(RoomEvent.ParticipantPermissionsChanged, { canPublish: true }, fakeRoom.localParticipant);

  assert.deepEqual(permUpdates, [false]);
});

test("session coordinator clears stale host broadcast state on recoverable disconnect and allows re-sharing after reconnect", async () => {
  const rooms: FakeRoom[] = [];
  let tokenCounter = 0;
  let isBroadcasting = true;
  let publishedTrack: LocalAudioTrack | null = ({ stop() {} } as unknown as LocalAudioTrack);
  let captureStoppedCount = 0;
  let disconnectCleanupCount = 0;
  const states: RealtimeConnectionState[] = [];

  const coordinator = createLiveKitSessionCoordinator({
    fetchToken: async () => {
      tokenCounter += 1;
      return { ...sampleToken, token: `host-token-${tokenCounter}` };
    },
    roomFactory: () => {
      const r = new FakeRoom();
      rooms.push(r);
      return r as unknown as Room;
    },
    onBroadcastDisconnected: () => {
      disconnectCleanupCount += 1;
      if (isBroadcasting || publishedTrack) {
        captureStoppedCount += 1;
        publishedTrack = null;
        isBroadcasting = false;
      }
    },
    callbacks: {
      onRemoteAudioSubscribed: () => {},
      onRemoteAudioUnsubscribed: () => {},
      onConnectionStateChanged: (s) => states.push(s),
    },
    maxReconnectAttempts: 3,
    baseReconnectDelayMs: 0,
  });

  await coordinator.connect();
  assert.equal(rooms.length, 1);

  const initialTrack = publishedTrack!;
  await publishAudioTrackSafely(rooms[0] as unknown as Room, initialTrack);
  assert.equal(rooms[0].localParticipant.audioTrackPublications.size, 1);

  // Recoverable SIGNAL_CLOSE disconnect while host is broadcasting
  rooms[0].emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
  // Wait for async reconnector tick
  await new Promise((r) => setTimeout(r, 20));

  // Local broadcast state is cleared without auto-restarting capture, and new room reconnected cleanly
  assert.equal(disconnectCleanupCount, 1);
  assert.equal(captureStoppedCount, 1);
  assert.equal(isBroadcasting, false);
  assert.equal(publishedTrack, null);
  assert.equal(rooms.length, 2);
  assert.equal(coordinator.getActiveRoom(), rooms[1] as unknown as Room);
  assert.equal(tokenCounter, 2);
  assert.equal(rooms[1].localParticipant.audioTrackPublications.size, 0);
  assert.equal(states.at(-1), "connected");

  // Host can explicitly start sharing again on the new connected Room
  const secondTrack = ({ stop() {} } as unknown as LocalAudioTrack);
  await publishAudioTrackSafely(coordinator.getActiveRoom()!, secondTrack);
  assert.equal(rooms[1].localParticipant.audioTrackPublications.size, 1);

  await coordinator.dispose();
});

test("DUPLICATE_IDENTITY clears host broadcast state and does not trigger auto-reconnect", async () => {
  const rooms: FakeRoom[] = [];
  let tokenFetches = 0;
  let isBroadcasting = true;
  let publishedTrack: LocalAudioTrack | null = ({ stop() {} } as unknown as LocalAudioTrack);
  let duplicateBannerCount = 0;

  const coordinator = createLiveKitSessionCoordinator({
    fetchToken: async () => {
      tokenFetches += 1;
      return sampleToken;
    },
    roomFactory: () => {
      const r = new FakeRoom();
      rooms.push(r);
      return r as unknown as Room;
    },
    onBroadcastDisconnected: () => {
      isBroadcasting = false;
      publishedTrack = null;
    },
    onDuplicateIdentityDisconnect: () => {
      duplicateBannerCount += 1;
    },
    callbacks: {
      onRemoteAudioSubscribed: () => {},
      onRemoteAudioUnsubscribed: () => {},
    },
    maxReconnectAttempts: 3,
    baseReconnectDelayMs: 0,
  });

  await coordinator.connect();
  rooms[0].emit(RoomEvent.Disconnected, DisconnectReason.DUPLICATE_IDENTITY);
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(isBroadcasting, false);
  assert.equal(publishedTrack, null);
  assert.equal(duplicateBannerCount, 1);
  assert.equal(tokenFetches, 1);
  assert.equal(rooms.length, 1);
  assert.equal(coordinator.isReconnecting(), false);
  assert.equal(coordinator.getActiveRoom(), null);

  await coordinator.dispose();
});

test("invalidate cancels pending backoff timers and prevents older reconnect from replacing a newer room", async () => {
  // 1. Newer invalidate() clears pending backoff timer immediately without launching attempt 2
  let timerAttempts = 0;
  let retryExhaustedCount = 0;
  const reconnector = createControlledLiveKitReconnector({
    fetchToken: async () => {
      timerAttempts += 1;
      throw new Error("Transient fetch failure");
    },
    connectWithToken: async () => {},
    shouldContinue: () => true,
    onRetryExhausted: () => {
      retryExhaustedCount += 1;
    },
    maxAttempts: 3,
    baseDelayMs: 5000,
  });

  const pendingReconnect = reconnector.trigger();
  await new Promise((r) => setTimeout(r, 15));
  // Invalidate while sleeping on the 5s backoff timer
  reconnector.invalidate();
  const res = await pendingReconnect;
  assert.equal(res, false);
  assert.equal(timerAttempts, 1);
  assert.equal(retryExhaustedCount, 0);

  // 2. Concurrent disconnect + role-change connect ensures stale in-flight reconnect never overwrites or disconnects newer Room
  const rooms: FakeRoom[] = [];
  let releaseOldFetch!: (t: StreamingTokenResponse) => void;
  const stalledFetch = new Promise<StreamingTokenResponse>((resolve) => {
    releaseOldFetch = resolve;
  });
  let fetchSeq = 0;
  const states: RealtimeConnectionState[] = [];
  const subscribedSids: string[] = [];

  const coordinator = createLiveKitSessionCoordinator({
    fetchToken: () => {
      fetchSeq += 1;
      const callIdx = fetchSeq;
      if (callIdx === 2) {
        // Stalled reconnect token fetch from disconnect at epoch 1
        return stalledFetch;
      }
      return Promise.resolve({ ...sampleToken, token: `tok-${callIdx}` });
    },
    roomFactory: () => {
      const r = new FakeRoom();
      rooms.push(r);
      return r as unknown as Room;
    },
    callbacks: {
      onRemoteAudioSubscribed: (_t, _s, sid) => subscribedSids.push(sid),
      onRemoteAudioUnsubscribed: () => {},
      onConnectionStateChanged: (s) => states.push(s),
    },
    maxReconnectAttempts: 3,
    baseReconnectDelayMs: 0,
  });

  // Initial connect (epoch 1 -> rooms[0])
  await coordinator.connect();
  assert.equal(coordinator.getActiveRoom(), rooms[0] as unknown as Room);

  // Recoverable disconnect starts stale reconnect (fetch #2 hangs)
  rooms[0].emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchSeq, 2);

  // Concurrent role-change triggers a newer connect() (epoch 2 -> fetch #3 -> rooms[1])
  await coordinator.connect();
  assert.equal(coordinator.getActiveRoom(), rooms[1] as unknown as Room);
  assert.equal(rooms[1].disconnectCalls, 0);

  // Now release the stalled fetch #2 from epoch 1
  releaseOldFetch({ ...sampleToken, token: "stale-tok-2" });
  await new Promise((r) => setTimeout(r, 20));

  // Newer room stays intact, never replaced or disconnected, and no extra Room was created
  assert.equal(rooms.length, 2);
  assert.equal(coordinator.getActiveRoom(), rooms[1] as unknown as Room);
  assert.equal(rooms[1].disconnectCalls, 0);

  // Listener playback remains functional on the winning Room
  const remoteTrack = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(remoteTrack, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(remoteTrack, "sid", { value: "sid-live" });
  Object.defineProperty(remoteTrack, "mediaStreamTrack", { value: createFakeTrack("audio", "Host Audio") });
  rooms[1].emit(RoomEvent.TrackSubscribed, remoteTrack, { trackSid: "sid-live", isMuted: false });
  assert.deepEqual(subscribedSids, ["sid-live"]);

  await coordinator.dispose();
  assert.equal(rooms[1].disconnectCalls, 1);
  assert.ok(states.includes("connected"));
});

test("outdated in-flight Room.connect self-disconnects cleanly when superseded mid-connect", async () => {
  const rooms: FakeRoom[] = [];
  let releaseOldConnect!: () => void;
  const gatedConnect = new Promise<void>((resolve) => {
    releaseOldConnect = resolve;
  });
  let tokenNum = 0;

  const coordinator = createLiveKitSessionCoordinator({
    fetchToken: async () => {
      tokenNum += 1;
      return { ...sampleToken, token: `tok-${tokenNum}` };
    },
    roomFactory: () => {
      const r = new FakeRoom();
      if (rooms.length === 0) {
        r.connectGate = gatedConnect;
      }
      rooms.push(r);
      return r as unknown as Room;
    },
    callbacks: {
      onRemoteAudioSubscribed: () => {},
      onRemoteAudioUnsubscribed: () => {},
    },
  });

  // Start slow first connect (epoch 1 -> rooms[0], gated in room.connect)
  const firstConnectPromise = coordinator.connect();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rooms.length, 1);

  // Newer connect supersedes while rooms[0].connect() is still pending (epoch 2 -> rooms[1])
  await coordinator.connect();
  assert.equal(rooms.length, 2);
  assert.equal(coordinator.getActiveRoom(), rooms[1] as unknown as Room);

  // Now slow rooms[0].connect() finally resolves
  releaseOldConnect();
  const firstResult = await firstConnectPromise;

  assert.equal(firstResult, false);
  assert.equal(rooms[0].disconnectCalls, 1); // Self-disconnected cleanly
  assert.equal(rooms[1].disconnectCalls, 0); // Newer room untouched
  assert.equal(coordinator.getActiveRoom(), rooms[1] as unknown as Room);

  await coordinator.dispose();
});

test("128 kbps stereo Opus constants and default Room publish options are configured cleanly", () => {
  assert.equal(JAMSYNC_AUDIO_TARGET_BITRATE_BPS, 128_000);
  assert.equal(JAMSYNC_AUDIO_PUBLISH_DEFAULTS.audioPreset, AudioPresets.musicHighQualityStereo);
  assert.equal(JAMSYNC_AUDIO_PUBLISH_DEFAULTS.forceStereo, true);
  assert.equal(JAMSYNC_AUDIO_PUBLISH_DEFAULTS.dtx, false);
  assert.equal(JAMSYNC_AUDIO_PUBLISH_DEFAULTS.red, false);
  assert.deepEqual(JAMSYNC_AUDIO_CAPTURE_OPTIONS, {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 2,
    sampleRate: 48000,
  });

  const room = createDefaultLiveKitRoom();
  assert.equal(room.options.adaptiveStream, false);
  assert.equal(room.options.dynacast, false);
  assert.equal(room.options.publishDefaults?.audioPreset?.maxBitrate, 128_000);
  assert.equal(room.options.publishDefaults?.forceStereo, true);
  assert.equal(room.options.publishDefaults?.dtx, false);
  assert.equal(room.options.publishDefaults?.red, false);
  assert.equal(room.options.audioCaptureDefaults?.echoCancellation, false);
  assert.equal(room.options.audioCaptureDefaults?.noiseSuppression, false);
  assert.equal(room.options.audioCaptureDefaults?.autoGainControl, false);
});

test("captureDeviceAudioForBroadcast requests stereo raw constraints and falls back gracefully on OverconstrainedError", async () => {
  const videoTrack = createFakeTrack("video", "Screen");
  const audioTrack = createFakeTrack("audio", "YouTube Music");
  const seenConstraints: Array<DisplayMediaStreamOptions | undefined> = [];

  const result = await captureDeviceAudioForBroadcast({
    mediaDevices: {
      getDisplayMedia: async (constraints) => {
        seenConstraints.push(constraints);
        if (seenConstraints.length === 1) {
          const err = new Error("Unsupported sampleRate");
          err.name = "OverconstrainedError";
          throw err;
        }
        return new FakeMediaStream([videoTrack, audioTrack]) as unknown as MediaStream;
      },
    },
    createLocalAudioTrack: (raw) =>
      ({
        mediaStreamTrack: raw,
        stop() {
          raw.stop();
        },
      }) as unknown as LocalAudioTrack,
    createMediaStream: (tracks) => new FakeMediaStream(tracks) as unknown as MediaStream,
  });

  assert.equal(seenConstraints.length, 2);
  assert.deepEqual(seenConstraints[0]?.audio, JAMSYNC_AUDIO_CAPTURE_OPTIONS);
  assert.deepEqual(seenConstraints[1]?.audio, {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  result.stopDisplayStream();
});

test("resolveAudioPublishOptions preserves stereo when supported and adapts gracefully for mono sources", () => {
  const stereoTrack = {
    mediaStreamTrack: { getSettings: () => ({ channelCount: 2 }) },
  } as unknown as LocalAudioTrack;
  const monoTrack = {
    mediaStreamTrack: { getSettings: () => ({ channelCount: 1 }) },
  } as unknown as LocalAudioTrack;
  const unknownChannelsTrack = {
    mediaStreamTrack: { getSettings: () => ({}) },
  } as unknown as LocalAudioTrack;

  assert.equal(resolveAudioPublishOptions(stereoTrack).forceStereo, true);
  assert.equal(resolveAudioPublishOptions(unknownChannelsTrack).forceStereo, true);
  assert.equal(resolveAudioPublishOptions(monoTrack).forceStereo, false);
  assert.equal(resolveAudioPublishOptions(monoTrack).audioPreset?.maxBitrate, 128_000);
  assert.equal(resolveAudioPublishOptions(stereoTrack).red, false);
  assert.equal(resolveAudioPublishOptions(stereoTrack).dtx, false);
});

test("getPublishedAudioTelemetry reads Opus codec, stereo channels, maxBitrate, and computes measured bps", async () => {
  const sampleStats = new Map<string, Record<string, unknown>>([
    [
      "CODEC_1",
      {
        id: "CODEC_1",
        type: "codec",
        mimeType: "audio/opus",
        clockRate: 48000,
        channels: 2,
        sdpFmtpLine: "minptime=10;useinbandfec=1;stereo=1",
      },
    ],
    [
      "OUT_1",
      {
        id: "OUT_1",
        type: "outbound-rtp",
        kind: "audio",
        codecId: "CODEC_1",
        bytesSent: 64_000,
        packetsSent: 200,
        targetBitrate: 128_000,
        timestamp: 2000,
      },
    ],
  ]);

  const fakeLocalTrack = {
    sender: {
      getParameters: () => ({ encodings: [{ maxBitrate: 128_000 }] }),
    },
    getRTCStatsReport: async () => sampleStats as unknown as RTCStatsReport,
  } as unknown as LocalAudioTrack;

  const telemetry = await getPublishedAudioTelemetry(fakeLocalTrack, {
    bytesSent: 32_000,
    timestampMs: 1000,
  });

  assert.deepEqual(telemetry, {
    codecMimeType: "audio/opus",
    clockRate: 48000,
    channels: 2,
    sdpFmtpLine: "minptime=10;useinbandfec=1;stereo=1",
    configuredMaxBitrateBps: 128_000,
    targetBitrateBps: 128_000,
    bytesSent: 64_000,
    packetsSent: 200,
    timestampMs: 2000,
    measuredBitrateBps: 256_000,
  });
});

test("configureLowLatencyAudioReceiver sets jitterBufferTarget when supported and connectToLiveKitRoom applies it", async () => {
  assert.equal(JAMSYNC_AUDIO_JITTER_BUFFER_TARGET_MS, 25);

  const receiverWithJb = { jitterBufferTarget: null as number | null };
  assert.equal(
    configureLowLatencyAudioReceiver({ receiver: receiverWithJb as unknown as RTCRtpReceiver }),
    true
  );
  assert.equal(receiverWithJb.jitterBufferTarget, 25);

  const unsupportedReceiver = {};
  assert.equal(
    configureLowLatencyAudioReceiver({ receiver: unsupportedReceiver as unknown as RTCRtpReceiver }),
    false
  );
  assert.equal(configureLowLatencyAudioReceiver(null), false);

  const fakeRoom = new FakeRoom();
  const trackReceiver = { jitterBufferTarget: null as number | null };
  const fakeRemoteTrack = Object.create(RemoteAudioTrack.prototype) as RemoteAudioTrack;
  Object.defineProperty(fakeRemoteTrack, "kind", { value: Track.Kind.Audio });
  Object.defineProperty(fakeRemoteTrack, "sid", { value: "sid-low-lat" });
  Object.defineProperty(fakeRemoteTrack, "mediaStreamTrack", {
    value: createFakeTrack("audio", "Host Tab"),
  });
  Object.defineProperty(fakeRemoteTrack, "receiver", { value: trackReceiver });

  await connectToLiveKitRoom(
    sampleToken,
    {
      onRemoteAudioSubscribed: () => {},
      onRemoteAudioUnsubscribed: () => {},
    },
    () => fakeRoom as unknown as Room
  );

  fakeRoom.emit(RoomEvent.TrackSubscribed, fakeRemoteTrack, {
    trackSid: "sid-low-lat",
    isMuted: false,
  });
  assert.equal(trackReceiver.jitterBufferTarget, 25);
});

test("getSubscribedAudioTelemetry computes interval jitter-buffer, playout, RTT, and rx bitrate deltas", async () => {
  const stats = new Map<string, Record<string, unknown>>([
    [
      "CODEC_RX",
      {
        id: "CODEC_RX",
        type: "codec",
        mimeType: "audio/opus",
        clockRate: 48000,
        channels: 2,
      },
    ],
    [
      "PAIR_1",
      {
        id: "PAIR_1",
        type: "candidate-pair",
        nominated: true,
        state: "succeeded",
        currentRoundTripTime: 0.024,
      },
    ],
    [
      "PLAYOUT_1",
      {
        id: "PLAYOUT_1",
        type: "media-playout",
        kind: "audio",
        totalPlayoutDelay: 4200,
        totalSamplesCount: 100_000,
      },
    ],
    [
      "IN_1",
      {
        id: "IN_1",
        type: "inbound-rtp",
        kind: "audio",
        codecId: "CODEC_RX",
        packetsReceived: 500,
        packetsLost: 0,
        bytesReceived: 80_000,
        jitter: 0.002,
        jitterBufferDelay: 12.5,
        jitterBufferTargetDelay: 10.0,
        jitterBufferEmittedCount: 400,
        concealedSamples: 120,
        concealmentEvents: 1,
        timestamp: 3000,
      },
    ],
  ]);

  const fakeRemoteTrack = {
    getRTCStatsReport: async () => stats as unknown as RTCStatsReport,
  } as unknown as RemoteAudioTrack;

  const telemetry = await getSubscribedAudioTelemetry(fakeRemoteTrack, {
    bytesReceived: 48_000,
    jitterBufferDelaySec: 7.5,
    jitterBufferTargetDelaySec: 5.0,
    jitterBufferEmittedCount: 200,
    totalPlayoutDelaySec: 2100,
    totalPlayoutSamples: 50_000,
    timestampMs: 1000,
  });

  assert.deepEqual(telemetry, {
    codecMimeType: "audio/opus",
    clockRate: 48000,
    channels: 2,
    packetsReceived: 500,
    packetsLost: 0,
    bytesReceived: 80_000,
    jitterMs: 2,
    rttMs: 24,
    jitterBufferDelaySec: 12.5,
    jitterBufferTargetDelaySec: 10,
    jitterBufferEmittedCount: 400,
    totalPlayoutDelaySec: 4200,
    totalPlayoutSamples: 100_000,
    concealedSamples: 120,
    concealmentEvents: 1,
    timestampMs: 3000,
    avgJitterBufferDelayMs: 25,
    avgJitterBufferTargetDelayMs: 25,
    avgPlayoutDelayMs: 42,
    rxBitrateBps: 128_000,
  });
});
