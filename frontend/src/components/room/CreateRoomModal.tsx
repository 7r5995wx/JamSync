"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, Lock, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { jamSyncApi } from "@/lib/api";
import type { RoomVisibility } from "@/types/jamsync";

interface CreateRoomModalProps {
  open: boolean;
  onClose: () => void;
}

export function CreateRoomModal({ open, onClose }: CreateRoomModalProps) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<RoomVisibility>("PUBLIC");
  const [maxParticipants, setMaxParticipants] = useState(25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const detail = await jamSyncApi.createRoom(name, visibility, maxParticipants);
      onClose();
      router.push(`/rooms/${detail.room.roomCode}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create room");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-room-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#171916]/85 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-[4px] border border-[#F2EFE7]/20 bg-[#22251F] text-[#F2EFE7]">
        <div className="flex items-start justify-between gap-4 border-b border-[#F2EFE7]/12 px-6 py-5">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D8E36A]">
              New Listening Session
            </p>
            <h2 id="create-room-title" className="mt-1 font-display text-2xl text-[#F2EFE7]">
              Open a Room
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-[3px] border border-[#F2EFE7]/12 p-1.5 text-[#A6AA9A] hover:border-[#F2EFE7]/30 hover:text-[#F2EFE7] cursor-pointer transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div>
            <label htmlFor="room-name-input" className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]">
              Room Title
            </label>
            <Input
              id="room-name-input"
              required
              minLength={2}
              maxLength={120}
              placeholder="e.g. Late Night Vinyl & B-Sides"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <span className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]">
              Access Policy
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setVisibility("PUBLIC")}
                className={`flex items-center justify-center gap-2 rounded-[3px] border px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  visibility === "PUBLIC"
                    ? "border-[#D8E36A] bg-[#D8E36A]/12 text-[#D8E36A]"
                    : "border-[#F2EFE7]/14 bg-[#171916] text-[#A6AA9A] hover:text-[#F2EFE7]"
                }`}
              >
                <Globe className="h-4 w-4" />
                Public
              </button>
              <button
                type="button"
                onClick={() => setVisibility("PRIVATE")}
                className={`flex items-center justify-center gap-2 rounded-[3px] border px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  visibility === "PRIVATE"
                    ? "border-[#D8E36A] bg-[#D8E36A]/12 text-[#D8E36A]"
                    : "border-[#F2EFE7]/14 bg-[#171916] text-[#A6AA9A] hover:text-[#F2EFE7]"
                }`}
              >
                <Lock className="h-4 w-4" />
                Private (Invite)
              </button>
            </div>
          </div>

          <div>
            <label htmlFor="room-capacity-range" className="mb-2 flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]">
              <span className="flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Room Capacity
              </span>
              <span className="text-[#F2EFE7]">{maxParticipants} listeners</span>
            </label>
            <input
              id="room-capacity-range"
              type="range"
              min={2}
              max={200}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
              className="lounge-slider w-full"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-[3px] border border-[#C87552]/50 bg-[#C87552]/12 px-3 py-2 text-xs text-[#EEA687]">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[#F2EFE7]/12 pt-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Opening..." : "Open Listening Room"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
