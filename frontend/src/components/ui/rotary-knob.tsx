"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import {
  KNOB_MIN_ANGLE,
  KNOB_SWEEP_DEG,
  knobValueToAngle,
  knobValueToRatio,
  snapKnobValue,
} from "@/lib/knobMath";

interface RotaryKnobProps {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: number;
  label: string;
  readout?: string;
  size?: "sm" | "md" | "lg";
  accent?: "amber" | "emerald" | "cyan" | "cream";
  disabled?: boolean;
  className?: string;
}

const SIZE_CONFIG = {
  sm: { box: 68, dial: 44, ticksRadius: 30 },
  md: { box: 88, dial: 56, ticksRadius: 39 },
  lg: { box: 108, dial: 68, ticksRadius: 48 },
};

export function RotaryKnob({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.02,
  defaultValue,
  label,
  readout,
  size = "lg",
  disabled = false,
  className,
}: RotaryKnobProps) {
  const dragRef = React.useRef<{ startY: number; startValue: number } | null>(null);
  const ratio = knobValueToRatio(value, min, max);
  const angle = knobValueToAngle(value, min, max);
  const cfg = SIZE_CONFIG[size];
  const tickCount = 21;

  const commitValue = (next: number) => {
    if (disabled) return;
    onChange(snapKnobValue(next, min, max, step));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startValue: value };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || disabled) return;
    const deltaY = dragRef.current.startY - e.clientY;
    const span = max - min;
    const next = dragRef.current.startValue + (deltaY / 130) * span;
    commitValue(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if capture already released
      }
      dragRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const coarse = step * 5;
    switch (e.key) {
      case "ArrowUp":
      case "ArrowRight":
        e.preventDefault();
        commitValue(value + step);
        break;
      case "ArrowDown":
      case "ArrowLeft":
        e.preventDefault();
        commitValue(value - step);
        break;
      case "PageUp":
        e.preventDefault();
        commitValue(value + coarse);
        break;
      case "PageDown":
        e.preventDefault();
        commitValue(value - coarse);
        break;
      case "Home":
        e.preventDefault();
        commitValue(min);
        break;
      case "End":
        e.preventDefault();
        commitValue(max);
        break;
      default:
        break;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled || document.activeElement !== e.currentTarget) return;
    e.preventDefault();
    const dir = e.deltaY < 0 ? 1 : -1;
    commitValue(value + dir * step);
  };

  const displayText = readout ?? `${Math.round(ratio * 100)}%`;

  return (
    <div className={cn("inline-flex flex-col items-center gap-1.5 select-none", className)}>
      <span className="hw-label-cream">{label}</span>

      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(3))}
        aria-valuetext={displayText}
        aria-disabled={disabled}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={() => {
          if (!disabled && typeof defaultValue === "number") {
            commitValue(defaultValue);
          }
        }}
        onKeyDown={handleKeyDown}
        onWheel={handleWheel}
        style={{ width: cfg.box, height: cfg.box }}
        className={cn(
          "relative flex items-center justify-center rounded-full touch-none cursor-grab active:cursor-grabbing",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EF] focus-visible:ring-offset-2 focus-visible:ring-offset-[#42101D]",
          disabled && "opacity-45 cursor-not-allowed"
        )}
      >
        {/* Strict Dual-Tone Radial Tick Scale */}
        <svg
          width={cfg.box}
          height={cfg.box}
          viewBox={`0 0 ${cfg.box} ${cfg.box}`}
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
        >
          {Array.from({ length: tickCount }).map((_, index) => {
            const tickRatio = index / (tickCount - 1);
            const tickDeg = KNOB_MIN_ANGLE + tickRatio * KNOB_SWEEP_DEG - 90;
            const rad = (tickDeg * Math.PI) / 180;
            const cx = cfg.box / 2;
            const cy = cfg.box / 2;
            const inner = cfg.ticksRadius - (index % 5 === 0 ? 4 : 2.5);
            const outer = cfg.ticksRadius;
            const x1 = cx + Math.cos(rad) * inner;
            const y1 = cy + Math.sin(rad) * inner;
            const x2 = cx + Math.cos(rad) * outer;
            const y2 = cy + Math.sin(rad) * outer;
            const isLit = !disabled && ratio > 0 && tickRatio <= ratio + 0.01;
            return (
              <line
                key={index}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isLit ? "#FFF9EF" : "rgba(220,203,181,0.34)"}
                strokeWidth={index % 5 === 0 ? 1.8 : 1.15}
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        {/* Deep Burgundy Machined Rotary Body with Warm Cream Indicator */}
        <div
          style={{ width: cfg.dial, height: cfg.dial }}
          className="relative flex items-center justify-center rounded-full border border-[#2E0913] bg-[#2E0913] p-[3px] shadow-[0_6px_14px_rgba(30,5,11,0.85),inset_0_1px_2px_rgba(245,235,221,0.2)]"
        >
          <div
            style={{ transform: `rotate(${angle}deg)` }}
            className={cn(
              "relative h-full w-full rounded-full border border-[#F5EBDD]/28 transition-transform duration-75",
              "bg-[conic-gradient(from_180deg_at_50%_50%,#7A293A_0deg,#42101D_90deg,#8C3245_180deg,#42101D_270deg,#7A293A_360deg)]",
              "shadow-[inset_0_2px_3px_rgba(255,249,239,0.24),inset_0_-3px_6px_rgba(30,5,11,0.8)]"
            )}
          >
            {/* Cream Pointer Indicator */}
            <span
              style={{
                backgroundColor: disabled ? "#DCCBB5" : "#FFF9EF",
                boxShadow: disabled ? "none" : "0 0 6px rgba(255,249,239,0.8)",
              }}
              className="absolute left-1/2 top-[4px] h-[28%] w-[2.5px] -translate-x-1/2 rounded-full"
            />
          </div>
        </div>
      </div>

      {/* Recessed Burgundy Digital Readout Well */}
      <div className="hw-burgundy-well rounded-[3px] px-2.5 py-0.5 font-mono text-[10px] tabular-nums tracking-[0.06em]">
        <span className={disabled ? "text-[#DCCBB5]/60" : "text-[#FFF9EF]"}>{displayText}</span>
      </div>
    </div>
  );
}
