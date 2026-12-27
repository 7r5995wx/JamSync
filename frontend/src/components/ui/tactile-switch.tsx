"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { LedIndicator, type LedTone } from "@/components/ui/led-indicator";

interface TactileSwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  onLabel?: string;
  offLabel?: string;
  description?: string;
  disabled?: boolean;
  tone?: Exclude<LedTone, "off">;
  className?: string;
}

export function TactileSwitch({
  checked,
  onCheckedChange,
  label,
  onLabel = "ON",
  offLabel = "OFF",
  description,
  disabled = false,
  tone = "cream",
  className,
}: TactileSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onCheckedChange(!checked);
      }}
      className={cn(
        "group flex w-full items-center justify-between gap-3 rounded-[5px] border border-[#641B2B]/25 bg-[#EDE1CF] px-3.5 py-2.5 text-left text-[#641B2B]",
        "shadow-[inset_0_1px_0_#FFF9EF,0_2px_6px_rgba(42,8,18,0.12)]",
        "transition-colors hover:bg-[#FFF9EF] cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#641B2B]",
        className
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <LedIndicator tone={checked ? tone : "off"} size="xs" />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.09em] text-[#641B2B]">
            {label}
          </span>
        </div>
        {description && <p className="mt-0.5 text-[11px] text-[#7A293A]">{description}</p>}
      </div>

      {/* Tactile Burgundy Well + Sliding Ivory/Burgundy Actuator */}
      <div className="flex shrink-0 items-center gap-2">
        <span
          className={cn(
            "font-mono text-[10px] font-semibold uppercase tracking-[0.12em]",
            checked ? "text-[#42101D]" : "text-[#7A293A]"
          )}
        >
          {checked ? onLabel : offLabel}
        </span>

        <span
          aria-hidden="true"
          className="relative inline-flex h-7 w-13 items-center rounded-[4px] border border-[#641B2B] bg-[#42101D] p-1 shadow-[inset_0_2px_5px_rgba(30,5,11,0.9)]"
        >
          <span
            className={cn(
              "inline-flex h-5 w-5.5 items-center justify-center rounded-[2px] border transition-transform duration-150",
              checked
                ? "translate-x-5.5 border-[#FFF9EF] bg-gradient-to-b from-[#FFF9EF] to-[#EDE1CF] shadow-[0_2px_5px_rgba(30,5,11,0.75)]"
                : "translate-x-0 border-[#DCCBB5]/35 bg-gradient-to-b from-[#7A293A] to-[#641B2B] shadow-[inset_0_1px_0_rgba(255,249,239,0.2),0_2px_4px_rgba(30,5,11,0.75)]"
            )}
          >
            <span
              className={cn(
                "h-2.5 w-[2px] rounded-full",
                checked ? "bg-[#641B2B]" : "bg-[#DCCBB5]"
              )}
            />
          </span>
        </span>
      </div>
    </button>
  );
}
