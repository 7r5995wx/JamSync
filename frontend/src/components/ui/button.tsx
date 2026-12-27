import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[5px]",
    "text-sm font-semibold tracking-[-0.01em] select-none cursor-pointer",
    "transition-[transform,box-shadow,filter,background-color,border-color] duration-150",
    "active:translate-y-[1px] disabled:pointer-events-none disabled:opacity-45 disabled:shadow-none",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EF] focus-visible:ring-offset-2 focus-visible:ring-offset-[#641B2B]",
  ].join(" "),
  {
    variants: {
      variant: {
        /* Primary Ivory Keycap with Burgundy Text */
        default: [
          "bg-gradient-to-b from-[#FFF9EF] via-[#F5EBDD] to-[#EDE1CF] text-[#641B2B]",
          "border border-[#641B2B]/45",
          "shadow-[inset_0_1px_0_#FFF9EF,inset_0_-2px_0_#DCCBB5,0_4px_12px_rgba(42,8,18,0.34)]",
          "hover:from-[#FFF9EF] hover:to-[#F5EBDD] active:shadow-[inset_0_2px_4px_rgba(66,16,29,0.28)]",
        ].join(" "),
        paper: [
          "bg-gradient-to-b from-[#FFF9EF] via-[#F5EBDD] to-[#EDE1CF] text-[#42101D]",
          "border border-[#641B2B]/45",
          "shadow-[inset_0_1px_0_#FFF9EF,inset_0_-2px_0_#DCCBB5,0_4px_12px_rgba(42,8,18,0.34)]",
          "hover:from-[#FFF9EF] hover:to-[#F5EBDD] active:shadow-[inset_0_2px_4px_rgba(66,16,29,0.28)]",
        ].join(" "),
        /* Secondary Matte Burgundy Keycap with Ivory Text */
        secondary: [
          "bg-gradient-to-b from-[#7A293A] via-[#641B2B] to-[#42101D] text-[#F5EBDD]",
          "border border-[#F5EBDD]/28",
          "shadow-[inset_0_1px_0_rgba(255,249,239,0.24),inset_0_-2px_0_rgba(42,8,18,0.75),0_4px_12px_rgba(42,8,18,0.36)]",
          "hover:from-[#853042] hover:to-[#521322] active:shadow-[inset_0_2px_5px_rgba(32,5,12,0.85)]",
        ].join(" "),
        ink: [
          "bg-gradient-to-b from-[#641B2B] to-[#42101D] text-[#F5EBDD]",
          "border border-[#F5EBDD]/28",
          "shadow-[inset_0_1px_0_rgba(255,249,239,0.18),inset_0_-2px_0_rgba(30,5,11,0.85),0_4px_12px_rgba(42,8,18,0.38)]",
          "hover:border-[#FFF9EF]/50 active:shadow-[inset_0_2px_5px_rgba(30,5,11,0.9)]",
        ].join(" "),
        outline: [
          "bg-[#42101D]/90 text-[#F5EBDD]",
          "border border-[#F5EBDD]/35",
          "shadow-[inset_0_1px_0_rgba(255,249,239,0.12),0_2px_8px_rgba(42,8,18,0.28)]",
          "hover:bg-[#641B2B] hover:border-[#FFF9EF]/65 active:shadow-[inset_0_2px_4px_rgba(30,5,11,0.8)]",
        ].join(" "),
        ghost: [
          "bg-transparent text-[#F5EBDD] border border-transparent",
          "hover:bg-[#7A293A]/55 hover:text-[#FFF9EF] active:bg-[#42101D]",
        ].join(" "),
        /* Destructive / Stop Control: Deep Recessed Crimson Matte Key */
        destructive: [
          "bg-gradient-to-b from-[#42101D] to-[#2E0913] text-[#FFF9EF]",
          "border-2 border-[#F5EBDD]/55",
          "shadow-[inset_0_1px_0_rgba(255,249,239,0.18),0_4px_14px_rgba(42,8,18,0.5)]",
          "hover:bg-[#641B2B] active:shadow-[inset_0_2px_6px_rgba(20,3,8,0.9)]",
        ].join(" "),
        /* High-contrast Primary Action on Ivory Console Panels */
        emerald: [
          "bg-gradient-to-b from-[#7A293A] via-[#641B2B] to-[#42101D] text-[#FFF9EF]",
          "border border-[#42101D]",
          "shadow-[inset_0_1px_0_rgba(255,249,239,0.25),inset_0_-2px_0_#2E0913,0_4px_12px_rgba(42,8,18,0.38)]",
          "hover:from-[#853042] hover:to-[#521322] active:shadow-[inset_0_2px_5px_rgba(30,5,11,0.88)]",
        ].join(" "),
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 rounded-[4px] px-3 text-xs",
        lg: "h-11 rounded-[5px] px-6 text-sm",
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
