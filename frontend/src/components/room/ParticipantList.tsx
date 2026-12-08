"use client";

import { useEffect, useRef, useState } from "react";
import { Crown, MoreHorizontal, Shield, UserMinus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  }, []);

  return (
    <section
      ref={containerRef}
      className="rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]"
    >
      <div className="flex items-center justify-between border-b border-[#F2EFE7]/12 px-5 py-4">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[#D8E36A]" />
          <h3 className="font-display text-xl text-[#F2EFE7]">In the Room</h3>
        </div>
        <span className="font-mono text-xs text-[#A6AA9A]">
          {participants.length}/{maxParticipants}
        </span>
      </div>

      <div className="lounge-scroll max-h-[380px] divide-y divide-[#F2EFE7]/10 overflow-y-auto px-5 py-2">
        {participants.map((p) => {
          const isSelf = p.id === currentParticipantId;
          const menuOpen = openMenuId === p.id;
          return (
            <div key={p.id} className="py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border border-[#F2EFE7]/16 bg-[#171916] font-mono text-xs font-semibold text-[#F2EFE7]">
                    {p.displayName.slice(0, 2).toUpperCase()}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-sm font-medium text-[#F2EFE7]">
                        {p.displayName}
                        {isSelf && (
                          <span className="ml-1.5 font-mono text-[11px] text-[#A6AA9A]">(you)</span>
                        )}
                      </p>
                      <span
                        className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                          p.connectionStatus === "CONNECTED"
                            ? "bg-[#D8E36A]"
                            : p.connectionStatus === "RECONNECTING"
                              ? "bg-[#C87552] animate-pulse"
                              : "bg-[#A6AA9A]/50"
                        }`}
                        title={`Connection: ${p.connectionStatus}`}
                      />
                    </div>

                    <div className="mt-1 flex items-center gap-1.5">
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
                    </div>
                  </div>
                </div>

                {isHost && p.role !== "HOST" && (
                  <button
                    type="button"
                    aria-label={`Manage ${p.displayName}`}
                    aria-expanded={menuOpen}
                    onClick={() => setOpenMenuId(menuOpen ? null : p.id)}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] border transition-colors cursor-pointer ${
                      menuOpen
                        ? "border-[#D8E36A] bg-[#D8E36A]/15 text-[#D8E36A]"
                        : "border-[#F2EFE7]/14 bg-[#171916] text-[#A6AA9A] hover:border-[#F2EFE7]/35 hover:text-[#F2EFE7]"
                    }`}
                  >
                    <MoreHorizontal className="h-4 w-4" />
                  </button>
                )}
              </div>

              {isHost && p.role !== "HOST" && menuOpen && (
                <div
                  role="menu"
                  aria-label={`Moderation actions for ${p.displayName}`}
                  className="flex flex-wrap gap-1.5 rounded-[3px] border border-[#F2EFE7]/16 bg-[#171916] p-1.5 text-xs"
                >
                  {!p.guest && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          void onUpdateRole(p.id, p.role === "CO_HOST" ? "LISTENER" : "CO_HOST");
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#F2EFE7]/12 px-2.5 py-1.5 text-left text-[#F2EFE7] hover:border-[#D8E36A]/50 hover:bg-[#22251F] cursor-pointer"
                      >
                        <Shield className="h-3.5 w-3.5 text-[#D8E36A]" />
                        {p.role === "CO_HOST" ? "Demote to Listener" : "Promote to Co-Host"}
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenMenuId(null);
                          void onTransferHost(p.id);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#F2EFE7]/12 px-2.5 py-1.5 text-left text-[#F2EFE7] hover:border-[#C87552]/50 hover:bg-[#22251F] cursor-pointer"
                      >
                        <Crown className="h-3.5 w-3.5 text-[#C87552]" />
                        Transfer Host
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenuId(null);
                      void onKick(p.id);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#C87552]/40 px-2.5 py-1.5 text-left text-[#EEA687] hover:bg-[#C87552]/15 cursor-pointer"
                  >
                    <UserMinus className="h-3.5 w-3.5 text-[#C87552]" />
                    Remove from Room
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
