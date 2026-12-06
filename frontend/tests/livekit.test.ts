import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  RemoteAudioTrack,
  RoomEvent,
  Track,
  type LocalAudioTrack,
  type Room,
} from "livekit-client";
import {
  AudioCaptureError,
  captureDeviceAudioForBroadcast,
  connectToLiveKitRoom,
  publishAudioTrackSafely,
} from "../src/lib/livekit";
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

function createFakeTrack(kind: "audio" | "video", label = "Spotify Tab Audio") {
  let stopped = false;
  const track = {
    kind,
    label,
    readyState: "live" as MediaStreamTrackState,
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
  shouldFailConnect = false;

  async connect(url: string, token: string, options?: unknown) {
    this.connectCalls.push({ url, token, options });
    if (this.shouldFailConnect) {
      throw new Error("Connection refused");
    }
    this.emit(RoomEvent.Connected);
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

test("captureDeviceAudioForBroadcast maps NotAllowedError to PERMISSION_DENIED", async () => {
  await assert.rejects(
    () =>
      captureDeviceAudioForBroadcast({
        mediaDevices: {
          getDisplayMedia: async () => {
            const err = new Error("Permission denied");
            err.name = "NotAllowedError";
            throw err;
          },
        },
      }),
    (err: unknown) => {
      assert.ok(err instanceof AudioCaptureError);
      assert.equal(err.code, "PERMISSION_DENIED");
      return true;
    }
  );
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
      audioPreset: (fakeRoom.localParticipant.published[0].options as { audioPreset?: unknown }).audioPreset,
      forceStereo: true,
      dtx: false,
      red: true,
    }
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
