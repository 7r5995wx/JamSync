"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Headphones, Users } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatClientError, getStoredIdentity, jamSyncApi } from "@/lib/api";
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
        setError(formatClientError(err, "Could not load listening party"));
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
      setError(formatClientError(err, "Could not join room"));
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#171916] text-[#F2EFE7]">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        {/* Warm Paper Guest Entry Pass */}
        <div className="w-full max-w-md rounded-[4px] border border-[#171916] bg-[#F2EFE7] text-[#171916]">
          <div className="border-b border-[#171916]/15 px-6 py-6">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#C87552]">
                Guest Listening Pass
              </span>
              <Headphones className="h-4 w-4 text-[#171916]" />
            </div>
            <h1 className="mt-2 font-display text-3xl leading-tight text-[#171916]">
              {loadingPreview
                ? "Checking Room Signal..."
                : roomPreview
                  ? roomPreview.name
                  : "Enter Listening Room"}
            </h1>
            <p className="mt-1 text-xs text-[#171916]/75">
              {roomPreview
                ? `Hosted by ${roomPreview.hostUsername} · ${roomPreview.roomCode}`
                : "Choose the display name listeners will see in the room."}
            </p>
          </div>

          <div className="space-y-5 p-6">
            {roomPreview && (
              <div className="flex items-center justify-between rounded-[3px] border border-[#171916]/15 bg-[#171916]/[0.04] px-3.5 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#171916]">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      roomPreview.status === "ACTIVE" ? "bg-[#171916]" : "bg-[#C87552]"
                    }`}
                  />
                  {roomPreview.status}
                </span>
                <span className="flex items-center gap-1.5 font-mono text-xs text-[#171916]/80">
                  <Users className="h-3.5 w-3.5" />
                  {roomPreview.activeParticipantCount}/{roomPreview.maxParticipants} listening
                </span>
              </div>
            )}

            <form onSubmit={handleJoin} className="space-y-4">
              <div>
                <label
                  htmlFor="join-display-name"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#171916]/75"
                >
                  Display Name
                </label>
                <Input
                  id="join-display-name"
                  required
                  minLength={2}
                  maxLength={60}
                  placeholder="How should the room know you?"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="border-[#171916]/25 bg-white text-[#171916] placeholder:text-[#171916]/45 focus-visible:border-[#171916]"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-[3px] border border-[#C87552] bg-[#C87552]/15 px-3 py-2 text-xs text-[#7D3A1F] font-medium"
                >
                  {error}
                </p>
              )}

              <Button type="submit" variant="ink" className="w-full" disabled={joining}>
                {joining ? "Entering Room..." : "Enter Listening Room"}
              </Button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
