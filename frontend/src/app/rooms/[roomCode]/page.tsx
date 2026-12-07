"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, Lock, LogOut } from "lucide-react";
import type { LocalAudioTrack, Room as LiveKitRoom } from "livekit-client";
import { Navbar } from "@/components/layout/Navbar";
import { AudioListenerDeck } from "@/components/room/AudioListenerDeck";
import { AudioShareControl } from "@/components/room/AudioShareControl";
import { HostControlsPanel } from "@/components/room/HostControlsPanel";
import { ParticipantList } from "@/components/room/ParticipantList";
import { VibeFeed } from "@/components/room/VibeFeed";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatClientError, getStoredIdentity, getStoredToken, jamSyncApi } from "@/lib/api";
import {
  captureDeviceAudioForBroadcast,
  connectToLiveKitRoom,
  publishAudioTrackSafely,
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
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const wsRef = useRef<JamSyncWsClient | null>(null);
  const lkRoomRef = useRef<LiveKitRoom | null>(null);
  const publishedTrackRef = useRef<LocalAudioTrack | null>(null);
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

  const applyRoomDetail = useCallback((next: RoomDetailResponse) => {
    detailVersionRef.current += 1;
    setDetail(next);
  }, []);

  const cleanupBroadcastLocally = useCallback(() => {
    stopCaptureRef.current?.();
    stopCaptureRef.current = null;
    publishedTrackRef.current = null;
    isBroadcastingRef.current = false;
    setLocalStream(null);
    setLocalTrackMuted(false);
    setBroadcastStatus("idle");
  }, []);

  const refreshRoom = useCallback(async () => {
    const requestVersion = detailVersionRef.current;
    try {
      const latest = await jamSyncApi.getRoom(roomCode);
      if (!isMountedRef.current || detailVersionRef.current !== requestVersion) return;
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

  const connectLiveKit = useCallback(async () => {
    setLivekitError(null);
    setLivekitState("connecting");

    if (lkRoomRef.current) {
      await lkRoomRef.current.disconnect().catch(() => undefined);
      lkRoomRef.current = null;
    }

    try {
      const lkToken = await jamSyncApi.issueStreamingToken(roomCode);
      if (!isMountedRef.current) return;
      const lkRoom = await connectToLiveKitRoom(lkToken, {
        onRemoteAudioSubscribed: (_track, stream) => {
          setRemoteStream(stream);
          setRemoteTrackMuted(false);
          setHostStoppedSharing(false);
        },
        onRemoteAudioUnsubscribed: () => {
          setRemoteStream(null);
          setRemoteTrackMuted(false);
          setHostStoppedSharing(true);
        },
        onRemoteAudioMutedChanged: setRemoteTrackMuted,
        onAudioPlaybackStatusChanged: setCanPlaybackAudio,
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
      });
      if (!isMountedRef.current) {
        await lkRoom.disconnect().catch(() => undefined);
        return;
      }
      lkRoomRef.current = lkRoom;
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
  }, [roomCode]);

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
                cleanupBroadcastLocally();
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
            }

            if (evt.type === "BROADCAST_STOPPED") {
              setHostStoppedSharing(true);
            }

            if (evt.type === "ROOM_ENDED") {
              cleanupBroadcastLocally();
              setRemoteStream(null);
              setHostStoppedSharing(false);
              void lkRoomRef.current?.disconnect().catch(() => undefined);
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
      void lkRoomRef.current?.disconnect().catch(() => undefined);
      lkRoomRef.current = null;
    };
  }, [roomCode, router, refreshRoom, applyRoomDetail, cleanupBroadcastLocally, connectLiveKit]);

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

      await jamSyncApi.updateBroadcastState(roomCode, true, "BROWSER_TAB_AUDIO", capture.sourceLabel);
      await refreshRoom();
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
    await stopBroadcast().catch(() => undefined);
    wsRef.current?.disconnect();
    await lkRoomRef.current?.disconnect().catch(() => undefined);
    lkRoomRef.current = null;
    await jamSyncApi.leaveRoom(roomCode).catch(() => undefined);
    router.push("/");
  };

  if (error) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex flex-1 items-center justify-center p-4">
          <Card className="max-w-md w-full p-6 text-center space-y-4">
            <p className="text-base font-semibold text-rose-300">{error}</p>
            <Button onClick={() => router.push("/")}>Back to Parties</Button>
          </Card>
        </main>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex flex-1 items-center justify-center p-4 text-slate-400">
          Connecting to JamSync Studio...
        </main>
      </div>
    );
  }

  const { room, participants } = detail;
  const isHost = currentParticipant?.role === "HOST";
  const canBroadcast = currentParticipant?.role === "HOST" || currentParticipant?.role === "CO_HOST";
  const listenerCount = participants.filter((p) => p.role !== "HOST").length;
  const hostParticipant = participants.find((p) => p.role === "HOST");
  const hostStatus = hostReconnecting
    ? "RECONNECTING"
    : hostParticipant?.connectionStatus || "DISCONNECTED";

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {/* Room Header */}
        <Card className="border-white/10">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-bold text-white">{room.name}</h1>
                <Badge variant={room.status === "ACTIVE" ? "emerald" : room.status === "ENDED" ? "rose" : "amber"}>
                  {room.status}
                </Badge>
                <Badge variant="slate">
                  {room.visibility === "PUBLIC" ? <Globe className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                  {room.visibility}
                </Badge>
                {room.locked && <Badge variant="rose">Locked</Badge>}
                <Badge variant={wsState === "connected" ? "emerald" : wsState === "failed" ? "rose" : "amber"}>
                  Sync: {wsState}
                </Badge>
                <Badge
                  variant={
                    hostStatus === "CONNECTED" ? "emerald" : hostStatus === "RECONNECTING" ? "amber" : "slate"
                  }
                >
                  Host: {hostStatus === "CONNECTED" ? "Online" : hostStatus === "RECONNECTING" ? "Reconnecting" : "Offline"}
                </Badge>
              </div>
              <p className="text-xs text-slate-400">
                Hosted by <span className="text-slate-200 font-medium">{room.hostUsername}</span> · Room Code:{" "}
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(room.roomCode);
                    setCopiedCode(true);
                    setTimeout(() => setCopiedCode(false), 2000);
                  }}
                  className="inline-flex items-center gap-1 font-mono text-violet-300 hover:text-violet-200 cursor-pointer"
                >
                  {room.roomCode}
                  {copiedCode ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                </button>
              </p>
            </div>

            <Button variant="outline" size="sm" onClick={handleLeave}>
              <LogOut className="h-4 w-4" />
              Leave Party
            </Button>
          </CardContent>
        </Card>

        {actionError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {actionError}
          </div>
        )}

        {wsState === "failed" && wsError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {wsError}
          </div>
        )}

        {/* Main Studio Grid */}
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-8 space-y-6">
            {canBroadcast ? (
              <>
                <AudioShareControl
                  roomStatus={room.status}
                  broadcasting={broadcastStatus === "broadcasting" || (room.broadcasting && !remoteStream)}
                  broadcastStatus={broadcastStatus}
                  sourceLabel={room.broadcastSourceLabel}
                  livekitState={livekitState}
                  livekitError={livekitError}
                  listenerCount={listenerCount}
                  localStream={localStream}
                  trackMuted={localTrackMuted}
                  capabilities={capabilities}
                  externalError={actionError}
                  onStartShare={handleStartShare}
                  onStopShare={stopBroadcast}
                  onReconnectMedia={connectLiveKit}
                />
                {!localStream && remoteStream && (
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
                    onResumePlayback={async () => {
                      await lkRoomRef.current?.startAudio();
                      setCanPlaybackAudio(true);
                    }}
                    onReconnectMedia={connectLiveKit}
                  />
                )}
              </>
            ) : (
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

          <div className="lg:col-span-4 space-y-6">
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
