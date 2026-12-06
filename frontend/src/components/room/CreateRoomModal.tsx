"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, Lock, Sparkles, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <Card className="w-full max-w-md border-white/15">
        <CardHeader className="relative">
          <button
            type="button"
            onClick={onClose}
            className="absolute right-5 top-5 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-violet-400" />
            Host a Listening Party
          </CardTitle>
          <CardDescription>
            Create a listening party and broadcast live audio from any browser tab (or screen audio where supported).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Party Name</label>
              <Input
                required
                minLength={2}
                maxLength={120}
                placeholder="e.g. Late Night Lo-Fi & Vinyls"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">Visibility</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setVisibility("PUBLIC")}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition cursor-pointer ${
                    visibility === "PUBLIC"
                      ? "border-violet-500 bg-violet-500/20 text-white"
                      : "border-white/10 bg-black/30 text-slate-400 hover:text-white"
                  }`}
                >
                  <Globe className="h-4 w-4" />
                  Public
                </button>
                <button
                  type="button"
                  onClick={() => setVisibility("PRIVATE")}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium transition cursor-pointer ${
                    visibility === "PRIVATE"
                      ? "border-violet-500 bg-violet-500/20 text-white"
                      : "border-white/10 bg-black/30 text-slate-400 hover:text-white"
                  }`}
                >
                  <Lock className="h-4 w-4" />
                  Private (Invite)
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5" />
                  Participant Limit
                </span>
                <span className="text-violet-300">{maxParticipants} listeners</span>
              </label>
              <input
                type="range"
                min={2}
                max={200}
                value={maxParticipants}
                onChange={(e) => setMaxParticipants(Number(e.target.value))}
                className="w-full accent-violet-500"
              />
            </div>

            {error && (
              <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                {loading ? "Creating..." : "Create Party"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
