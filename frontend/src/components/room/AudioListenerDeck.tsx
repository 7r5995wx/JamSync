"use client";

import { useEffect, useRef, useState } from "react";
import { Headphones, Play, RefreshCw, Volume2, VolumeX, Waves } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";
import { RotaryKnob } from "@/components/ui/rotary-knob";
import { AudioVisualizer } from "@/components/room/AudioVisualizer";
import { attachRemoteStreamToAudio } from "@/lib/audioPlayback";
import type { SubscribedAudioTelemetry } from "@/lib/livekit";
import {
  formatGainReadout,
  getPreferredListenerVolume,
  setPreferredListenerVolume,
} from "@/lib/preferences";
import type { RealtimeConnectionState, RoomStatus } from "@/types/jamsync";

interface AudioListenerDeckProps {
  roomStatus: RoomStatus;
  broadcasting: boolean;
  broadcasterName: string;
  sourceLabel?: string | null;
  remoteStream: MediaStream | null;
  remoteMuted: boolean;
  canPlaybackAudio: boolean;
  livekitState: RealtimeConnectionState;
  livekitError?: string | null;
  hostReconnecting: boolean;
  hostStoppedSharing: boolean;
  subscribedTelemetry?: SubscribedAudioTelemetry | null;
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
  hostReconnecting,
  hostStoppedSharing,
  subscribedTelemetry,
  onResumePlayback,
  onReconnectMedia,
}: AudioListenerDeckProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  useEffect(() => {
    setVolume(getPreferredListenerVolume());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const el = audioRef.current;
    if (!el) return;

    void attachRemoteStreamToAudio(el, remoteStream, { volume, muted }).then((result) => {
      if (!cancelled) {
        setAutoplayBlocked(result.autoplayBlocked);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [remoteStream]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
    el.muted = muted;
  }, [volume, muted]);

  const handleVolumeUpdate = (nextVol: number) => {
    const saved = setPreferredListenerVolume(nextVol);
    setVolume(saved);
    if (saved > 0 && muted) {
      setMuted(false);
    }
  };

  const handleUnlockAudio = async () => {
    await onResumePlayback();
    const el = audioRef.current;
    if (el) {
      try {
        await el.play();
        setAutoplayBlocked(false);
      } catch {
        setAutoplayBlocked(true);
      }
    }
  };

  const hasRemoteAudio = Boolean(remoteStream && remoteStream.getAudioTracks().length > 0);
  const needsAutoplayGesture =
    autoplayBlocked || (!canPlaybackAudio && (hasRemoteAudio || broadcasting));
  const isActivelyStreaming =
    hasRemoteAudio && !remoteMuted && !needsAutoplayGesture && roomStatus !== "ENDED";
  const effectiveVolume = muted ? 0 : volume;
  const gainReadout = formatGainReadout(effectiveVolume);

  const deckStatus = () => {
    if (roomStatus === "ENDED") return <Badge variant="rose">Party Ended</Badge>;
    if (livekitState === "failed") return <Badge variant="rose">Connection Failed</Badge>;
    if (livekitState === "connecting") return <Badge variant="amber">Connecting</Badge>;
    if (livekitState === "reconnecting" || hostReconnecting) {
      return <Badge variant="amber">Reconnecting</Badge>;
    }
    if (needsAutoplayGesture) return <Badge variant="amber">Click to Listen</Badge>;
    if (hasRemoteAudio && remoteMuted) return <Badge variant="amber">Paused by Host</Badge>;
    if (hasRemoteAudio) return <Badge variant="emerald">Streaming Live</Badge>;
    if (broadcasting) return <Badge variant="amber">Tuning Stream</Badge>;
    if (hostStoppedSharing) return <Badge variant="slate">Host Stopped</Badge>;
    return <Badge variant="slate">Standby</Badge>;
  };

  const rxKbps =
    subscribedTelemetry?.rxBitrateBps != null
      ? Math.round(subscribedTelemetry.rxBitrateBps / 1000)
      : null;

  return (
    <section className="rounded-[6px] hw-faceplate overflow-hidden">
      <audio ref={audioRef} autoPlay playsInline className="hidden" />

      {/* Top Receiver Panel Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] hw-brushed-strip px-5 py-4 sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <LedIndicator
              tone={
                isActivelyStreaming
                  ? "emerald"
                  : needsAutoplayGesture || livekitState === "reconnecting"
                    ? "amber"
                    : "off"
              }
              size="sm"
              pulse={isActivelyStreaming}
            />
            <span className="hw-engraved">Listener Stage</span>
          </div>
          <h2 className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
            {hasRemoteAudio
              ? sourceLabel || `${broadcasterName}’s Live Feed`
              : roomStatus === "ENDED"
                ? "Listening Party Ended"
                : "Awaiting Host Stream"}
          </h2>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.09em] text-[#9BA4AF]">
            WebRTC SFU Receiver · Read-Only Listener
          </p>
        </div>

        <div className="flex items-center gap-2">{deckStatus()}</div>
      </div>

      <div className="space-y-4 p-5 sm:p-6">
        {/* Stereo Receiver Metering */}
        <AudioVisualizer
          mediaStream={remoteStream}
          active={isActivelyStreaming}
          label="Receiver Output Bus · L / R Metering"
        />

        {/* Autoplay Gesture Prompt Banner */}
        {needsAutoplayGesture && roomStatus !== "ENDED" && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-[5px] border border-[#DF9E42]/65 bg-gradient-to-b from-[#2A1F10] to-[#19130A] p-4 shadow-[0_6px_18px_rgba(0,0,0,0.45)]">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] bg-[#DF9E42] text-[#111315]">
                <Waves className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[#F2EDE2]">
                  Audio stream is live — enable playback
                </p>
                <p className="text-xs text-[#E4C690]">
                  Playback blocked by browser autoplay policy until activated once.
                </p>
              </div>
            </div>
            <Button variant="default" size="sm" onClick={handleUnlockAudio}>
              <Play className="h-3.5 w-3.5" />
              Enable Audio Playback
            </Button>
          </div>
        )}

        {/* Rotary Master Volume + Receiver Controls Deck */}
        <div className="rounded-[5px] hw-gunmetal p-4 sm:p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            {/* Signal Status Summary */}
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[5px] border ${
                  isActivelyStreaming
                    ? "border-[#2ECC87]/60 bg-[#0F241A] text-[#5CE6A8]"
                    : "border-white/10 bg-[#0D1013] text-[#88929E]"
                }`}
              >
                <Headphones className="h-5 w-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-[#F2EDE2] truncate">
                  {livekitState === "connecting"
                    ? "Connecting receiver session..."
                    : hasRemoteAudio
                      ? remoteMuted
                        ? `${broadcasterName} paused source audio`
                        : "Receiving real-time browser tab audio"
                      : hostStoppedSharing
                        ? "Host stopped sharing audio — listening for resume"
                        : `Tuned to ${broadcasterName} — stream starts automatically`}
                </p>

                {/* Live Receiver Telemetry Strip */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.09em] text-[#88929E]">
                  <span className="text-[#7BD3DF]">
                    RX: {rxKbps !== null ? `${rxKbps} kbps` : "Standby"}
                  </span>
                  <span>·</span>
                  <span>
                    Jitter Buf:{" "}
                    {subscribedTelemetry?.avgJitterBufferDelayMs != null
                      ? `${subscribedTelemetry.avgJitterBufferDelayMs} ms`
                      : "25 ms target"}
                  </span>
                  {subscribedTelemetry?.rttMs != null && (
                    <>
                      <span>·</span>
                      <span>RTT: {Math.round(subscribedTelemetry.rttMs)} ms</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Tactile Rotary Output Gain + Synced Accessible Fader */}
            <div className="flex flex-wrap items-center justify-between md:justify-end gap-5 rounded-[5px] hw-well px-4 py-3">
              <RotaryKnob
                value={effectiveVolume}
                onChange={handleVolumeUpdate}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0.85}
                size="md"
                accent={muted ? "amber" : "emerald"}
                label="Master Gain"
                readout={muted ? "MUTED" : `${gainReadout.percentLabel} · ${gainReadout.dbLabel}`}
              />

              <div className="flex flex-col gap-2.5 min-w-[155px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="hw-engraved">Trim Fader</span>
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    title={muted ? "Unmute" : "Mute"}
                    aria-label={muted ? "Unmute listener output" : "Mute listener output"}
                    className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] cursor-pointer transition-colors ${
                      muted
                        ? "border-[#D95D4B]/60 bg-[#25120F] text-[#F18D7E]"
                        : "border-white/15 bg-[#1B1F24] text-[#D7D2C6] hover:border-[#DF9E42]/50"
                    }`}
                  >
                    {muted || volume === 0 ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5" />
                        <span>Muted</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-[#5CE6A8]" />
                        <span>Active</span>
                      </>
                    )}
                  </button>
                </div>

                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectiveVolume}
                  onChange={(e) => handleVolumeUpdate(Number(e.target.value))}
                  aria-label="Listener volume"
                  className="lounge-slider w-full cursor-pointer"
                />

                {(livekitState === "disconnected" || livekitState === "failed") &&
                  roomStatus !== "ENDED" && (
                    <Button variant="outline" size="sm" onClick={onReconnectMedia}>
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reconnect Audio
                    </Button>
                  )}
              </div>
            </div>
          </div>
        </div>

        {hostReconnecting && roomStatus !== "ENDED" && (
          <div className="rounded-[4px] border border-[#DF9E42]/45 bg-[#1D160C] px-3.5 py-2 text-xs text-[#F0BC6B]">
            Host connection interrupted — awaiting stream recovery.
          </div>
        )}

        {livekitState === "failed" && livekitError && (
          <div
            role="alert"
            className="rounded-[4px] border border-[#D95D4B]/55 bg-[#1F100E] px-3.5 py-2 text-xs text-[#F5B0A6]"
          >
            {livekitError}
          </div>
        )}
      </div>
    </section>
  );
}
