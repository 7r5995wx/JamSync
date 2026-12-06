"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Headphones, Play, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AudioVisualizer } from "@/components/room/AudioVisualizer";
import type { RealtimeConnectionState, RoomStatus } from "@/types/jamsync";

interface AudioListenerDeckProps {
  roomStatus: RoomStatus;
  broadcasting: boolean;
  broadcasterName?: string | null;
  sourceLabel?: string | null;
  remoteStream: MediaStream | null;
  remoteMuted: boolean;
  canPlaybackAudio: boolean;
  livekitState: RealtimeConnectionState;
  livekitError?: string | null;
  hostReconnecting?: boolean;
  hostStoppedSharing?: boolean;
  onResumePlayback: () => Promise<void>;
  onReconnectMedia: () => Promise<void>;
}

export function AudioListenerDeck({
  roomStatus,
  broadcasting,
  broadcasterName,
  sourceLabel,
  remoteStream,
  remoteMuted,
  canPlaybackAudio,
  livekitState,
  livekitError,
  hostReconnecting = false,
  hostStoppedSharing = false,
  onResumePlayback,
  onReconnectMedia,
}: AudioListenerDeckProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  // Attach/detach the single persistent <audio> element cleanly whenever remoteStream changes
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;

    if (!remoteStream) {
      audioEl.pause();
      audioEl.srcObject = null;
      setAutoplayBlocked(false);
      return;
    }

    audioEl.volume = muted ? 0 : volume;
    audioEl.muted = muted;
    audioEl.srcObject = remoteStream;
    audioEl
      .play()
      .then(() => {
        setAutoplayBlocked(false);
      })
      .catch(() => {
        setAutoplayBlocked(true);
      });

    return () => {
      audioEl.pause();
      audioEl.srcObject = null;
    };
  }, [remoteStream]);

  // Keep volume & mute synchronized without recreating srcObject
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = muted ? 0 : volume;
      audioRef.current.muted = muted;
    }
  }, [volume, muted]);

  const handleClickToStartListening = async () => {
    await onResumePlayback().catch(() => undefined);
    if (!audioRef.current) return;
    audioRef.current.volume = muted ? 0 : volume;
    audioRef.current.muted = muted;
    try {
      await audioRef.current.play();
      setAutoplayBlocked(false);
    } catch {
      setAutoplayBlocked(true);
    }
  };

  const showClickToListen = Boolean(remoteStream) && (autoplayBlocked || !canPlaybackAudio);
  const isBuffering = broadcasting && !remoteStream && livekitState === "connected";
  const isTrackInterrupted = broadcasting && Boolean(remoteStream) && remoteMuted;

  const renderStatusBadge = () => {
    if (roomStatus === "ENDED") return <Badge variant="rose">PARTY ENDED</Badge>;
    if (livekitState === "failed") return <Badge variant="rose">Connection failed</Badge>;
    if (livekitState === "connecting") return <Badge variant="amber">Connecting</Badge>;
    if (livekitState === "reconnecting" || hostReconnecting) {
      return <Badge variant="amber">Reconnecting</Badge>;
    }
    if (livekitState === "disconnected") return <Badge variant="rose">Connection failed</Badge>;
    if (showClickToListen) return <Badge variant="amber">Playback blocked — click to listen</Badge>;
    if (isTrackInterrupted) return <Badge variant="amber">Stream paused by host</Badge>;
    if (remoteStream && broadcasting) return <Badge variant="emerald">Host is sharing audio</Badge>;
    if (isBuffering) return <Badge variant="amber">Connecting to audio stream</Badge>;
    if (hostStoppedSharing) return <Badge variant="slate">Host stopped sharing</Badge>;
    return <Badge variant="slate">Waiting for host</Badge>;
  };

  return (
    <Card className="border-emerald-500/20 bg-gradient-to-br from-[#0f1722] to-[#0b0e16]">
      {/* Single persistent audio element for the active room stream */}
      <audio ref={audioRef} autoPlay playsInline />
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Headphones className={`h-5 w-5 ${remoteStream && !remoteMuted ? "text-emerald-400" : "text-slate-400"}`} />
            Listener Stage
          </CardTitle>
          <CardDescription>
            {roomStatus === "ENDED"
              ? "This listening party has ended."
              : broadcasting
                ? `Tuning into ${broadcasterName || "Host"}'s live browser tab audio stream.`
                : hostStoppedSharing
                  ? `${broadcasterName || "Host"} stopped sharing audio.`
                  : "Waiting for host to share a browser tab..."}
          </CardDescription>
        </div>
        {renderStatusBadge()}
      </CardHeader>

      <CardContent className="space-y-4">
        <AudioVisualizer mediaStream={remoteStream} active={Boolean(remoteStream) && !remoteMuted && !showClickToListen} />

        {showClickToListen && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-emerald-200">Playback blocked — click to listen</p>
              <p className="text-xs text-emerald-300/80">
                Your browser requires one interaction before playing WebRTC audio.
              </p>
            </div>
            <Button variant="emerald" size="sm" onClick={handleClickToStartListening}>
              <Play className="h-4 w-4" />
              Enable Audio Playback
            </Button>
          </div>
        )}

        {hostReconnecting && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            Host connection is reconnecting. Waiting for automatic recovery...
          </div>
        )}

        {isTrackInterrupted && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            The host paused or muted their shared tab audio. Playback will resume automatically when audio continues.
          </div>
        )}

        {(livekitState === "failed" || livekitState === "disconnected") && roomStatus !== "ENDED" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <span>{livekitError || "LiveKit audio connection failed."}</span>
            <Button variant="secondary" size="sm" onClick={onReconnectMedia}>
              <RefreshCw className="h-3.5 w-3.5" />
              Reconnect Audio
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-white/10 bg-black/30 p-3.5">
          <div>
            <p className="text-sm font-medium text-white">
              {broadcasting
                ? isBuffering
                  ? "Connecting to host audio track..."
                  : sourceLabel || "Host Browser Tab Audio"
                : hostStoppedSharing
                  ? "Host stopped sharing"
                  : "Waiting for host"}
            </p>
            <p className="text-xs text-slate-400">
              {livekitState === "connected"
                ? "Low-latency WebRTC SFU stream · Read-only listener"
                : livekitState === "reconnecting"
                  ? "Reconnecting to LiveKit SFU..."
                  : livekitState === "failed" || livekitState === "disconnected"
                    ? "Connection failed — click Reconnect Audio to retry"
                    : "Connecting to LiveKit audio channel..."}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              title={muted ? "Unmute" : "Mute"}
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <input
              type="range"
              aria-label="Listener volume"
              min={0}
              max={1}
              step={0.02}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
              className="w-28 accent-emerald-500"
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
