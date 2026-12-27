"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeft, Globe, Headphones, Lock, Users } from "lucide-react";
import { jamSyncApi, formatClientError, getStoredIdentity } from "@/lib/api";
import type { RoomResponse } from "@/types/jamsync";
import { Navbar } from "@/components/layout/Navbar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LedIndicator } from "@/components/ui/led-indicator";

export default function JoinByCodePage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = decodeURIComponent(params.code || "");
  const isInvitationToken = code.length > 12;

  const [room, setRoom] = useState<RoomResponse | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<ReturnType<typeof getStoredIdentity>>(null);

  useEffect(() => {
    setIdentity(getStoredIdentity());
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const loadPreview = async () => {
      try {
        const preview = isInvitationToken
          ? await jamSyncApi.resolveInvitation(code)
          : (await jamSyncApi.getRoom(code.toUpperCase())).room;
        if (!cancelled) setRoom(preview);
      } catch (err) {
        if (!cancelled) setError(formatClientError(err, "Unable to locate this listening room."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void loadPreview();
    return () => {
      cancelled = true;
    };
  }, [code, isInvitationToken]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identity && !displayName.trim()) {
      setError("Enter a listener name to enter the room.");
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const joined = await jamSyncApi.joinRoom({
        ...(isInvitationToken
          ? { invitationToken: code }
          : { roomCode: room?.roomCode || code.toUpperCase() }),
        ...(!identity && displayName.trim() ? { displayName: displayName.trim() } : {}),
      });
      router.push(`/rooms/${joined.room.room.roomCode}`);
    } catch (err) {
      setError(formatClientError(err, "Could not join listening room."));
      setJoining(false);
    }
  };

  const canEnter = Boolean(room && room.status !== "ENDED" && !room.locked);

  return (
    <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
      <Navbar />

      <main className="mx-auto flex w-full max-w-lg flex-1 items-center px-4 py-12">
        <Card surface="ivory" className="w-full overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#641B2B]/20 hw-burgundy-bar px-6 py-3">
            <div className="flex items-center gap-2">
              <LedIndicator
                tone={room?.broadcasting ? "cream" : room ? "muted" : "off"}
                size="xs"
                pulse={Boolean(room?.broadcasting)}
              />
              <span className="hw-label-cream">
                {isInvitationToken ? "Private Invite Patch" : "Room Channel Pre-Check"}
              </span>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.1em] text-[#F5EBDD] hover:text-[#FFF9EF] hover:underline"
            >
              <ArrowLeft className="h-3 w-3" />
              Directory
            </Link>
          </div>

          <CardHeader className="pb-4">
            {loading ? (
              <div className="space-y-3">
                <div className="h-4 w-28 rounded-[3px] hw-cream-well animate-pulse" />
                <div className="h-8 w-3/4 rounded-[3px] hw-cream-well animate-pulse" />
              </div>
            ) : room ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    variant={
                      room.status === "ACTIVE"
                        ? "emerald"
                        : room.status === "ENDED"
                          ? "rose"
                          : "amber"
                    }
                  >
                    {room.status}
                  </Badge>
                  <Badge variant="slate">
                    {room.visibility === "PUBLIC" ? (
                      <Globe className="h-3 w-3" />
                    ) : (
                      <Lock className="h-3 w-3" />
                    )}
                    {room.visibility}
                  </Badge>
                  {room.locked && (
                    <Badge variant="rose">
                      <Lock className="h-3 w-3" />
                      Locked
                    </Badge>
                  )}
                  <Badge variant="slate">
                    <Users className="h-3 w-3" />
                    {room.activeParticipantCount}/{room.maxParticipants}
                  </Badge>
                </div>

                <CardTitle className="text-3xl leading-tight text-[#641B2B]">{room.name}</CardTitle>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-[#7A293A]">
                  <span>Host: {room.hostUsername}</span>
                  <span>·</span>
                  <span className="font-semibold text-[#641B2B]">CH #{room.roomCode}</span>
                </div>
              </div>
            ) : (
              <CardTitle className="text-2xl text-[#641B2B]">Channel Unavailable</CardTitle>
            )}
          </CardHeader>

          <CardContent className="space-y-5">
            {!loading && room && (
              <form onSubmit={handleJoin} className="space-y-4">
                {identity ? (
                  <div className="rounded-[4px] hw-cream-well px-4 py-3 text-xs text-[#7A293A]">
                    <span className="hw-label-ivory block mb-1">Active Operator</span>
                    Entering room as{" "}
                    <strong className="text-[#42101D] font-semibold">{identity.username}</strong>
                    {identity.guest ? " (Guest Pass)" : ""}.
                  </div>
                ) : (
                  <div>
                    <label htmlFor="guest-display-name" className="hw-label-ivory block mb-2">
                      Guest Listener Name
                    </label>
                    <Input
                      id="guest-display-name"
                      type="text"
                      maxLength={40}
                      placeholder="How should the room know you?"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      autoFocus
                    />
                  </div>
                )}

                {room.status === "ENDED" && (
                  <div
                    role="alert"
                    className="rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3.5 py-2.5 text-xs text-[#FFF9EF]"
                  >
                    This listening party has already ended.
                  </div>
                )}

                {room.locked && room.status !== "ENDED" && (
                  <div
                    role="alert"
                    className="rounded-[4px] border-2 border-dashed border-[#641B2B] bg-[#EDE1CF] px-3.5 py-2.5 text-xs font-medium text-[#42101D]"
                  >
                    The host has locked new listener entry for this room.
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3.5 py-2.5 text-xs text-[#FFF9EF]"
                  >
                    {error}
                  </div>
                )}

                <Button
                  type="submit"
                  variant="secondary"
                  size="lg"
                  disabled={!canEnter || joining}
                  className="w-full"
                >
                  <Headphones className="h-4 w-4" />
                  {joining ? "Patching In..." : "Enter Listening Room"}
                </Button>
              </form>
            )}

            {!loading && !room && (
              <div className="space-y-4">
                {error && (
                  <div
                    role="alert"
                    className="rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3.5 py-2.5 text-xs text-[#FFF9EF]"
                  >
                    {error}
                  </div>
                )}
                <Link href="/" className="block">
                  <Button variant="secondary" className="w-full">
                    Return to Room Directory
                  </Button>
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
