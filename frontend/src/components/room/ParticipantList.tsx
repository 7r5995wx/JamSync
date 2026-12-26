"use client";

import { useState } from "react";
import { ArrowUpRight, Crown, MoreVertical, Shield, ShieldOff, UserMinus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LedIndicator } from "@/components/ui/led-indicator";
import { formatClientError } from "@/lib/api";
import type { ParticipantResponse, ParticipantRole } from "@/types/jamsync";

interface ParticipantListProps {
  participants: ParticipantResponse[];
  maxParticipants: number;
  isHost: boolean;
  currentParticipantId?: string | null;
  onKick: (participantId: string) => Promise<void>;
  onTransferHost: (participantId: string) => Promise<void>;
  onUpdateRole: (participantId: string, role: ParticipantRole) => Promise<void>;
}

export function ParticipantList({
  participants,
  maxParticipants,
  isHost,
  currentParticipantId,
  onKick,
  onTransferHost,
  onUpdateRole,
}: ParticipantListProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const active = participants.filter((p) => p.connectionStatus !== "KICKED" && p.connectionStatus !== "LEFT");

  const runAction = async (participantId: string, fn: () => Promise<void>) => {
    setBusyId(participantId);
    setActionError(null);
    setOpenMenuId(null);
    try {
      await fn();
    } catch (err) {
      setActionError(formatClientError(err, "Unable to update participant."));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card surface="faceplate" className="flex flex-col overflow-hidden">
      <CardHeader className="hw-brushed-strip py-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-3.5 w-3.5 text-[#DF9E42]" />
            <span className="hw-engraved">Connected Channel Roster</span>
          </div>
          <span className="rounded-[3px] hw-well px-2 py-0.5 font-mono text-[10px] tabular-nums text-[#F0BC6B]">
            {active.length} / {maxParticipants}
          </span>
        </div>
        <CardTitle className="text-xl pt-1">In the Room</CardTitle>
      </CardHeader>

      <CardContent className="flex-1">
        {actionError && (
          <div
            role="alert"
            className="mb-3 rounded-[4px] border border-[#D95D4B]/55 bg-[#1F100E] px-3 py-2 text-xs text-[#F5B0A6]"
          >
            {actionError}
          </div>
        )}

        {active.length === 0 ? (
          <div className="rounded-[4px] hw-well p-6 text-center text-xs text-[#88929E]">
            No active listeners connected.
          </div>
        ) : (
          <ul className="space-y-2">
            {active.map((p) => {
              const isSelf = p.id === currentParticipantId;
              const canManage = isHost && !isSelf && p.role !== "HOST";
              const ledTone =
                p.connectionStatus === "CONNECTED"
                  ? "emerald"
                  : p.connectionStatus === "RECONNECTING"
                    ? "amber"
                    : "off";

              return (
                <li
                  key={p.id}
                  className="relative flex items-center justify-between gap-2 rounded-[4px] hw-gunmetal px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <LedIndicator tone={ledTone} size="xs" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[#F2EDE2]">
                          {p.displayName}
                        </span>
                        {isSelf && (
                          <span className="font-mono text-[10px] uppercase text-[#7BD3DF]">
                            (You)
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {p.role === "HOST" && (
                          <Badge variant="default">
                            <Crown className="h-2.5 w-2.5" />
                            Host
                          </Badge>
                        )}
                        {p.role === "CO_HOST" && (
                          <Badge variant="emerald">
                            <Shield className="h-2.5 w-2.5" />
                            Co-Host
                          </Badge>
                        )}
                        {p.role === "LISTENER" && (
                          <Badge variant="slate">{p.guest ? "Guest" : "Listener"}</Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  {canManage && (
                    <div className="relative">
                      <button
                        type="button"
                        disabled={busyId === p.id}
                        aria-label={`Manage ${p.displayName}`}
                        onClick={() => setOpenMenuId(openMenuId === p.id ? null : p.id)}
                        className="rounded-[3px] border border-white/10 bg-[#121518] p-1.5 text-[#9BA4AF] hover:border-[#DF9E42]/50 hover:text-[#F2EDE2] cursor-pointer"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>

                      {openMenuId === p.id && (
                        <div
                          role="menu"
                          className="absolute right-0 top-9 z-30 w-48 rounded-[5px] hw-faceplate p-1.5 shadow-[0_14px_34px_rgba(0,0,0,0.8)]"
                        >
                          {p.role === "LISTENER" && !p.guest && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() =>
                                runAction(p.id, () => onUpdateRole(p.id, "CO_HOST"))
                              }
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs text-[#F2EDE2] hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Shield className="h-3.5 w-3.5 text-[#2ECC87]" />
                              Promote to Co-Host
                            </button>
                          )}

                          {p.role === "CO_HOST" && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() =>
                                runAction(p.id, () => onUpdateRole(p.id, "LISTENER"))
                              }
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs text-[#F2EDE2] hover:bg-white/[0.08] cursor-pointer"
                            >
                              <ShieldOff className="h-3.5 w-3.5 text-[#DF9E42]" />
                              Demote to Listener
                            </button>
                          )}

                          {!p.guest && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => runAction(p.id, () => onTransferHost(p.id))}
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs text-[#F2EDE2] hover:bg-white/[0.08] cursor-pointer"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5 text-[#52B6C4]" />
                              Transfer Host
                            </button>
                          )}

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(p.id, () => onKick(p.id))}
                            className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs text-[#F18D7E] hover:bg-[#D95D4B]/18 cursor-pointer"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            Remove from Room
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
