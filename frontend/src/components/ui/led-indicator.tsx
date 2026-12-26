import { cn } from "@/lib/utils";

export type LedTone = "emerald" | "amber" | "cyan" | "red" | "off";

interface LedIndicatorProps {
  tone?: LedTone;
  size?: "xs" | "sm" | "md";
  pulse?: boolean;
  className?: string;
}

const TONE_MAP: Record<LedTone, string> = {
  emerald:
    "bg-[radial-gradient(circle_at_35%_30%,#A8FFD4_0%,#2ECC87_52%,#136B43_100%)] shadow-[0_0_8px_rgba(46,204,135,0.75)]",
  amber:
    "bg-[radial-gradient(circle_at_35%_30%,#FFE5A8_0%,#DF9E42_55%,#8A5714_100%)] shadow-[0_0_8px_rgba(223,158,66,0.72)]",
  cyan:
    "bg-[radial-gradient(circle_at_35%_30%,#C4F4FB_0%,#52B6C4_55%,#1D5F6A_100%)] shadow-[0_0_8px_rgba(82,182,196,0.68)]",
  red:
    "bg-[radial-gradient(circle_at_35%_30%,#FFB8AD_0%,#D95D4B_55%,#7A2218_100%)] shadow-[0_0_8px_rgba(217,93,75,0.75)]",
  off: "bg-[radial-gradient(circle_at_35%_30%,#434A54_0%,#242930_65%,#14171B_100%)]",
};

const SIZE_MAP = {
  xs: "h-2 w-2",
  sm: "h-2.5 w-2.5",
  md: "h-3 w-3",
};

export function LedIndicator({
  tone = "off",
  size = "sm",
  pulse = false,
  className,
}: LedIndicatorProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-[#090B0D] p-[2px]",
        "border border-white/10 shadow-[inset_0_1px_2px_rgba(0,0,0,0.9),0_1px_0_rgba(255,255,255,0.06)]",
        className
      )}
    >
      <span
        className={cn(
          "block rounded-full transition-shadow duration-200",
          SIZE_MAP[size],
          TONE_MAP[tone],
          pulse && tone !== "off" && "animate-pulse"
        )}
      />
    </span>
  );
}
