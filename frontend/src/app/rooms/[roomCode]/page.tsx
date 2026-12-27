"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, Lock, LogOut } from "lucide-react";
import type { LocalAudioTrack, RemoteTrack, Room as LiveKitRoom } from "livekit-client";
import { Navbar } from "@/components/layout/Navbar";
import { AudioListenerDeck } from "@/components/room/AudioListenerDeck";
import { AudioShareControl } from "@/components/room/AudioShareControl";
import { HostControlsPanel } from "@/components/room/HostControlsPanel";
import { ParticipantList } from "@/components/room/ParticipantList";
import { VibeFeed } from "@/components/room/VibeFeed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";
import { formatClientError, getStoredIdentity, getStoredToken, jamSyncApi } from "@/lib/api";
import {
  captureDeviceAudioForBroadcast,
  createLiveKitSessionCoordinator,
  getPublishedAudioTelemetry,
  getSubscribedAudioTelemetry,
  publishAudioTrackSafely,
  type PublishedAudioTelemetry,
  type SubscribedAudioTelemetry,
} from "@/lib/livekit";
import { JamSyncWsClient } from "@/lib/ws";
import type {
  AudioCaptureCapabilitiesResponse,
  BroadcastLifecycleStatus,
  ParticipantResponse,
  ParticipantRole,
  RealtimeConnectionState,
  RoomDetailResponse,
  RoomEventMessage,
  RoomEventType,
} from "@/types/jamsync";

const STATE_SYNC_EVENTS = new Set<RoomEventType>([
  "ROOM_STARTED",
  "ROOM_ENDED",
  "ROOM_LOCKED",
  "ROOM_UNLOCKED",
  "PARTICIPANT_JOINED",
  "PARTICIPANT_LEFT",
  "PARTICIPANT_REMOVED",
  "PARTICIPANT_ROLE_UPDATED",
  "HOST_TRANSFERRED",
  "HOST_CONNECTION_CHANGED",
  "BROADCAST_STARTED",
  "BROADCAST_STOPPED",
]);

