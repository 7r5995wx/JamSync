import * as React from "react";
import { cn } from "@/lib/utils";

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: "ivory" | "burgundy" | "well" | "faceplate" | "gunmetal";
}

export function Card({ className, surface = "ivory", ...props }: CardProps) {
  const surfaceClass =
    surface === "well"
      ? "hw-burgundy-well"
      : surface === "burgundy" || surface === "gunmetal"
        ? "hw-burgundy-panel"
        : "hw-ivory-panel";

  return (
    <div
      className={cn("rounded-[7px]", surfaceClass, className)}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-col space-y-1.5 border-b border-[#641B2B]/15 p-5",
        className
      )}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        "font-display text-2xl font-semibold tracking-[-0.02em] text-current",
        className
      )}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn("text-sm opacity-80", className)} {...props} />;
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}
