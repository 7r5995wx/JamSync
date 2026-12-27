import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  [
    "inline-flex items-center gap-1.5 rounded-[4px] px-2.5 py-0.5",
    "font-mono text-[10px] font-semibold uppercase tracking-[0.09em]",
    "transition-colors",
  ].join(" "),
  {
    variants: {
      variant: {
        default: "border border-[#641B2B]/35 bg-[#FFF9EF] text-[#641B2B] shadow-[inset_0_1px_0_#FFF9EF]",
        emerald: "border border-[#F5EBDD]/45 bg-[#FFF9EF] text-[#42101D] shadow-[inset_0_1px_0_#FFF9EF]",
        amber: "border border-dashed border-[#641B2B]/55 bg-[#EDE1CF] text-[#641B2B]",
        cyan: "border border-[#641B2B]/40 bg-[#F5EBDD] text-[#641B2B]",
        rose: "border-2 border-[#7A293A] bg-[#42101D] text-[#FFF9EF]",
        paper: "border border-[#42101D]/45 bg-[#FFF9EF] text-[#42101D]",
        slate: "border border-[#F5EBDD]/24 bg-[#42101D] text-[#DCCBB5]",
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
