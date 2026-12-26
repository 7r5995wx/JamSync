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
  tone = "emerald",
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
        "group flex w-full items-center justify-between gap-3 rounded-[4px] border border-white/10 bg-[#14171B] px-3.5 py-2.5 text-left",
        "shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_2px_6px_rgba(0,0,0,0.35)]",
        "transition-colors hover:border-white/18 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF9E42]",
        className
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <LedIndicator tone={checked ? tone : "off"} size="xs" />
          <span className="font-mono text-[11px] font-medium uppercase tracking-[0.09em] text-[#F2EDE2]">
            {label}
          </span>
        </div>
        {description && <p className="mt-0.5 text-[11px] text-[#88929E]">{description}</p>}
      </div>

      {/* Physical Slide Switch Track */}
      <div className="flex shrink-0 items-center gap-2">
        <span
          className={cn(
            "font-mono text-[10px] uppercase tracking-[0.12em]",
            checked ? "text-[#F0BC6B]" : "text-[#7A8490]"
          )}
        >
          {checked ? onLabel : offLabel}
        </span>

        <span
          aria-hidden="true"
          className="relative inline-flex h-7 w-13 items-center rounded-[3px] border border-[#2B3139] bg-[#080A0C] p-1 shadow-[inset_0_2px_5px_rgba(0,0,0,0.9)]"
        >
          <span
            className={cn(
              "inline-flex h-5 w-5.5 items-center justify-center rounded-[2px] border transition-transform duration-150",
              "bg-[repeating-linear-gradient(90deg,rgba(255,255,255,0.06)_0px,rgba(255,255,255,0.06)_1px,transparent_1px,transparent_3px),linear-gradient(180deg,#525963_0%,#2A2F36_100%)]",
              "border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_4px_rgba(0,0,0,0.8)]",
              checked ? "translate-x-5.5 border-[#DF9E42]/60" : "translate-x-0"
            )}
          >
            <span
              className={cn(
                "h-2.5 w-[2px] rounded-full",
                checked
                  ? tone === "red"
                    ? "bg-[#D95D4B]"
                    : tone === "amber"
                      ? "bg-[#DF9E42]"
                      : "bg-[#2ECC87]"
                  : "bg-[#6C7581]"
              )}
            />
          </span>
        </span>
      </div>
    </button>
  );
}
