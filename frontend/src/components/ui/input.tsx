import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        ref={ref}
        className={cn(
          "flex h-10 w-full rounded-[3px] border border-[#F2EFE7]/18 bg-[#171916] px-3.5 py-2 text-sm text-[#F2EFE7] placeholder:text-[#A6AA9A]/60 transition-colors focus-visible:outline-none focus-visible:border-[#D8E36A] disabled:cursor-not-allowed disabled:opacity-45",
          className
        )}
        {...props}
      />
    );
  }
);
Input.displayName = "Input";
