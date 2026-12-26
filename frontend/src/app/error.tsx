"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LedIndicator } from "@/components/ui/led-indicator";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("JamSync frontend boundary error:", error);
  }, [error]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#101214] p-6 text-[#F2EDE2]">
      <Card surface="faceplate" className="w-full max-w-md overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/[0.08] hw-brushed-strip px-5 py-3">
          <div className="flex items-center gap-2">
            <LedIndicator tone="red" size="xs" />
            <span className="hw-engraved">System Protection Relay</span>
          </div>
          <span className="font-mono text-[10px] text-[#88929E]">ERR-UI</span>
        </div>

        <div className="space-y-4 p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[5px] hw-well text-[#D95D4B]">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">Signal interrupted</h2>
          <p className="text-sm text-[#9BA4AF] leading-relaxed">
            An unexpected interface fault occurred. Reset the console view to reinitialize the audio
            stage safely.
          </p>
          <Button onClick={reset} variant="default" className="mt-1">
            <RotateCcw className="h-4 w-4" />
            Reload Lounge View
          </Button>
        </div>
      </Card>
    </div>
  );
}
