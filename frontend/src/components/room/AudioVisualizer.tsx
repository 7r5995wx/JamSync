"use client";

import { useEffect, useRef, useState } from "react";
import { LedIndicator } from "@/components/ui/led-indicator";

interface AudioVisualizerProps {
  mediaStream: MediaStream | null;
  active: boolean;
  label?: string;
}

const VU_SEGMENTS = 20;

interface VuLevels {
  left: number;
  right: number;
  leftPeak: number;
  rightPeak: number;
}

const IDLE_VU: VuLevels = { left: 0, right: 0, leftPeak: 0, rightPeak: 0 };

function computeRmsNormalized(buffer: Uint8Array<ArrayBuffer>): number {
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const sample = (buffer[i] - 128) / 128;
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buffer.length));
  if (rms <= 0.002) return 0;
  // Logarithmic meter scaling (-54 dBFS -> 0 dBFS) for realistic musical VU response
  const db = 20 * Math.log10(rms);
  return Math.min(1, Math.max(0, (db + 54) / 54));
}

export function AudioVisualizer({
  mediaStream,
  active,
  label = "Stereo Program Metering",
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  const peaksRef = useRef({ left: 0, right: 0 });
  const [vu, setVu] = useState<VuLevels>(IDLE_VU);

  useEffect(() => {
    activeRef.current = active;
    if (!active) {
      peaksRef.current = { left: 0, right: 0 };
      setVu(IDLE_VU);
    }
  }, [active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let audioCtx: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let splitter: ChannelSplitterNode | null = null;
    let leftAnalyser: AnalyserNode | null = null;
    let rightAnalyser: AnalyserNode | null = null;
    let lastUiUpdate = 0;

    const audioTracks = mediaStream?.getAudioTracks() ?? [];
    if (mediaStream && audioTracks.length > 0 && typeof window !== "undefined") {
      try {
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          audioCtx = new AudioContextCtor({ latencyHint: "interactive" });
          if (audioCtx.state === "suspended") {
            void audioCtx.resume().catch(() => undefined);
          }

          source = audioCtx.createMediaStreamSource(mediaStream);
          leftAnalyser = audioCtx.createAnalyser();
          leftAnalyser.fftSize = 128;
          leftAnalyser.smoothingTimeConstant = 0.72;

          rightAnalyser = audioCtx.createAnalyser();
          rightAnalyser.fftSize = 128;
          rightAnalyser.smoothingTimeConstant = 0.72;

          const channelCount = source.channelCount || 2;
          if (channelCount >= 2 && typeof audioCtx.createChannelSplitter === "function") {
            splitter = audioCtx.createChannelSplitter(2);
            source.connect(splitter);
            splitter.connect(leftAnalyser, 0);
            splitter.connect(rightAnalyser, 1);
          } else {
            source.connect(leftAnalyser);
            source.connect(rightAnalyser);
          }
        }
      } catch {
        audioCtx = null;
      }
    }

    const freqData = leftAnalyser
      ? new Uint8Array(new ArrayBuffer(leftAnalyser.frequencyBinCount))
      : null;
    const leftTimeData = leftAnalyser
      ? new Uint8Array(new ArrayBuffer(leftAnalyser.fftSize))
      : null;
    const rightTimeData = rightAnalyser
      ? new Uint8Array(new ArrayBuffer(rightAnalyser.fftSize))
      : null;

    const barCount = 40;
    const smoothBars = new Float32Array(barCount);

    const draw = (now: number) => {
      const { width, height } = canvas;
      ctx.clearRect(0, 0, width, height);

      const isSignalActive = activeRef.current && Boolean(leftAnalyser && rightAnalyser && freqData);

      if (isSignalActive && leftAnalyser && rightAnalyser && freqData && leftTimeData && rightTimeData) {
        if (audioCtx?.state === "suspended") {
          void audioCtx.resume().catch(() => undefined);
        }
        leftAnalyser.getByteFrequencyData(freqData);
        leftAnalyser.getByteTimeDomainData(leftTimeData);
        rightAnalyser.getByteTimeDomainData(rightTimeData);

        const leftLevel = computeRmsNormalized(leftTimeData);
        const rightLevel = computeRmsNormalized(rightTimeData);

        peaksRef.current.left = Math.max(leftLevel, peaksRef.current.left - 0.015);
        peaksRef.current.right = Math.max(rightLevel, peaksRef.current.right - 0.015);

        if (now - lastUiUpdate >= 50) {
          lastUiUpdate = now;
          setVu({
            left: leftLevel,
            right: rightLevel,
            leftPeak: peaksRef.current.left,
            rightPeak: peaksRef.current.right,
          });
        }
      } else {
        peaksRef.current = { left: 0, right: 0 };
      }

      const gap = 3;
      const barWidth = (width - gap * (barCount - 1)) / barCount;

      for (let i = 0; i < barCount; i++) {
        let target = 0;
        if (isSignalActive && freqData) {
          const binIndex = Math.min(freqData.length - 1, Math.floor((i / barCount) * freqData.length));
          target = freqData[binIndex] / 255;
        }
        smoothBars[i] = smoothBars[i] * 0.72 + target * 0.28;

        const norm = isSignalActive ? smoothBars[i] : 0;
        const barH = Math.max(2, norm * (height - 6));
        const x = i * (barWidth + gap);
        const y = height - barH - 2;

        if (!isSignalActive) {
          ctx.fillStyle = "rgba(155, 164, 175, 0.14)";
        } else if (norm > 0.78) {
          ctx.fillStyle = "#DF9E42";
        } else if (norm > 0.35) {
          ctx.fillStyle = "#2ECC87";
        } else {
          ctx.fillStyle = "rgba(82, 182, 196, 0.72)";
        }
        ctx.fillRect(x, y, Math.max(2, barWidth), barH);
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(rafId);
      try {
        source?.disconnect();
        splitter?.disconnect();
        leftAnalyser?.disconnect();
        rightAnalyser?.disconnect();
        void audioCtx?.close();
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [mediaStream]);

  const hasAudioSignal = active && Boolean(mediaStream && mediaStream.getAudioTracks().length > 0);

  return (
    <div className="rounded-[5px] hw-well p-3.5 sm:p-4 space-y-3">
      {/* Top OLED Telemetry Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
        <div className="flex items-center gap-2">
          <LedIndicator tone={hasAudioSignal ? "emerald" : "off"} size="xs" pulse={hasAudioSignal} />
          <span className="hw-engraved">{label}</span>
        </div>
        <span
          className={`font-mono text-[10px] uppercase tracking-[0.11em] ${
            hasAudioSignal ? "text-[#5CE6A8]" : "text-[#7A8490]"
          }`}
        >
          {hasAudioSignal ? "Live Audio Signal" : "Standby · Zero Signal"}
        </span>
      </div>

      {/* Stereo Segmented L/R VU Bars */}
      <div className="space-y-1.5">
        <ChannelVuRow channel="L" level={vu.left} peak={vu.leftPeak} active={hasAudioSignal} />
        <ChannelVuRow channel="R" level={vu.right} peak={vu.rightPeak} active={hasAudioSignal} />
      </div>

      {/* Frequency Spectrum Canvas + Scale */}
      <div className="pt-1">
        <canvas
          ref={canvasRef}
          width={640}
          height={44}
          aria-label="Real-time audio frequency spectrum"
          className="h-11 w-full block"
        />
        <div className="mt-1 flex justify-between font-mono text-[9px] uppercase tracking-[0.1em] text-[#66707C]">
          <span>-54 dB</span>
          <span>-24 dB</span>
          <span>-12 dB</span>
          <span>-3 dB</span>
          <span>0 dB</span>
        </div>
      </div>
    </div>
  );
}

function ChannelVuRow({
  channel,
  level,
  peak,
  active,
}: {
  channel: "L" | "R";
  level: number;
  peak: number;
  active: boolean;
}) {
  const litSegments = active ? Math.round(level * VU_SEGMENTS) : 0;
  const peakIndex = active && peak > 0.04 ? Math.min(VU_SEGMENTS - 1, Math.floor(peak * VU_SEGMENTS)) : -1;

  return (
    <div className="flex items-center gap-2.5">
      <span className="w-3 font-mono text-[10px] font-semibold text-[#8A94A0]">{channel}</span>
      <div
        className="grid flex-1 gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${VU_SEGMENTS}, minmax(0, 1fr))` }}
        aria-label={`${channel} channel meter`}
      >
        {Array.from({ length: VU_SEGMENTS }).map((_, index) => {
          const isLit = index < litSegments || index === peakIndex;
          let colorClass = "bg-[#191D22]";
          if (isLit) {
            if (index >= VU_SEGMENTS - 3) {
              colorClass = "bg-[#D95D4B] shadow-[0_0_6px_rgba(217,93,75,0.65)]";
            } else if (index >= VU_SEGMENTS - 7) {
              colorClass = "bg-[#DF9E42] shadow-[0_0_6px_rgba(223,158,66,0.55)]";
            } else {
              colorClass = "bg-[#2ECC87] shadow-[0_0_5px_rgba(46,204,135,0.45)]";
            }
          }
          return (
            <span
              key={index}
              className={`h-2.5 rounded-[1.5px] transition-colors duration-75 ${colorClass}`}
            />
          );
        })}
      </div>
    </div>
  );
}
