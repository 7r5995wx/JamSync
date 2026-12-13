"use client";

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  mediaStream: MediaStream | null;
  active: boolean;
}

export function AudioVisualizer({ mediaStream, active }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animationId = 0;
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let dataArray: Uint8Array<ArrayBuffer> | null = null;

    if (
      mediaStream &&
      mediaStream.getAudioTracks().length > 0 &&
      typeof AudioContext !== "undefined"
    ) {
      try {
        audioCtx = new AudioContext({ latencyHint: "interactive" });
        if (audioCtx.state === "suspended") {
          void audioCtx.resume().catch(() => undefined);
        }
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 128;
        source = audioCtx.createMediaStreamSource(mediaStream);
        source.connect(analyser);
        dataArray = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        analyser = null;
      }
    }

    let phase = 0;
    const render = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      // Hairline center calibration rule
      ctx.strokeStyle = "rgba(242, 239, 231, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();

      const barCount = 48;
      const gap = 5;
      const barWidth = (width - gap * (barCount - 1)) / barCount;

      if (analyser && dataArray && activeRef.current) {
        if (audioCtx?.state === "suspended") {
          void audioCtx.resume().catch(() => undefined);
        }
        analyser.getByteFrequencyData(dataArray);
      }

      phase += 0.05;
      const isLive = activeRef.current;

      for (let i = 0; i < barCount; i++) {
        let normalized = 0.06;
        if (analyser && dataArray && isLive) {
          const bin = Math.min(dataArray.length - 1, Math.floor((i / barCount) * dataArray.length));
          normalized = Math.max(0.06, dataArray[bin] / 255);
        } else if (isLive) {
          normalized = 0.14 + 0.12 * Math.abs(Math.sin(phase + i * 0.35));
        } else {
          normalized = 0.05 + 0.02 * Math.sin(phase * 0.4 + i * 0.4);
        }

        const barHeight = Math.max(3, normalized * (height - 12));
        const x = i * (barWidth + gap);
        const y = (height - barHeight) / 2;

        if (!isLive) {
          ctx.fillStyle = "rgba(166, 170, 154, 0.24)";
        } else if (normalized > 0.78) {
          ctx.fillStyle = "#C87552"; // Terracotta analog peak
        } else if (normalized > 0.36) {
          ctx.fillStyle = "#D8E36A"; // Acid lime signal
        } else {
          ctx.fillStyle = "#F2EFE7"; // Warm paper low-level floor
        }

        ctx.fillRect(x, y, barWidth, barHeight);
      }

      animationId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationId);
      source?.disconnect();
      analyser?.disconnect();
      if (audioCtx && audioCtx.state !== "closed") {
        void audioCtx.close();
      }
    };
  }, [mediaStream]);

  return (
    <div className="min-w-0 overflow-hidden rounded-[3px] border border-[#F2EFE7]/12 bg-[#171916] px-4 py-3">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.12em] text-[#A6AA9A]">
        <span>Signal Monitor</span>
        <span>{active ? "48 kHz Stereo" : "Idle"}</span>
      </div>
      <canvas ref={canvasRef} width={680} height={96} className="block h-20 w-full max-w-full" />
    </div>
  );
}
