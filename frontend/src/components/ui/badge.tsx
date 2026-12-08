import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-[2px] px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] border",
  {
    variants: {
      variant: {
        default: "bg-[#D8E36A]/12 text-[#D8E36A] border-[#D8E36A]/35",
        emerald: "bg-[#D8E36A]/14 text-[#D8E36A] border-[#D8E36A]/40",
        amber: "bg-[#C87552]/14 text-[#E39A79] border-[#C87552]/40",
        rose: "bg-[#C87552]/20 text-[#EEA687] border-[#C87552]/55",
        paper: "bg-[#F2EFE7] text-[#171916] border-[#171916]/15",
        slate: "bg-[#171916]/60 text-[#A6AA9A] border-[#F2EFE7]/15",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
