"use client";

import { useState } from "react";
import { Check, Copy, Link2, Lock, Play, Square, Unlock } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  const [confirmEnd, setConfirmEnd] = useState(false);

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
    <section className="rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]">
      <div className="flex items-center justify-between border-b border-[#F2EFE7]/12 px-5 py-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D8E36A]">
            Room Console
          </p>
          <h3 className="font-display text-xl text-[#F2EFE7]">Host Controls</h3>
        </div>
      </div>

      <div className="space-y-3 p-5">
        <div className="grid grid-cols-2 gap-2">
          {room.status === "CREATED" && (
            <Button variant="default" onClick={onStartParty} className="col-span-2">
              <Play className="h-4 w-4" />
              Start Listening Party
            </Button>
          )}

          {room.status === "ACTIVE" && !confirmEnd && (
            <Button
              variant="destructive"
              onClick={() => setConfirmEnd(true)}
              className="col-span-2"
            >
              <Square className="h-4 w-4" />
              End Party
            </Button>
          )}

          {room.status === "ACTIVE" && confirmEnd && (
            <div className="col-span-2 rounded-[3px] border border-[#C87552]/55 bg-[#171916] p-3 space-y-2.5">
              <p className="text-xs text-[#F2EFE7]">
                End this listening party for all participants?
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  className="flex-1"
                  onClick={async () => {
                    setConfirmEnd(false);
                    await onEndParty();
                  }}
                >
                  Confirm End
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmEnd(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <Button
            variant="secondary"
            onClick={onToggleLock}
            disabled={room.status === "ENDED"}
          >
            {room.locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {room.locked ? "Unlock" : "Lock Room"}
          </Button>

          <Button
            variant="secondary"
            onClick={handleGenerateInvite}
            disabled={busy || room.status === "ENDED"}
          >
            <Link2 className="h-3.5 w-3.5" />
            Invite Link
          </Button>
        </div>

        {inviteUrl && (
          <div className="flex items-center justify-between gap-2 rounded-[3px] border border-[#D8E36A]/35 bg-[#171916] px-3 py-2 text-xs">
            <span className="truncate font-mono text-[11px] text-[#F2EFE7]">{inviteUrl}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(inviteUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              aria-label="Copy invite link"
              className="shrink-0 text-[#A6AA9A] hover:text-[#D8E36A] cursor-pointer"
            >
              {copied ? (
                <Check className="h-4 w-4 text-[#D8E36A]" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
