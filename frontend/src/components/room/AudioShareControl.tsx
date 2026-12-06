"use client";

import { useState } from "react";
import { AlertTriangle, Info, Laptop, MicOff, Radio, RefreshCw, Users, Volume2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AudioVisualizer } from "@/components/room/AudioVisualizer";
import { AudioCaptureError } from "@/lib/livekit";
import type {
  AudioCaptureCapabilitiesResponse,
  BroadcastLifecycleStatus,
  RealtimeConnectionState,
  RoomStatus,
} from "@/types/jamsync";

interface AudioShareControlProps {
  roomStatus: RoomStatus;
  broadcasting: boolean;
  broadcastStatus: BroadcastLifecycleStatus;
  sourceLabel?: string | null;
  livekitState: RealtimeConnectionState;
  livekitError?: string | null;
  listenerCount: number;
  localStream: MediaStream | null;
  trackMuted: boolean;
  capabilities: AudioCaptureCapabilitiesResponse | null;
  externalError?: string | null;
  onStartShare: () => Promise<void>;
  onStopShare: () => Promise<void>;
  onReconnectMedia: () => Promise<void>;
}

export function AudioShareControl({
  roomStatus,
  broadcasting,
  broadcastStatus,
  sourceLabel,
  livekitState,
  livekitError,
  listenerCount,
  localStream,
  trackMuted,
  capabilities,
  externalError,
  onStartShare,
  onStopShare,
  onReconnectMedia,
}: AudioShareControlProps) {
  const [busy, setBusy] = useState(false);
  const [captureError, setCaptureError] = useState<{ message: string; guidance?: string } | null>(null);

  const handleStart = async () => {
    if (busy) return;
    setCaptureError(null);
    setBusy(true);
    try {
      await onStartShare();
    } catch (err) {
      if (err instanceof AudioCaptureError) {
        setCaptureError({ message: err.message, guidance: err.guidance });
      } else {
        setCaptureError({
          message: err instanceof Error ? err.message : "Could not capture device or tab audio.",
          guidance: "Verify browser audio-sharing permissions and ensure LiveKit is reachable.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (busy) return;
    setCaptureError(null);
    setBusy(true);
    try {
      await onStopShare();
    } finally {
      setBusy(false);
    }
  };

  const canStart = roomStatus !== "ENDED" && livekitState === "connected" && !busy;
  const isLive = broadcasting || broadcastStatus === "broadcasting";

  const connectionBadge = () => {
    switch (livekitState) {
      case "connected":
        return <Badge variant="emerald">Media Connected</Badge>;
      case "connecting":
        return <Badge variant="amber">Media Connecting</Badge>;
      case "reconnecting":
        return <Badge variant="amber">Media Reconnecting</Badge>;
      case "failed":
        return <Badge variant="rose">Media Failed</Badge>;
      default:
        return <Badge variant="slate">Media Disconnected</Badge>;
    }
  };

  const displayError = captureError?.message || externalError || (livekitState === "failed" ? livekitError : null);

  return (
    <Card className="border-violet-500/25 bg-gradient-to-br from-[#121626] to-[#0d1018]">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Radio className={`h-5 w-5 ${isLive ? "text-emerald-400 animate-pulse" : "text-violet-400"}`} />
            Host Audio Broadcast Deck
          </CardTitle>
          <CardDescription>
            Play music or audio in a browser tab (such as YouTube, Spotify Web, or SoundCloud) and stream it live to everyone in the room.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {connectionBadge()}
          <Badge variant="slate">
            <Users className="h-3 w-3" />
            {listenerCount} {listenerCount === 1 ? "listener" : "listeners"}
          </Badge>
          {isLive ? (
            <Badge variant={trackMuted ? "amber" : "emerald"}>
              {trackMuted ? "AUDIO MUTED / PAUSED" : "TRANSMITTING LIVE"}
            </Badge>
          ) : (
            <Badge variant="slate">STANDBY</Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <AudioVisualizer mediaStream={localStream} active={isLive && !trackMuted} />

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/30 p-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/20 text-violet-300">
              <Volume2 className="h-5 w-5" />
            </div>
            <div>
            <p className="text-sm font-medium text-white">
              {isLive
                ? trackMuted
                  ? `Source paused/muted: ${sourceLabel || "Browser Tab Audio"}`
                  : `Streaming: ${sourceLabel || "Browser Tab Audio"}`
                : broadcastStatus === "initializing"
                  ? "Waiting for browser tab selection..."
                  : "Ready to share browser tab audio"}
            </p>
            <p className="text-xs text-slate-400">
              {livekitState === "connected"
                ? "Connected to LiveKit SFU · Stereo 48kHz Opus"
                : livekitState === "reconnecting"
                  ? "Reconnecting to LiveKit SFU — attempting automatic stream recovery..."
                  : livekitState === "connecting"
                    ? "Establishing WebRTC media session..."
                    : "Media channel offline — reconnect to start broadcasting."}
            </p>
          </div>
        </div>

        <div className="flex w-full sm:w-auto items-center justify-end gap-2">
          {(livekitState === "disconnected" || livekitState === "failed") && roomStatus !== "ENDED" && (
            <Button variant="secondary" size="sm" onClick={onReconnectMedia}>
              <RefreshCw className="h-3.5 w-3.5" />
              Reconnect Media
            </Button>
          )}

          {isLive ? (
            <Button variant="destructive" onClick={handleStop} disabled={busy} className="w-full sm:w-auto">
              <MicOff className="h-4 w-4" />
              {busy ? "Stopping..." : "Stop Sharing Audio"}
            </Button>
          ) : (
            <Button variant="emerald" onClick={handleStart} disabled={!canStart} className="w-full sm:w-auto">
              <Radio className="h-4 w-4" />
              {busy || broadcastStatus === "initializing" ? "Starting Capture..." : "Share Browser Tab Audio"}
            </Button>
          )}
        </div>
      </div>

      {!isLive && roomStatus !== "ENDED" && (
        <div className="rounded-xl border border-violet-500/20 bg-violet-500/[0.06] px-3.5 py-2.5 text-xs text-slate-300 space-y-1">
          <p className="font-medium text-violet-200">How to share browser audio:</p>
          <ol className="list-decimal list-inside space-y-0.5 text-[11px] text-slate-300/90">
            <li>Open YouTube, Spotify Web, or another web player in a tab in this browser.</li>
            <li>Click <strong className="text-white">Share Browser Tab Audio</strong>, select that tab, and enable <strong className="text-white">Share tab audio</strong>.</li>
            <li>Keep playback running in that tab — clicking Stop Sharing in either JamSync or the browser bar ends the broadcast.</li>
          </ol>
        </div>
      )}

        {trackMuted && isLive && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              The captured audio track is currently muted or paused by your browser or OS. Listeners will not hear audio until the source resumes.
            </span>
          </div>
        )}

        {displayError && (
          <div className="space-y-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <p className="font-medium">{displayError}</p>
            {captureError?.guidance && <p className="text-rose-300/90">{captureError.guidance}</p>}
          </div>
        )}

        <div className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] px-3.5 py-2.5 text-[11px] text-slate-400">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-violet-400" />
          <span>
            <strong className="text-slate-300">Browser &amp; OS Audio Capture Notes:</strong> Desktop Chrome and Edge support high-fidelity{" "}
            <em>Browser Tab</em> audio on macOS/Windows/Linux, and <em>Entire Screen</em> audio where supported on Windows/ChromeOS. macOS browsers restrict full-system desktop audio capture via WebRTC, and JamSync never silently falls back to your microphone.
          </span>
        </div>

        {capabilities && (
          <div className="rounded-xl border border-white/10 bg-black/20 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Laptop className="h-3.5 w-3.5 text-violet-400" />
                Browser Audio Capture Capabilities
              </span>
              <span className="text-[11px] text-slate-500">
                {capabilities.recommendedCodec} · {capabilities.recommendedBitrateKbps} kbps
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {capabilities.supportedSources.map((src) => (
                <div
                  key={src.type}
                  className="rounded-lg border border-white/5 bg-white/[0.03] p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-slate-200">{src.displayName}</span>
                    <Badge variant={src.availableInBrowser ? "emerald" : "slate"}>
                      {src.availableInBrowser ? "Browser" : src.platform}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{src.description}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
