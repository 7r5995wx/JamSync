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

  const active = participants.filter(
    (p) => p.connectionStatus !== "KICKED" && p.connectionStatus !== "LEFT"
  );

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
    <Card surface="ivory" className="flex flex-col overflow-hidden">
      <CardHeader className="hw-burgundy-bar py-4 text-[#FFF9EF] border-b border-[#641B2B]/20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-3.5 w-3.5 text-[#FFF9EF]" />
            <span className="hw-label-cream">Connected Channel Roster</span>
          </div>
          <span className="rounded-[3px] hw-burgundy-well px-2 py-0.5 font-mono text-[10px] tabular-nums text-[#FFF9EF]">
            {active.length} / {maxParticipants}
          </span>
        </div>
        <CardTitle className="text-xl text-[#FFF9EF] pt-1">In the Room</CardTitle>
      </CardHeader>

      <CardContent className="flex-1">
        {actionError && (
          <div
            role="alert"
            className="mb-3 rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3 py-2 text-xs text-[#FFF9EF]"
          >
            {actionError}
          </div>
        )}

        {active.length === 0 ? (
          <div className="rounded-[4px] hw-cream-well p-6 text-center text-xs text-[#7A293A]">
            No active listeners connected.
          </div>
        ) : (
          <ul className="space-y-2">
            {active.map((p) => {
              const isSelf = p.id === currentParticipantId;
              const canManage = isHost && !isSelf && p.role !== "HOST";
              const ledTone =
                p.connectionStatus === "CONNECTED"
                  ? "cream"
                  : p.connectionStatus === "RECONNECTING"
                    ? "muted"
                    : "off";

              return (
                <li
                  key={p.id}
                  className="relative flex items-center justify-between gap-2 rounded-[5px] hw-burgundy-panel px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <LedIndicator tone={ledTone} size="xs" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-[#FFF9EF]">
                          {p.displayName}
                        </span>
                        {isSelf && (
                          <span className="font-mono text-[10px] uppercase text-[#DCCBB5]">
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
                          <Badge variant="paper">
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
                        className="rounded-[3px] border border-[#F5EBDD]/28 bg-[#42101D] p-1.5 text-[#F5EBDD] hover:border-[#FFF9EF] hover:text-[#FFF9EF] cursor-pointer"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>

                      {openMenuId === p.id && (
                        <div
                          role="menu"
                          className="absolute right-0 top-9 z-30 w-48 rounded-[5px] hw-ivory-panel p-1.5 shadow-[0_14px_34px_rgba(30,5,11,0.72)] text-[#641B2B]"
                        >
                          {p.role === "LISTENER" && !p.guest && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() =>
                                runAction(p.id, () => onUpdateRole(p.id, "CO_HOST"))
                              }
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs font-medium text-[#641B2B] hover:bg-[#641B2B]/12 cursor-pointer"
                            >
                              <Shield className="h-3.5 w-3.5" />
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
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs font-medium text-[#641B2B] hover:bg-[#641B2B]/12 cursor-pointer"
                            >
                              <ShieldOff className="h-3.5 w-3.5" />
                              Demote to Listener
                            </button>
                          )}

                          {!p.guest && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => runAction(p.id, () => onTransferHost(p.id))}
                              className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs font-medium text-[#641B2B] hover:bg-[#641B2B]/12 cursor-pointer"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              Transfer Host
                            </button>
                          )}

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => runAction(p.id, () => onKick(p.id))}
                            className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-2 text-left text-xs font-semibold text-[#42101D] hover:bg-[#641B2B] hover:text-[#FFF9EF] cursor-pointer"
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
