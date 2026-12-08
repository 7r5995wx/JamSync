"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[JamSync UI Error]", {
      message: error?.message || "Unexpected rendering error",
      digest: error?.digest,
    });
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#171916] text-[#F2EFE7]">
      <div className="max-w-md w-full rounded-[4px] border border-[#C87552]/40 bg-[#22251F] p-6 space-y-4">
        <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-[#C87552]">
          Playback Interface Error
        </p>
        <h2 className="font-display text-2xl text-[#F2EFE7]">Something went wrong</h2>
        <p className="text-sm text-[#A6AA9A] leading-relaxed">
          {error?.message || "An unexpected error occurred while rendering JamSync."}
        </p>
        <Button onClick={reset} className="w-full">
          Reload Lounge View
        </Button>
      </div>
    </div>
  );
}
