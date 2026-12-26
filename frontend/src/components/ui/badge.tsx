import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  [
    "inline-flex items-center gap-1.5 rounded-[3px] px-2.5 py-0.5",
    "font-mono text-[10px] font-medium uppercase tracking-[0.09em]",
    "shadow-[inset_0_1px_2px_rgba(0,0,0,0.65),0_1px_0_rgba(255,255,255,0.05)]",
    "transition-colors",
  ].join(" "),
  {
    variants: {
      variant: {
        default: "border border-[#DF9E42]/45 bg-[#1B160E] text-[#F0BC6B]",
        emerald: "border border-[#2ECC87]/45 bg-[#0D1C15] text-[#5CE6A8]",
        amber: "border border-[#DF9E42]/45 bg-[#1D170E] text-[#F0BC6B]",
        cyan: "border border-[#52B6C4]/45 bg-[#0E191C] text-[#7BD3DF]",
        rose: "border border-[#D95D4B]/50 bg-[#1E100E] text-[#F18D7E]",
        paper: "border border-[#E5DEC9]/65 bg-[#EAE4D4] text-[#141619] shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]",
        slate: "border border-white/14 bg-[#0D1013] text-[#A2ACB7]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}
