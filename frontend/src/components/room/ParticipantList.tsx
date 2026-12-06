"use client";

import { Crown, Shield, UserMinus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-violet-400" />
            Participants
          </CardTitle>
          <Badge variant="slate">
            {participants.length} / {maxParticipants}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
        {participants.map((p) => {
          const isSelf = p.id === currentParticipantId;
          return (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5"
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-600/40 to-fuchsia-600/40 text-xs font-bold text-white border border-white/10">
                  {p.displayName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate text-sm font-medium text-white">
                      {p.displayName} {isSelf && <span className="text-xs text-slate-400">(you)</span>}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    {p.role === "HOST" && (
                      <Badge variant="default" className="text-[10px] py-0 px-1.5">
                        <Crown className="h-2.5 w-2.5" /> Host
                      </Badge>
                    )}
                    {p.role === "CO_HOST" && (
                      <Badge variant="emerald" className="text-[10px] py-0 px-1.5">
                        <Shield className="h-2.5 w-2.5" /> Co-Host
                      </Badge>
                    )}
                    {p.role === "LISTENER" && (
                      <Badge variant="slate" className="text-[10px] py-0 px-1.5">
                        {p.guest ? "Guest" : "Listener"}
                      </Badge>
                    )}
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        p.connectionStatus === "CONNECTED"
                          ? "bg-emerald-400"
                          : p.connectionStatus === "RECONNECTING"
                            ? "bg-amber-400 animate-pulse"
                            : "bg-slate-500"
                      }`}
                      title={`Connection: ${p.connectionStatus}`}
                    />
                  </div>
                </div>
              </div>

              {isHost && p.role !== "HOST" && (
                <div className="flex items-center gap-1 shrink-0">
                  {!p.guest && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        title={p.role === "CO_HOST" ? "Demote to Listener" : "Promote to Co-Host"}
                        onClick={() => onUpdateRole(p.id, p.role === "CO_HOST" ? "LISTENER" : "CO_HOST")}
                        className="h-7 px-2 text-xs"
                      >
                        <Shield className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Transfer Host Privileges"
                        onClick={() => onTransferHost(p.id)}
                        className="h-7 px-2 text-xs text-amber-300 hover:text-amber-200"
                      >
                        <Crown className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Remove participant"
                    onClick={() => onKick(p.id)}
                    className="h-7 px-2 text-xs text-rose-400 hover:text-rose-300"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
