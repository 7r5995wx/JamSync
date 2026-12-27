import * as React from "react";
import { cn } from "@/lib/utils";

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        "flex h-10 w-full rounded-[4px] border border-[#7A293A] bg-[#42101D] px-3 py-2 text-sm text-[#F5EBDD]",
        "shadow-[inset_0_2px_6px_rgba(30,5,11,0.82),0_1px_0_rgba(255,249,239,0.22)]",
        "placeholder:text-[#DCCBB5]/65 transition-[border-color,box-shadow] duration-150",
        "focus-visible:outline-none focus-visible:border-[#FFF9EF] focus-visible:ring-2 focus-visible:ring-[#FFF9EF]/65",
        "disabled:cursor-not-allowed disabled:opacity-55",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";

export { Input };
