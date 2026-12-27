"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Laptop,
  MicOff,
  Radio,
  RefreshCw,
  Users,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";
import { AudioVisualizer } from "@/components/room/AudioVisualizer";
import {
  AudioCaptureError,
  JAMSYNC_AUDIO_TARGET_BITRATE_BPS,
  type PublishedAudioTelemetry,
} from "@/lib/livekit";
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
  publishedTelemetry?: PublishedAudioTelemetry | null;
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
  publishedTelemetry,
  externalError,
  onStartShare,
  onStopShare,
  onReconnectMedia,
}: AudioShareControlProps) {
  const [busy, setBusy] = useState(false);
  const [showSpecs, setShowSpecs] = useState(false);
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
  const targetKbps = Math.round(JAMSYNC_AUDIO_TARGET_BITRATE_BPS / 1000);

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

  const displayError =
    captureError?.message || externalError || (livekitState === "failed" ? livekitError : null);

  const measuredKbps =
    publishedTelemetry?.measuredBitrateBps != null
      ? Math.round(publishedTelemetry.measuredBitrateBps / 1000)
      : null;

  return (
    <section className="rounded-[7px] hw-ivory-panel overflow-hidden">
      {/* Burgundy Hardware Console Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#641B2B]/20 hw-burgundy-bar px-5 py-4 sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <LedIndicator
              tone={isLive ? (trackMuted ? "muted" : "cream") : "off"}
              size="sm"
              pulse={isLive && !trackMuted}
            />
            <span className="hw-label-cream">Host Broadcast Console</span>
          </div>
          <h2 className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#FFF9EF]">
            {isLive
              ? trackMuted
                ? "Broadcast Paused"
                : "On Air — Sharing Tab Audio"
              : "Audio Transmission"}
          </h2>
          <p className="mt-1 text-xs text-[#DCCBB5]">
            Capture audio from any active browser tab and encode stereo Opus up to {targetKbps} kbps.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {connectionBadge()}
          <Badge variant="slate">
            <Users className="h-3 w-3" />
            {listenerCount} {listenerCount === 1 ? "listener" : "listeners"}
          </Badge>
          {isLive ? (
            <Badge variant={trackMuted ? "amber" : "paper"}>
              {trackMuted ? "Paused" : "Transmitting"}
            </Badge>
          ) : (
            <Badge variant="slate">Standby</Badge>
          )}
        </div>
      </div>

      <div className="space-y-4 p-5 sm:p-6 text-[#641B2B]">
        {/* Dual Stereo VU + Real Spectrum Metering */}
        <AudioVisualizer
          mediaStream={localStream}
          active={isLive && !trackMuted}
          label="Master Output Bus · L / R Metering"
        />

        {/* Real WebRTC Outbound Telemetry Bar */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-[4px] hw-burgundy-well px-3 py-2">
            <span className="hw-label-cream block">Codec Profile</span>
            <p className="mt-0.5 font-mono text-xs text-[#FFF9EF]">
              {isLive && publishedTelemetry?.codecMimeType
                ? publishedTelemetry.codecMimeType.replace("audio/", "").toUpperCase()
                : "OPUS · RED OFF"}
            </p>
          </div>
          <div className="rounded-[4px] hw-burgundy-well px-3 py-2">
            <span className="hw-label-cream block">Channel Mode</span>
            <p className="mt-0.5 font-mono text-xs text-[#F5EBDD]">
              {isLive && publishedTelemetry?.channels === 1 ? "Mono 48 kHz" : "Stereo 48 kHz"}
            </p>
          </div>
          <div className="rounded-[4px] hw-burgundy-well px-3 py-2">
            <span className="hw-label-cream block">Target Ceiling</span>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-[#FFF9EF]">
              {targetKbps} kbps
            </p>
          </div>
          <div className="rounded-[4px] hw-burgundy-well px-3 py-2">
            <span className="hw-label-cream block">Outbound Rate</span>
            <p className="mt-0.5 font-mono text-xs tabular-nums text-[#FFF9EF]">
              {isLive && measuredKbps !== null ? `${measuredKbps} kbps` : "Idle"}
            </p>
          </div>
        </div>

        {/* Matte Burgundy Transport Actuator Deck */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-[6px] hw-burgundy-panel p-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[5px] border shadow-[inset_0_1px_0_rgba(255,249,239,0.3)] ${
                isLive
                  ? "border-[#FFF9EF] bg-gradient-to-b from-[#FFF9EF] to-[#EDE1CF] text-[#641B2B]"
                  : "border-[#F5EBDD]/20 bg-[#2E0913] text-[#DCCBB5]"
              }`}
            >
              <Volume2 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-[#FFF9EF]">
                {isLive
                  ? trackMuted
                    ? `Source muted: ${sourceLabel || "Browser Tab Audio"}`
                    : `Streaming: ${sourceLabel || "Browser Tab Audio"}`
                  : broadcastStatus === "initializing"
                    ? "Waiting for browser tab picker..."
                    : "Ready to capture browser tab audio"}
              </p>
              <p className="font-mono text-[11px] text-[#DCCBB5]">
                {livekitState === "connected"
                  ? "LiveKit SFU ready · Chrome / Edge tab audio"
                  : livekitState === "reconnecting"
                    ? "Reconnecting to LiveKit SFU..."
                    : livekitState === "connecting"
                      ? "Establishing WebRTC media link..."
                      : "Media link offline — reconnect before sharing"}
              </p>
            </div>
          </div>

          <div className="flex w-full sm:w-auto items-center justify-end gap-2 shrink-0">
            {(livekitState === "disconnected" || livekitState === "failed") &&
              roomStatus !== "ENDED" && (
                <Button variant="outline" size="sm" onClick={onReconnectMedia}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reconnect Media
                </Button>
              )}

            {isLive ? (
              <Button
                variant="destructive"
                onClick={handleStop}
                disabled={busy}
                className="w-full sm:w-auto"
              >
                <MicOff className="h-4 w-4" />
                {busy ? "Stopping..." : "Stop Sharing Audio"}
              </Button>
            ) : (
              <Button
                variant="default"
                onClick={handleStart}
                disabled={!canStart}
                className="w-full sm:w-auto"
              >
                <Radio className="h-4 w-4" />
                {busy || broadcastStatus === "initializing"
                  ? "Starting Capture..."
                  : "Share Browser Tab Audio"}
              </Button>
            )}
          </div>
        </div>

        {/* Standby Routing Notes */}
        {!isLive && roomStatus !== "ENDED" && (
          <div className="rounded-[5px] hw-cream-well px-4 py-3 text-xs text-[#7A293A]">
            <p className="hw-label-ivory mb-1.5">Signal Patch Checklist</p>
            <ol className="list-decimal list-inside space-y-1 text-xs leading-relaxed">
              <li>Open YouTube, Spotify Web, or any web player in a separate browser tab.</li>
              <li>
                Press <strong className="text-[#42101D]">Share Browser Tab Audio</strong>, select
                that tab, and enable <strong className="text-[#42101D]">Share tab audio</strong>.
              </li>
              <li>
                Desktop Chrome and Edge support clean stereo tab routing; microphones are never
                captured automatically.
              </li>
            </ol>
          </div>
        )}

        {trackMuted && isLive && (
          <div className="flex items-start gap-2.5 rounded-[4px] border-2 border-dashed border-[#641B2B] bg-[#EDE1CF] px-3.5 py-2.5 text-xs text-[#42101D]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#641B2B]" />
            <span>
              Your browser or OS paused the shared audio track. Listeners will resume hearing audio
              once playback continues.
            </span>
          </div>
        )}

        {displayError && (
          <div
            role="alert"
            className="space-y-1 rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3.5 py-2.5 text-xs text-[#FFF9EF]"
          >
            <p className="font-semibold">{displayError}</p>
            {captureError?.guidance && <p className="text-[#DCCBB5]">{captureError.guidance}</p>}
          </div>
        )}

        {/* Collapsible Browser Audio Capabilities Drawer */}
        {capabilities && (
          <div className="border-t border-[#641B2B]/15 pt-3">
            <button
              type="button"
              onClick={() => setShowSpecs((v) => !v)}
              className="flex w-full items-center justify-between font-mono text-[11px] uppercase tracking-[0.09em] text-[#7A293A] hover:text-[#42101D] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Activity className="h-3.5 w-3.5 text-[#641B2B]" />
                Browser Audio Capabilities · Opus Stereo (48kHz) · {targetKbps} kbps
              </span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${showSpecs ? "rotate-180" : ""}`}
              />
            </button>

            {showSpecs && (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {capabilities.supportedSources.map((src) => (
                  <div key={src.type} className="rounded-[5px] hw-burgundy-well p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#FFF9EF]">
                        <Laptop className="h-3.5 w-3.5 text-[#F5EBDD]" />
                        {src.displayName}
                      </span>
                      <Badge variant={src.availableInBrowser ? "emerald" : "slate"}>
                        {src.platform}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-[#DCCBB5] leading-relaxed">{src.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