export default function RoomStudioPage() {
  const params = useParams<{ roomCode: string }>();
  const router = useRouter();
  const roomCode = decodeURIComponent(params.roomCode || "").toUpperCase();

  const [detail, setDetail] = useState<RoomDetailResponse | null>(null);
  const [currentParticipant, setCurrentParticipant] = useState<ParticipantResponse | null>(null);
  const [capabilities, setCapabilities] = useState<AudioCaptureCapabilitiesResponse | null>(null);
  const [events, setEvents] = useState<RoomEventMessage[]>([]);
  const [wsState, setWsState] = useState<RealtimeConnectionState>("connecting");
  const [wsError, setWsError] = useState<string | null>(null);
  const [livekitState, setLivekitState] = useState<RealtimeConnectionState>("connecting");
  const [livekitError, setLivekitError] = useState<string | null>(null);
  const [broadcastStatus, setBroadcastStatus] = useState<BroadcastLifecycleStatus>("idle");
  const [localTrackMuted, setLocalTrackMuted] = useState(false);
  const [remoteTrackMuted, setRemoteTrackMuted] = useState(false);
  const [canPlaybackAudio, setCanPlaybackAudio] = useState(true);
  const [hostReconnecting, setHostReconnecting] = useState(false);
  const [hostStoppedSharing, setHostStoppedSharing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [publishedTelemetry, setPublishedTelemetry] = useState<PublishedAudioTelemetry | null>(null);
  const [subscribedTelemetry, setSubscribedTelemetry] = useState<SubscribedAudioTelemetry | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const wsRef = useRef<JamSyncWsClient | null>(null);
  const lkRoomRef = useRef<LiveKitRoom | null>(null);
  const lkCoordinatorRef = useRef<ReturnType<typeof createLiveKitSessionCoordinator> | null>(null);
  const publishedTrackRef = useRef<LocalAudioTrack | null>(null);
  const remoteAudioTrackRef = useRef<RemoteTrack | null>(null);
  const stopCaptureRef = useRef<(() => void) | null>(null);
  const broadcastLockRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const lastSequenceRef = useRef(0);
  const isBroadcastingRef = useRef(false);
  const isMountedRef = useRef(true);
  const canBroadcastRef = useRef<boolean | null>(null);
  const connectLiveKitRef = useRef<(() => Promise<void>) | null>(null);
  const detailVersionRef = useRef(0);
  const wsHadDisconnectRef = useRef(false);
  const roomStatusRef = useRef<RoomDetailResponse["room"]["status"] | null>(null);
  const isKickedOrLeftRef = useRef(false);
  const participantIdRef = useRef<string | null>(null);

  const applyRoomDetail = useCallback((next: RoomDetailResponse) => {
    detailVersionRef.current += 1;
    roomStatusRef.current = next.room.status;
    setDetail(next);
  }, []);

  const isRoomEnded = useCallback(() => roomStatusRef.current === "ENDED", []);

  const cleanupBroadcastLocally = useCallback(() => {
    stopCaptureRef.current?.();
    stopCaptureRef.current = null;
    publishedTrackRef.current = null;
    isBroadcastingRef.current = false;
    setLocalStream(null);
    setLocalTrackMuted(false);
    setBroadcastStatus("idle");
  }, []);

  const syncBroadcastStoppedAfterDisconnect = useCallback(() => {
    if (!isBroadcastingRef.current && !publishedTrackRef.current) {
      return;
    }
    cleanupBroadcastLocally();
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            room: {
              ...prev.room,
              broadcasting: false,
              broadcastSourceType: null,
              broadcastSourceLabel: null,
            },
          }
        : prev
    );
    setActionError(
      "Audio sharing stopped because the media connection was interrupted. Click Share Browser Tab Audio once reconnected."
    );
    void jamSyncApi.updateBroadcastState(roomCode, false).catch(() => undefined);
  }, [cleanupBroadcastLocally, roomCode]);

  const refreshRoom = useCallback(async () => {
    const requestVersion = detailVersionRef.current;
    try {
      const latest = await jamSyncApi.getRoom(roomCode);
      if (!isMountedRef.current || detailVersionRef.current !== requestVersion) return;
      roomStatusRef.current = latest.room.status;
      setDetail(latest);
      if (latest.room.broadcasting) {
        setHostStoppedSharing(false);
      }
      const identity = getStoredIdentity();
      if (identity) {
        const match = latest.participants.find(
          (p) => (identity.userId && p.userId === identity.userId) || p.displayName === identity.username
        );
        if (match) {
          participantIdRef.current = match.id;
          setCurrentParticipant(match);
          const nextCanBroadcast = match.role === "HOST" || match.role === "CO_HOST";
          const prevCanBroadcast = canBroadcastRef.current;
          canBroadcastRef.current = nextCanBroadcast;
          if (prevCanBroadcast !== null && prevCanBroadcast !== nextCanBroadcast) {
            if (!nextCanBroadcast && isBroadcastingRef.current) {
              if (lkRoomRef.current && publishedTrackRef.current) {
                void lkRoomRef.current.localParticipant
                  .unpublishTrack(publishedTrackRef.current)
                  .catch(() => undefined);
              }
              cleanupBroadcastLocally();
            }
            void connectLiveKitRef.current?.();
          }
        }
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(formatClientError(err, "Failed to load room"));
      }
    }
  }, [roomCode, cleanupBroadcastLocally]);

  const stopBroadcast = useCallback(async () => {
    if (broadcastLockRef.current) {
      stopRequestedRef.current = true;
      return;
    }
    broadcastLockRef.current = true;
    stopRequestedRef.current = false;
    setBroadcastStatus("stopping");

    try {
      if (lkRoomRef.current && publishedTrackRef.current) {
        await lkRoomRef.current.localParticipant
          .unpublishTrack(publishedTrackRef.current)
          .catch(() => undefined);
      }
      cleanupBroadcastLocally();
      await jamSyncApi.updateBroadcastState(roomCode, false).catch(() => undefined);
      await refreshRoom();
    } finally {
      broadcastLockRef.current = false;
    }
  }, [cleanupBroadcastLocally, refreshRoom, roomCode]);

  const getOrCreateCoordinator = useCallback(() => {
    if (lkCoordinatorRef.current) {
      return lkCoordinatorRef.current;
    }
    const coordinator = createLiveKitSessionCoordinator({
      fetchToken: () => jamSyncApi.issueStreamingToken(roomCode),
      shouldContinue: () =>
        isMountedRef.current && !isKickedOrLeftRef.current && !isRoomEnded(),
      expectedIdentity: () => participantIdRef.current,
      onRoomConnected: (connectedRoom) => {
        lkRoomRef.current = connectedRoom;
      },
      onBroadcastDisconnected: () => {
        lkRoomRef.current = null;
        syncBroadcastStoppedAfterDisconnect();
      },
      onDuplicateIdentityDisconnect: () => {
        if (!isMountedRef.current) return;
        setLivekitError(
          "Audio session disconnected because this participant joined from another tab or window."
        );
      },
      onParticipantRemovedDisconnect: () => {
        isKickedOrLeftRef.current = true;
        if (!isMountedRef.current) return;
        setLivekitError("You were removed from this listening room.");
      },
      onRoomDeletedDisconnect: () => {
        roomStatusRef.current = "ENDED";
      },
      onTerminalReconnectFailure: (err) => {
        isKickedOrLeftRef.current = true;
        if (!isMountedRef.current) return;
        setLivekitState("failed");
        setLivekitError(
          formatClientError(err, "You can no longer reconnect audio for this room.")
        );
        void refreshRoom();
      },
      onRetryExhausted: (err) => {
        if (!isMountedRef.current) return;
        setLivekitState("failed");
        setLivekitError(
          formatClientError(err, "Audio session disconnected. Click Reconnect Media to rejoin.")
        );
      },
      callbacks: {
        onRemoteAudioSubscribed: (track, stream) => {
          remoteAudioTrackRef.current = track;
          setRemoteStream(stream);
          setRemoteTrackMuted(false);
          setHostStoppedSharing(false);
        },
        onRemoteAudioUnsubscribed: () => {
          remoteAudioTrackRef.current = null;
          setSubscribedTelemetry(null);
          setRemoteStream(null);
          setRemoteTrackMuted(false);
          setHostStoppedSharing(true);
        },
        onRemoteAudioMutedChanged: setRemoteTrackMuted,
        onAudioPlaybackStatusChanged: setCanPlaybackAudio,
        onLocalPermissionsChanged: (canPublish) => {
          if (!isMountedRef.current) return;
          if (!canPublish && isBroadcastingRef.current) {
            if (lkRoomRef.current && publishedTrackRef.current) {
              void lkRoomRef.current.localParticipant
                .unpublishTrack(publishedTrackRef.current)
                .catch(() => undefined);
            }
            syncBroadcastStoppedAfterDisconnect();
          }
          void refreshRoom();
        },
        onConnectionStateChanged: (nextState, detailMsg) => {
          if (!isMountedRef.current) return;
          setLivekitState(nextState);
          if (detailMsg && nextState === "failed") {
            setLivekitError(detailMsg);
          } else if (nextState === "connected") {
            setLivekitError(null);
          }

          if (nextState === "reconnecting") {
            void jamSyncApi.updateConnectionStatus(roomCode, "RECONNECTING").catch(() => undefined);
          } else if (nextState === "connected") {
            void jamSyncApi.updateConnectionStatus(roomCode, "CONNECTED").catch(() => undefined);
          } else if (nextState === "disconnected") {
            void jamSyncApi.updateConnectionStatus(roomCode, "DISCONNECTED").catch(() => undefined);
          }
        },
      },
    });
    lkCoordinatorRef.current = coordinator;
    return coordinator;
  }, [isRoomEnded, refreshRoom, roomCode, syncBroadcastStoppedAfterDisconnect]);

  const connectLiveKit = useCallback(async () => {
    setLivekitError(null);
    setLivekitState("connecting");
    try {
      await getOrCreateCoordinator().connect();
    } catch (err) {
      if (!isMountedRef.current) return;
      setLivekitState("failed");
      setLivekitError(
        formatClientError(
          err,
          "LiveKit SFU is unreachable. Ensure Docker Compose or LiveKit server is running."
        )
      );
    }
  }, [getOrCreateCoordinator]);

  useEffect(() => {
    connectLiveKitRef.current = connectLiveKit;
  }, [connectLiveKit]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      router.replace(`/join/${encodeURIComponent(roomCode)}`);
      return;
    }

    isMountedRef.current = true;
    let cancelled = false;

    const init = async () => {
      try {
        const [joined, caps] = await Promise.all([
          jamSyncApi.joinRoom({ roomCode }),
          jamSyncApi.getCapabilities(),
        ]);
        if (cancelled) return;

        applyRoomDetail(joined.room);
        participantIdRef.current = joined.participant.id;
        setCurrentParticipant(joined.participant);
        canBroadcastRef.current =
          joined.participant.role === "HOST" || joined.participant.role === "CO_HOST";
        setCapabilities(caps);
        lastSequenceRef.current = 0;

        // Connect WebSocket STOMP
        const ws = new JamSyncWsClient();
        wsRef.current = ws;
        ws.connect(
          roomCode,
          token,
          (evt) => {
            if (typeof evt.sequence === "number" && evt.sequence <= lastSequenceRef.current) {
              return;
            }
            if (typeof evt.sequence === "number") {
              lastSequenceRef.current = evt.sequence;
            }

            setEvents((prev) => [...prev.slice(-49), evt]);

            if (evt.type === "PARTICIPANT_REMOVED") {
              const kickedId = String(evt.payload.participantId || "");
              if (kickedId && kickedId === joined.participant.id) {
                isKickedOrLeftRef.current = true;
                cleanupBroadcastLocally();
                void lkCoordinatorRef.current?.dispose();
                lkCoordinatorRef.current = null;
                lkRoomRef.current = null;
                router.push("/");
                return;
              }
            }

            if (evt.type === "HOST_CONNECTION_CHANGED") {
              const status = String(evt.payload.connectionStatus || "");
              setHostReconnecting(status === "RECONNECTING" || status === "DISCONNECTED");
            }

            if (evt.type === "BROADCAST_STARTED") {
              setHostStoppedSharing(false);
              const sourceType =
                typeof evt.payload.sourceType === "string"
                  ? (evt.payload.sourceType as RoomDetailResponse["room"]["broadcastSourceType"])
                  : "BROWSER_TAB_AUDIO";
              const sourceLabel =
                typeof evt.payload.sourceLabel === "string" ? evt.payload.sourceLabel : null;
              setDetail((prev) =>
                prev
                  ? {
                      ...prev,
                      room: {
                        ...prev.room,
                        broadcasting: true,
                        broadcastSourceType: sourceType,
                        broadcastSourceLabel: sourceLabel,
                      },
                    }
                  : prev
              );
            }

            if (evt.type === "BROADCAST_STOPPED") {
              setHostStoppedSharing(true);
              setDetail((prev) =>
                prev
                  ? {
                      ...prev,
                      room: {
                        ...prev.room,
                        broadcasting: false,
                        broadcastSourceType: null,
                        broadcastSourceLabel: null,
                      },
                    }
                  : prev
              );
            }

            if (evt.type === "ROOM_ENDED") {
              roomStatusRef.current = "ENDED";
              cleanupBroadcastLocally();
              setRemoteStream(null);
              setHostStoppedSharing(false);
              void lkCoordinatorRef.current?.stop();
              lkRoomRef.current = null;
            }

            if (STATE_SYNC_EVENTS.has(evt.type)) {
              void refreshRoom();
            }
          },
          (nextWsState, nextWsError) => {
            setWsState(nextWsState);
            if (nextWsState === "connected") {
              setWsError(null);
              if (wsHadDisconnectRef.current) {
                wsHadDisconnectRef.current = false;
                void refreshRoom();
              }
            } else {
              if (nextWsState === "reconnecting" || nextWsState === "disconnected") {
                wsHadDisconnectRef.current = true;
              }
              if (nextWsError) {
                setWsError(nextWsError);
              }
            }
          }
        );

        await connectLiveKit();
      } catch (err) {
        if (!cancelled) {
          setError(formatClientError(err, "Unable to enter room"));
        }
      }
    };

    void init();

    const handlePageHide = () => {
      if (isBroadcastingRef.current) {
        jamSyncApi.stopBroadcastKeepalive(roomCode);
      }
    };
    window.addEventListener("pagehide", handlePageHide);

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      window.removeEventListener("pagehide", handlePageHide);
      if (isBroadcastingRef.current) {
        jamSyncApi.stopBroadcastKeepalive(roomCode);
      }
      if (lkRoomRef.current && publishedTrackRef.current) {
        void lkRoomRef.current.localParticipant
          .unpublishTrack(publishedTrackRef.current)
          .catch(() => undefined);
      }
      cleanupBroadcastLocally();
      wsRef.current?.disconnect();
      void lkCoordinatorRef.current?.dispose();
      lkCoordinatorRef.current = null;
      lkRoomRef.current = null;
    };
  }, [roomCode, router, refreshRoom, applyRoomDetail, cleanupBroadcastLocally, connectLiveKit]);

  // Poll real WebRTC outbound stats only while actively capturing tab audio
  useEffect(() => {
    if (!localStream || !publishedTrackRef.current) {
      setPublishedTelemetry(null);
      return;
    }
    let cancelled = false;
    let prev: PublishedAudioTelemetry | undefined;

    const sample = async () => {
      const next = await getPublishedAudioTelemetry(publishedTrackRef.current, prev).catch(
        () => null
      );
      if (cancelled || !next) return;
      prev = next;
      setPublishedTelemetry(next);
    };

    void sample();
    const timer = window.setInterval(() => {
      void sample();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [localStream]);

  // Poll real WebRTC inbound stats only while subscribed to a remote host stream
  useEffect(() => {
    if (!remoteStream || !remoteAudioTrackRef.current) {
      setSubscribedTelemetry(null);
      return;
    }
    let cancelled = false;
    let prev: SubscribedAudioTelemetry | undefined;

    const sample = async () => {
      const next = await getSubscribedAudioTelemetry(remoteAudioTrackRef.current, prev).catch(
        () => null
      );
      if (cancelled || !next) return;
      prev = next;
      setSubscribedTelemetry(next);
    };

    void sample();
    const timer = window.setInterval(() => {
      void sample();
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [remoteStream]);

  const handleStartShare = async () => {
    if (broadcastLockRef.current || publishedTrackRef.current || isBroadcastingRef.current) {
      return;
    }
    if (!lkRoomRef.current || livekitState !== "connected") {
      throw new Error("LiveKit SFU is not connected. Reconnect media or start LiveKit before sharing.");
    }

    broadcastLockRef.current = true;
    stopRequestedRef.current = false;
    setActionError(null);
    setBroadcastStatus("initializing");

    let capture: Awaited<ReturnType<typeof captureDeviceAudioForBroadcast>> | null = null;
    let shouldStopAfterStart = false;
    try {
      capture = await captureDeviceAudioForBroadcast({
        onTrackEnded: () => {
          void stopBroadcast();
        },
        onTrackMuteChanged: (isMuted) => {
          setLocalTrackMuted(isMuted);
          setBroadcastStatus(isMuted ? "interrupted" : "broadcasting");
        },
      });

      await publishAudioTrackSafely(lkRoomRef.current, capture.localTrack);
      stopCaptureRef.current = capture.stopDisplayStream;
      publishedTrackRef.current = capture.localTrack;
      isBroadcastingRef.current = true;
      setLocalStream(capture.mediaStream);
      setLocalTrackMuted(false);
      setBroadcastStatus("broadcasting");

      const session = await jamSyncApi.updateBroadcastState(
        roomCode,
        true,
        "BROWSER_TAB_AUDIO",
        capture.sourceLabel
      );
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              room: {
                ...prev.room,
                broadcasting: session.broadcasting,
                broadcastSourceType: session.sourceType ?? null,
                broadcastSourceLabel: session.sourceLabel ?? null,
              },
            }
          : prev
      );
      shouldStopAfterStart = stopRequestedRef.current || capture.rawTrack.readyState === "ended";
    } catch (err) {
      capture?.stopDisplayStream();
      cleanupBroadcastLocally();
      setBroadcastStatus("error");
      throw err;
    } finally {
      broadcastLockRef.current = false;
      if (shouldStopAfterStart) {
        void stopBroadcast();
      }
    }
  };

  const handleLeave = async () => {
    isKickedOrLeftRef.current = true;
    await stopBroadcast().catch(() => undefined);
    wsRef.current?.disconnect();
    await lkCoordinatorRef.current?.dispose();
    lkCoordinatorRef.current = null;
    lkRoomRef.current = null;
    await jamSyncApi.leaveRoom(roomCode).catch(() => undefined);
    router.push("/");
  };

  if (error) {
    return (
      <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
        <Navbar />
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="max-w-md w-full rounded-[7px] hw-ivory-panel overflow-hidden">
            <div className="flex items-center gap-2 border-b border-[#641B2B]/20 hw-burgundy-bar px-5 py-3">
              <LedIndicator tone="red" size="xs" />
              <span className="hw-label-cream">Room Access Error</span>
            </div>
            <div className="p-6 space-y-4 text-[#641B2B]">
              <p className="text-sm font-medium">{error}</p>
              <Button variant="secondary" onClick={() => router.push("/")}>
                Back to Directory
              </Button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
        <Navbar />
        <main className="flex flex-1 items-center justify-center p-4">
          <div className="flex items-center gap-3 rounded-[6px] hw-burgundy-panel px-6 py-5 font-mono text-xs uppercase tracking-[0.1em] text-[#F5EBDD]">
            <LedIndicator tone="cream" size="xs" pulse />
            <span>Connecting to Listening Room {roomCode}...</span>
          </div>
        </main>
      </div>
    );
  }

  const { room, participants } = detail;
  const isHost = currentParticipant?.role === "HOST";
  const canBroadcast =
    currentParticipant?.role === "HOST" || currentParticipant?.role === "CO_HOST";
  const listenerCount = participants.filter((p) => p.role !== "HOST").length;
  const hostParticipant = participants.find((p) => p.role === "HOST");
  const hostStatus = hostReconnecting
    ? "RECONNECTING"
    : hostParticipant?.connectionStatus || "DISCONNECTED";

  return (
    <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {/* Hardware Channel Header Rack */}
        <header className="rounded-[7px] hw-ivory-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#641B2B]/20 hw-burgundy-bar px-5 py-2.5 sm:px-6">
            <div className="flex items-center gap-2">
              <LedIndicator
                tone={room.broadcasting ? "cream" : room.status === "ACTIVE" ? "muted" : "off"}
                size="xs"
                pulse={room.broadcasting}
              />
              <span className="hw-label-cream">Studio Patchbay · Session {room.roomCode}</span>
            </div>
            <Button variant="outline" size="sm" onClick={handleLeave}>
              <LogOut className="h-3.5 w-3.5" />
              Leave Room
            </Button>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-5 sm:px-6 text-[#641B2B]">
            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    room.status === "ACTIVE" ? "emerald" : room.status === "ENDED" ? "rose" : "amber"
                  }
                >
                  {room.status}
                </Badge>
                <Badge variant="slate">
                  {room.visibility === "PUBLIC" ? (
                    <Globe className="h-3 w-3" />
                  ) : (
                    <Lock className="h-3 w-3" />
                  )}
                  {room.visibility}
                </Badge>
                {room.locked && <Badge variant="rose">Locked</Badge>}
                <Badge
                  variant={
                    wsState === "connected" ? "emerald" : wsState === "failed" ? "rose" : "amber"
                  }
                >
                  Sync: {wsState}
                </Badge>
                <Badge
                  variant={
                    hostStatus === "CONNECTED"
                      ? "emerald"
                      : hostStatus === "RECONNECTING"
                        ? "amber"
                        : "slate"
                  }
                >
                  Host:{" "}
                  {hostStatus === "CONNECTED"
                    ? "Online"
                    : hostStatus === "RECONNECTING"
                      ? "Reconnecting"
                      : "Offline"}
                </Badge>
              </div>

              <h1 className="font-display text-3xl sm:text-4xl font-semibold leading-tight tracking-[-0.02em] text-[#641B2B] truncate">
                {room.name}
              </h1>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#7A293A]">
                <span>
                  Hosted by{" "}
                  <strong className="text-[#42101D] font-semibold">{room.hostUsername}</strong>
                </span>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(room.roomCode);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[3px] hw-burgundy-well px-2.5 py-1 font-mono text-xs text-[#FFF9EF] hover:border-[#FFF9EF]/60 cursor-pointer"
                >
                  {room.roomCode}
                  {copiedCode ? (
                    <>
                      <Check className="h-3 w-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </header>

        {actionError && (
          <div
            role="alert"
            className="rounded-[5px] border-2 border-[#F5EBDD]/55 bg-[#42101D] px-4 py-2.5 text-xs text-[#FFF9EF]"
          >
            {actionError}
          </div>
        )}

        {wsState === "failed" && wsError && (
          <div
            role="alert"
            className="rounded-[5px] border-2 border-[#F5EBDD]/55 bg-[#42101D] px-4 py-2.5 text-xs text-[#FFF9EF]"
          >
            {wsError}
          </div>
        )}

        {/* Cohesive Two-Column Lounge Grid */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-8 space-y-6">
            {canBroadcast ? (
              <AudioShareControl
                roomStatus={room.status}
                broadcasting={
                  broadcastStatus === "broadcasting" || (room.broadcasting && !remoteStream)
                }
                broadcastStatus={broadcastStatus}
                sourceLabel={room.broadcastSourceLabel}
                livekitState={livekitState}
                livekitError={livekitError}
                listenerCount={listenerCount}
                localStream={localStream}
                trackMuted={localTrackMuted}
                capabilities={capabilities}
                publishedTelemetry={publishedTelemetry}
                externalError={actionError}
                onStartShare={handleStartShare}
                onStopShare={stopBroadcast}
                onReconnectMedia={connectLiveKit}
              />
            ) : null}

            {(!canBroadcast || (!localStream && remoteStream)) && (
              <AudioListenerDeck
                roomStatus={room.status}
                broadcasting={room.broadcasting}
                broadcasterName={room.hostUsername}
                sourceLabel={room.broadcastSourceLabel}
                remoteStream={remoteStream}
                remoteMuted={remoteTrackMuted}
                canPlaybackAudio={canPlaybackAudio}
                livekitState={livekitState}
                livekitError={livekitError}
                hostReconnecting={hostReconnecting}
                hostStoppedSharing={hostStoppedSharing}
                subscribedTelemetry={subscribedTelemetry}
                onResumePlayback={async () => {
                  await lkRoomRef.current?.startAudio();
                  setCanPlaybackAudio(true);
                }}
                onReconnectMedia={connectLiveKit}
              />
            )}

            <VibeFeed
              events={events}
              wsConnected={wsState === "connected"}
              onSendVibe={(content, reaction) => wsRef.current?.sendVibe(roomCode, content, reaction)}
            />
          </div>

          <div className="min-w-0 lg:col-span-4 space-y-6">
            {isHost && (
              <HostControlsPanel
                room={room}
                onStartParty={async () => {
                  const updated = await jamSyncApi.startParty(roomCode);
                  applyRoomDetail(updated);
                }}
                onEndParty={async () => {
                  await stopBroadcast().catch(() => undefined);
                  const updated = await jamSyncApi.endParty(roomCode);
                  applyRoomDetail(updated);
                }}
                onToggleLock={async () => {
                  const updated = await jamSyncApi.setRoomLocked(roomCode, !room.locked);
                  applyRoomDetail(updated);
                }}
                onCreateInvite={() => jamSyncApi.createInvitation(roomCode)}
              />
            )}

            <ParticipantList
              participants={participants}
              maxParticipants={room.maxParticipants}
              isHost={isHost}
              currentParticipantId={currentParticipant?.id}
              onKick={async (id) => {
                await jamSyncApi.removeParticipant(roomCode, id);
                await refreshRoom();
              }}
              onTransferHost={async (id) => {
                const updated = await jamSyncApi.transferHost(roomCode, id);
                applyRoomDetail(updated);
                await refreshRoom();
              }}
              onUpdateRole={async (id, role: ParticipantRole) => {
                await jamSyncApi.updateParticipantRole(roomCode, id, role);
                await refreshRoom();
              }}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
