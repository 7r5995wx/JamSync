import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-10 w-full rounded-[4px] border border-[#2B3139] bg-[#0A0C0E] px-3 py-2 text-sm text-[#F2EDE2]",
        "shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),0_1px_0_rgba(255,255,255,0.05)]",
        "placeholder:text-[#66707C] transition-[border-color,box-shadow] duration-150",
        "focus-visible:outline-none focus-visible:border-[#DF9E42]/75 focus-visible:ring-1 focus-visible:ring-[#DF9E42]/60",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

export { Input };
