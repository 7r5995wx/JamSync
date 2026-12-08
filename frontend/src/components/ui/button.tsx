import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[3px] text-sm font-medium tracking-[-0.01em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D8E36A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#171916] disabled:pointer-events-none disabled:opacity-45 active:translate-y-px cursor-pointer",
  {
    variants: {
      variant: {
        default:
          "bg-[#D8E36A] text-[#171916] hover:bg-[#E4EE7D] font-semibold",
        paper:
          "bg-[#F2EFE7] text-[#171916] hover:bg-[#E5E0D4] font-semibold",
        ink:
          "bg-[#171916] text-[#F2EFE7] hover:bg-[#262A24] border border-[#171916]",
        secondary:
          "bg-[#2A2E26] text-[#F2EFE7] hover:bg-[#34392F] border border-[#F2EFE7]/16",
        outline:
          "border border-[#F2EFE7]/22 bg-transparent text-[#F2EFE7] hover:bg-[#22251F] hover:border-[#F2EFE7]/38",
        ghost:
          "text-[#A6AA9A] hover:bg-[#F2EFE7]/[0.07] hover:text-[#F2EFE7]",
        destructive:
          "bg-[#C87552] text-[#171916] hover:bg-[#D58563] font-semibold",
        emerald:
          "bg-[#D8E36A] text-[#171916] hover:bg-[#E4EE7D] font-semibold",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-8 px-3 text-xs",
        lg: "h-11 px-5 text-sm",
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

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
