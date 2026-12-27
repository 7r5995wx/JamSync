import { cn } from "@/lib/utils";

export type LedTone = "emerald" | "amber" | "cyan" | "red" | "cream" | "muted" | "off";

interface LedIndicatorProps {
  tone?: LedTone;
  size?: "xs" | "sm" | "md";
  pulse?: boolean;
  className?: string;
}

/* Strictly dual-tone lenses: Illuminated Highlight Cream, Muted Cream, or Recessed Burgundy */
const TONE_MAP: Record<LedTone, string> = {
  emerald:
    "bg-[radial-gradient(circle_at_35%_30%,#FFF9EF_0%,#F5EBDD_62%,#DCCBB5_100%)] shadow-[0_0_8px_rgba(255,249,239,0.85)]",
  cream:
    "bg-[radial-gradient(circle_at_35%_30%,#FFF9EF_0%,#F5EBDD_62%,#DCCBB5_100%)] shadow-[0_0_8px_rgba(255,249,239,0.85)]",
  amber:
    "bg-[radial-gradient(circle_at_35%_30%,#FFF9EF_0%,#EDE1CF_58%,#DCCBB5_100%)] shadow-[0_0_6px_rgba(245,235,221,0.55)]",
  cyan:
    "bg-[radial-gradient(circle_at_35%_30%,#FFF9EF_0%,#EDE1CF_58%,#DCCBB5_100%)] shadow-[0_0_6px_rgba(245,235,221,0.55)]",
  muted:
    "bg-[radial-gradient(circle_at_35%_30%,#F5EBDD_0%,#DCCBB5_68%,#7A293A_100%)]",
  red:
    "bg-[radial-gradient(circle_at_35%_30%,#7A293A_0%,#42101D_72%,#2E0913_100%)] ring-1 ring-[#F5EBDD]/55",
  off:
    "bg-[radial-gradient(circle_at_35%_30%,#641B2B_0%,#42101D_70%,#2E0913_100%)]",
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
        "inline-flex shrink-0 items-center justify-center rounded-full bg-[#42101D] p-[2px]",
        "border border-[#7A293A] shadow-[inset_0_1px_2px_rgba(30,5,11,0.9),0_1px_0_rgba(255,249,239,0.2)]",
        className
      )}
    >
      <span
        className={cn(
          "block rounded-full transition-shadow duration-200",
          SIZE_MAP[size],
          TONE_MAP[tone],
          pulse && tone !== "off" && tone !== "red" && "animate-pulse"
        )}
      />
    </span>
  );
}
