"use client";

import { useEffect, useRef } from "react";

interface AudioVisualizerProps {
  mediaStream: MediaStream | null;
  active: boolean;
}

export function AudioVisualizer({ mediaStream, active }: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

    if (mediaStream && active && mediaStream.getAudioTracks().length > 0 && typeof AudioContext !== "undefined") {
      try {
        audioCtx = new AudioContext();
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

      const barCount = 44;
      const gap = 4;
      const barWidth = (width - gap * (barCount - 1)) / barCount;

      if (analyser && dataArray) {
        analyser.getByteFrequencyData(dataArray);
      }

      phase += 0.06;

      for (let i = 0; i < barCount; i++) {
        let normalized = 0.08;
        if (analyser && dataArray) {
          const bin = Math.min(dataArray.length - 1, Math.floor((i / barCount) * dataArray.length));
          normalized = Math.max(0.08, dataArray[bin] / 255);
        } else if (active) {
          normalized = 0.16 + 0.14 * Math.abs(Math.sin(phase + i * 0.35));
        } else {
          normalized = 0.06 + 0.03 * Math.sin(phase * 0.5 + i * 0.4);
        }

        const barHeight = Math.max(4, normalized * (height - 8));
        const x = i * (barWidth + gap);
        const y = (height - barHeight) / 2;

        const gradient = ctx.createLinearGradient(0, y, 0, y + barHeight);
        if (active) {
          gradient.addColorStop(0, "#a855f7");
          gradient.addColorStop(0.5, "#ec4899");
          gradient.addColorStop(1, "#10b981");
        } else {
          gradient.addColorStop(0, "rgba(148, 163, 184, 0.35)");
          gradient.addColorStop(1, "rgba(148, 163, 184, 0.15)");
        }

        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 4);
        ctx.fill();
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
  }, [mediaStream, active]);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-black/40 p-4">
      <canvas ref={canvasRef} width={680} height={110} className="h-24 w-full" />
    </div>
  );
}
