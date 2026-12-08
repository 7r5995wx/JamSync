"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Headphones, Play, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AudioVisualizer } from "@/components/room/AudioVisualizer";
import {
  attachRemoteStreamToAudio,
  detachAudioElement,
  syncAudioElementSettings,
  unlockAudioPlayback,
} from "@/lib/audioPlayback";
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
  const latestSettingsRef = useRef({ volume, muted });
  latestSettingsRef.current = { volume, muted };

  // Attach/detach the single persistent <audio> element cleanly whenever remoteStream changes
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl) return;

    let cancelled = false;
    void attachRemoteStreamToAudio(audioEl, remoteStream, latestSettingsRef.current).then(
      ({ autoplayBlocked: blocked }) => {
        if (!cancelled) {
          setAutoplayBlocked(blocked);
        }
      }
    );

    return () => {
      cancelled = true;
      detachAudioElement(audioEl);
    };
  }, [remoteStream]);

  // Keep volume & mute synchronized without recreating srcObject
  useEffect(() => {
    if (audioRef.current) {
      syncAudioElementSettings(audioRef.current, { volume, muted });
    }
  }, [volume, muted]);

  const handleClickToStartListening = async () => {
    const { autoplayBlocked: blocked } = await unlockAudioPlayback(
      audioRef.current,
      onResumePlayback,
      { volume, muted }
    );
    setAutoplayBlocked(blocked);
  };

  const showClickToListen = Boolean(remoteStream) && (autoplayBlocked || !canPlaybackAudio);
  const isBuffering = broadcasting && !remoteStream && livekitState === "connected";
  const isTrackInterrupted = broadcasting && Boolean(remoteStream) && remoteMuted;
  const isActivelyPlaying = Boolean(remoteStream) && !remoteMuted && !showClickToListen;

  const renderStatusBadge = () => {
    if (roomStatus === "ENDED") return <Badge variant="rose">Party Ended</Badge>;
    if (livekitState === "failed") return <Badge variant="rose">Connection Failed</Badge>;
    if (livekitState === "connecting") return <Badge variant="amber">Connecting</Badge>;
    if (livekitState === "reconnecting" || hostReconnecting) {
      return <Badge variant="amber">Reconnecting</Badge>;
    }
    if (livekitState === "disconnected") return <Badge variant="rose">Connection Failed</Badge>;
    if (showClickToListen) return <Badge variant="paper">Click to Listen</Badge>;
    if (isTrackInterrupted) return <Badge variant="amber">Paused by Host</Badge>;
    if (remoteStream && broadcasting) return <Badge variant="emerald">Streaming Live</Badge>;
    if (isBuffering) return <Badge variant="amber">Tuning Stream</Badge>;
    if (hostStoppedSharing) return <Badge variant="slate">Host Stopped</Badge>;
    return <Badge variant="slate">Standby</Badge>;
  };

  return (
    <section className="rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]">
      {/* Single persistent audio element for the active room stream */}
      <audio ref={audioRef} autoPlay playsInline />

      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#F2EFE7]/12 px-5 py-5 sm:px-6">
        <div>
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#A6AA9A]">
            <span
              className={`h-2 w-2 rounded-full ${
                isActivelyPlaying ? "bg-[#D8E36A]" : "bg-[#A6AA9A]/50"
              }`}
            />
            <span>Listener Stage</span>
          </div>
          <h2 className="mt-1 flex items-center gap-2.5 font-display text-2xl sm:text-3xl text-[#F2EFE7]">
            <Headphones
              className={`h-5 w-5 shrink-0 ${
                isActivelyPlaying ? "text-[#D8E36A]" : "text-[#A6AA9A]"
              }`}
            />
            {roomStatus === "ENDED"
              ? "Session Closed"
              : broadcasting
                ? sourceLabel || `${broadcasterName || "Host"}’s Tab Audio`
                : "Listening Deck"}
          </h2>
          <p className="mt-1 text-xs text-[#A6AA9A]">
            {roomStatus === "ENDED"
              ? "This listening party has ended."
              : broadcasting
                ? `Receiving real-time browser tab audio from ${broadcasterName || "Host"}.`
                : hostStoppedSharing
                  ? `${broadcasterName || "Host"} stopped sharing audio.`
                  : "Waiting for host to start sharing browser tab audio."}
          </p>
        </div>

        {renderStatusBadge()}
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        <AudioVisualizer mediaStream={remoteStream} active={isActivelyPlaying} />

        {/* High-Contrast Warm Paper Autoplay Gate */}
        {showClickToListen && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-[3px] border border-[#171916] bg-[#F2EFE7] px-4 py-3.5 text-[#171916]">
            <div>
              <p className="text-sm font-semibold text-[#171916]">
                Playback blocked by browser autoplay policy
              </p>
              <p className="text-xs text-[#171916]/75">
                Click once to unlock real-time room audio output.
              </p>
            </div>
            <Button variant="ink" size="sm" onClick={handleClickToStartListening}>
              <Play className="h-3.5 w-3.5" />
              Enable Audio Playback
            </Button>
          </div>
        )}

        {hostReconnecting && (
          <div className="flex items-center gap-2 rounded-[3px] border border-[#C87552]/45 bg-[#C87552]/12 px-3.5 py-2.5 text-xs text-[#EEA687]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#C87552]" />
            Host connection is reconnecting. Waiting for automatic recovery...
          </div>
        )}

        {isTrackInterrupted && (
          <div className="flex items-center gap-2 rounded-[3px] border border-[#C87552]/45 bg-[#C87552]/12 px-3.5 py-2.5 text-xs text-[#EEA687]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#C87552]" />
            The host paused or muted their shared tab audio. Playback resumes automatically when audio returns.
          </div>
        )}

        {(livekitState === "failed" || livekitState === "disconnected") &&
          roomStatus !== "ENDED" && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[3px] border border-[#C87552]/55 bg-[#C87552]/14 px-3.5 py-2.5 text-xs text-[#F2EFE7]"
            >
              <span className="text-[#EEA687]">
                {livekitError || "LiveKit audio connection failed."}
              </span>
              <Button variant="secondary" size="sm" onClick={onReconnectMedia}>
                <RefreshCw className="h-3.5 w-3.5" />
                Reconnect Audio
              </Button>
            </div>
          )}

        {/* Listener Output Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-[3px] border border-[#F2EFE7]/12 bg-[#171916] px-4 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[#F2EFE7]">
              {broadcasting
                ? isBuffering
                  ? "Connecting to host audio track..."
                  : sourceLabel || "Host Browser Tab Audio"
                : hostStoppedSharing
                  ? "Host stopped sharing"
                  : "Waiting for host"}
            </p>
            <p className="font-mono text-[11px] text-[#A6AA9A]">
              {livekitState === "connected"
                ? "WebRTC SFU receiver · Read-only listener"
                : livekitState === "reconnecting"
                  ? "Reconnecting to LiveKit SFU..."
                  : livekitState === "failed" || livekitState === "disconnected"
                    ? "Connection failed — click Reconnect Audio"
                    : "Connecting to LiveKit audio channel..."}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="rounded-[3px] border border-[#F2EFE7]/12 p-2 text-[#A6AA9A] hover:border-[#F2EFE7]/30 hover:text-[#F2EFE7] cursor-pointer transition-colors"
              title={muted ? "Unmute" : "Mute"}
              aria-label={muted ? "Unmute listener audio" : "Mute listener audio"}
            >
              {muted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-[#C87552]" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#D8E36A]" />
              )}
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
              className="lounge-slider w-28"
            />
            <span className="w-8 text-right font-mono text-[11px] text-[#A6AA9A]">
              {muted ? "0%" : `${Math.round(volume * 100)}%`}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
