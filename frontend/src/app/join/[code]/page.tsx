"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Headphones, Users } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getStoredIdentity, jamSyncApi } from "@/lib/api";
import type { RoomResponse } from "@/types/jamsync";

export default function JoinRoomPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const codeOrToken = decodeURIComponent(params.code || "");
  const isRoomCode = /^JAM-[A-Z0-9]{4,12}$/i.test(codeOrToken);

  const [roomPreview, setRoomPreview] = useState<RoomResponse | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const identity = getStoredIdentity();
    if (identity?.username) {
      setDisplayName(identity.username);
    }

    const loadPreview = async () => {
      setLoadingPreview(true);
      try {
        if (isRoomCode) {
          const detail = await jamSyncApi.getRoom(codeOrToken.toUpperCase());
          setRoomPreview(detail.room);
        } else {
          const room = await jamSyncApi.resolveInvitation(codeOrToken);
          setRoomPreview(room);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load listening party");
      } finally {
        setLoadingPreview(false);
      }
    };
    void loadPreview();
  }, [codeOrToken, isRoomCode]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setJoining(true);
    try {
      const joined = await jamSyncApi.joinRoom({
        ...(isRoomCode ? { roomCode: codeOrToken.toUpperCase() } : { invitationToken: codeOrToken }),
        displayName: displayName.trim() || undefined,
      });
      router.push(`/rooms/${joined.room.room.roomCode}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join room");
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
              <Headphones className="h-6 w-6" />
            </div>
            <CardTitle className="text-2xl">
              {loadingPreview ? "Checking Listening Party..." : roomPreview ? roomPreview.name : "Join Listening Party"}
            </CardTitle>
            <CardDescription>
              {roomPreview
                ? `Hosted by ${roomPreview.hostUsername} · ${roomPreview.roomCode}`
                : "Enter your display name to tune in live."}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {roomPreview && (
              <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 text-xs">
                <Badge variant={roomPreview.status === "ACTIVE" ? "emerald" : "amber"}>
                  {roomPreview.status}
                </Badge>
                <span className="flex items-center gap-1.5 text-slate-300">
                  <Users className="h-3.5 w-3.5 text-violet-400" />
                  {roomPreview.activeParticipantCount} / {roomPreview.maxParticipants} listeners
                </span>
              </div>
            )}

            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Display Name</label>
                <Input
                  required
                  minLength={2}
                  maxLength={60}
                  placeholder="How should everyone see you?"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>

              {error && (
                <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {error}
                </p>
              )}

              <Button type="submit" variant="emerald" className="w-full" disabled={joining}>
                {joining ? "Tuning In..." : "Join Listening Party"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
