"use client";

import { useState } from "react";
import { Check, Copy, Link2, Lock, Play, Square, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { RoomInvitationResponse, RoomResponse } from "@/types/jamsync";

interface HostControlsPanelProps {
  room: RoomResponse;
  onStartParty: () => Promise<void>;
  onEndParty: () => Promise<void>;
  onToggleLock: () => Promise<void>;
  onCreateInvite: () => Promise<RoomInvitationResponse>;
}

export function HostControlsPanel({
  room,
  onStartParty,
  onEndParty,
  onToggleLock,
  onCreateInvite,
}: HostControlsPanelProps) {
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const handleGenerateInvite = async () => {
    setBusy(true);
    try {
      const inv = await onCreateInvite();
      setInviteUrl(inv.inviteUrl);
      await navigator.clipboard?.writeText(inv.inviteUrl).catch(() => undefined);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Host Controls</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {room.status === "CREATED" && (
            <Button variant="emerald" onClick={onStartParty} className="col-span-2">
              <Play className="h-4 w-4" />
              Start Listening Party
            </Button>
          )}
          {room.status === "ACTIVE" && (
            <Button variant="destructive" onClick={onEndParty} className="col-span-2">
              <Square className="h-4 w-4" />
              End Party
            </Button>
          )}

          <Button
            variant="secondary"
            onClick={onToggleLock}
            disabled={room.status === "ENDED"}
          >
            {room.locked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
            {room.locked ? "Unlock Room" : "Lock Room"}
          </Button>

          <Button
            variant="secondary"
            onClick={handleGenerateInvite}
            disabled={busy || room.status === "ENDED"}
          >
            <Link2 className="h-4 w-4" />
            Invite Link
          </Button>
        </div>

        {inviteUrl && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs">
            <span className="truncate text-violet-200">{inviteUrl}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(inviteUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="shrink-0 text-violet-300 hover:text-white cursor-pointer"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
