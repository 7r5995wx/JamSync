"use client";

import { useState } from "react";
import { Check, Copy, Link2, Play, PowerOff, Sliders } from "lucide-react";
import { formatClientError } from "@/lib/api";
import type { RoomInvitationResponse, RoomResponse } from "@/types/jamsync";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";
import { TactileSwitch } from "@/components/ui/tactile-switch";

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
  const [busy, setBusy] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(formatClientError(err, "Control action failed."));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateInvite = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const inv = await onCreateInvite();
      const shareUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}/join/${encodeURIComponent(inv.invitationToken)}`
          : inv.inviteUrl;
      setInviteUrl(shareUrl);
      await navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch (err) {
      setError(formatClientError(err, "Unable to generate invite link."));
    } finally {
      setBusy(false);
    }
  };

  const isEnded = room.status === "ENDED";

  return (
    <Card surface="faceplate" className="overflow-hidden">
      <CardHeader className="hw-brushed-strip py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <LedIndicator
              tone={room.status === "ACTIVE" ? "emerald" : isEnded ? "red" : "amber"}
              size="xs"
            />
            <span className="hw-engraved">Studio Master Control</span>
          </div>
          <Sliders className="h-3.5 w-3.5 text-[#88929E]" />
        </div>
        <CardTitle className="text-xl pt-1">Session Transport</CardTitle>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {room.status === "CREATED" && (
            <Button
              variant="emerald"
              size="sm"
              disabled={busy}
              onClick={() => runAction(onStartParty)}
              className="w-full sm:col-span-2"
            >
              <Play className="h-3.5 w-3.5" />
              Start Listening Party
            </Button>
          )}

          {!isEnded && (
            <div className="sm:col-span-2">
              <TactileSwitch
                checked={room.locked}
                disabled={busy}
                onCheckedChange={() => {
                  void runAction(onToggleLock);
                }}
                label="Room Entry Lock"
                onLabel="LOCKED"
                offLabel="OPEN"
                tone="red"
                description={
                  room.locked ? "New listener entry is blocked" : "Room accepts listeners via code or invite"
                }
              />
            </div>
          )}

          {!isEnded && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={handleGenerateInvite}
              className="w-full"
            >
              <Link2 className="h-3.5 w-3.5 text-[#DF9E42]" />
              Invite Link
            </Button>
          )}

          {!isEnded &&
            (confirmEnd ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setConfirmEnd(false);
                    void runAction(onEndParty);
                  }}
                  className="flex-1"
                >
                  Confirm End
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmEnd(false)}
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmEnd(true)}
                className="w-full text-[#F18D7E] border-[#D95D4B]/35 hover:bg-[#D95D4B]/12"
              >
                <PowerOff className="h-3.5 w-3.5" />
                End Party
              </Button>
            ))}
        </div>

        {inviteUrl && (
          <div className="flex items-center justify-between gap-2 rounded-[4px] hw-well px-3 py-2 text-xs">
            <span className="truncate font-mono text-[11px] text-[#5CE6A8]">{inviteUrl}</span>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(inviteUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-white/12 bg-[#1D2126] px-2 py-1 font-mono text-[10px] uppercase tracking-[0.06em] text-[#F2EDE2] hover:border-[#DF9E42]/50 cursor-pointer"
            >
              {copied ? <Check className="h-3 w-3 text-[#2ECC87]" /> : <Copy className="h-3 w-3" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-[4px] border border-[#D95D4B]/55 bg-[#1F100E] px-3 py-2 text-xs text-[#F5B0A6]"
          >
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
