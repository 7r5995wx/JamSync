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
    <div className="min-h-screen flex items-center justify-center p-6 bg-[#07080d] text-slate-100">
      <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-950/90 p-6 space-y-4 text-center">
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="text-sm text-slate-400">
          {error?.message || "An unexpected error occurred while rendering JamSync."}
        </p>
        <Button onClick={reset} className="w-full">
          Try Again
        </Button>
      </div>
    </div>
  );
}
