import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[4px]",
    "text-sm font-medium tracking-[-0.01em] select-none cursor-pointer",
    "transition-[transform,box-shadow,filter,background-color,border-color] duration-150",
    "active:translate-y-[1px] disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF9E42] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101214]",
  ].join(" "),
  {
    variants: {
      variant: {
        default: [
          "bg-gradient-to-b from-[#F0BC6B] via-[#DF9E42] to-[#BD7E27] text-[#111315] font-semibold",
          "border border-[#F5CC86]/55",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-2px_0_rgba(92,54,8,0.45),0_4px_12px_rgba(0,0,0,0.5)]",
          "hover:brightness-105 active:shadow-[inset_0_2px_4px_rgba(68,38,4,0.55)]",
        ].join(" "),
        paper: [
          "bg-gradient-to-b from-[#F5F1E8] via-[#E5DEC9] to-[#CFC7B2] text-[#121417] font-semibold",
          "border border-[#FFFFFF]/65",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.7),inset_0_-2px_0_rgba(0,0,0,0.22),0_4px_10px_rgba(0,0,0,0.4)]",
          "hover:brightness-105 active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.35)]",
        ].join(" "),
        ink: [
          "bg-gradient-to-b from-[#252A30] to-[#171A1E] text-[#F2EDE2]",
          "border border-white/14",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.09),inset_0_-2px_0_rgba(0,0,0,0.7),0_3px_8px_rgba(0,0,0,0.45)]",
          "hover:border-[#DF9E42]/45 hover:from-[#2C3239] active:shadow-[inset_0_2px_5px_rgba(0,0,0,0.8)]",
        ].join(" "),
        secondary: [
          "bg-gradient-to-b from-[#2D333B] to-[#1E2228] text-[#F2EDE2]",
          "border border-white/14",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.11),inset_0_-2px_0_rgba(0,0,0,0.7),0_3px_8px_rgba(0,0,0,0.42)]",
          "hover:border-white/25 hover:from-[#343B44] active:shadow-[inset_0_2px_5px_rgba(0,0,0,0.8)]",
        ].join(" "),
        outline: [
          "bg-gradient-to-b from-[#1A1E23] to-[#13161A] text-[#D7D2C6]",
          "border border-white/15",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_2px_6px_rgba(0,0,0,0.38)]",
          "hover:border-[#DF9E42]/50 hover:text-[#F2EDE2] active:shadow-[inset_0_2px_4px_rgba(0,0,0,0.75)]",
        ].join(" "),
        ghost: [
          "bg-transparent text-[#9BA4AF] border border-transparent",
          "hover:bg-white/[0.06] hover:text-[#F2EDE2] active:bg-black/30",
        ].join(" "),
        destructive: [
          "bg-gradient-to-b from-[#E47261] via-[#D95D4B] to-[#AD4031] text-[#FFF8F6] font-semibold",
          "border border-[#F19A8D]/45",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.32),inset_0_-2px_0_rgba(78,18,12,0.5),0_4px_12px_rgba(0,0,0,0.48)]",
          "hover:brightness-105 active:shadow-[inset_0_2px_4px_rgba(70,15,10,0.65)]",
        ].join(" "),
        emerald: [
          "bg-gradient-to-b from-[#45E09B] via-[#2ECC87] to-[#209E66] text-[#0B1711] font-semibold",
          "border border-[#7BF0BA]/45",
          "shadow-[inset_0_1px_0_rgba(255,255,255,0.4),inset_0_-2px_0_rgba(12,68,40,0.45),0_4px_12px_rgba(0,0,0,0.45)]",
          "hover:brightness-105 active:shadow-[inset_0_2px_4px_rgba(12,68,40,0.6)]",
        ].join(" "),
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 rounded-[3px] px-3 text-xs",
        lg: "h-11 rounded-[4px] px-6 text-sm",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = "Button";

export { Button, buttonVariants };
