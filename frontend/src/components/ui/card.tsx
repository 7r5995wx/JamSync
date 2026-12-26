import * as React from "react";
import { cn } from "@/lib/utils";

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: "faceplate" | "gunmetal" | "well";
}

export function Card({ className, surface = "faceplate", ...props }: CardProps) {
  const surfaceClass =
    surface === "well"
      ? "hw-well"
      : surface === "gunmetal"
        ? "hw-gunmetal"
        : "hw-faceplate";

  return (
    <div
      className={cn("rounded-[6px] text-[#F2EDE2]", surfaceClass, className)}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col space-y-1.5 border-b border-white/[0.08] p-5", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn("font-display text-2xl font-semibold tracking-[-0.02em] text-[#F2EDE2]", className)}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm text-[#9BA4AF]", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}
