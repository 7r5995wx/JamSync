"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowRight, Globe, Headphones, Lock, Plus, RefreshCw, Users } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { CreateRoomModal } from "@/components/room/CreateRoomModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getStoredIdentity, jamSyncApi } from "@/lib/api";
import type { CurrentIdentity, RoomResponse } from "@/types/jamsync";

export default function HomePage() {
  const router = useRouter();
  const [identity, setIdentity] = useState<CurrentIdentity | null>(null);
  const [publicRooms, setPublicRooms] = useState<RoomResponse[]>([]);
  const [myRooms, setMyRooms] = useState<RoomResponse[]>([]);
  const [joinCode, setJoinCode] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadRooms = async (current: CurrentIdentity | null) => {
    setLoading(true);
    try {
      const pub = await jamSyncApi.listPublicRooms();
      setPublicRooms(pub);
      if (current && !current.guest) {
        const mine = await jamSyncApi.listMyRooms();
        setMyRooms(mine);
      } else {
        setMyRooms([]);
      }
    } catch {
      // Backend might be warming up on cold start
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const id = getStoredIdentity();
    setIdentity(id);
    void loadRooms(id);
  }, []);

  const handleQuickJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    router.push(`/join/${encodeURIComponent(cleaned)}`);
  };

  const handleCreateClick = () => {
    if (!identity || identity.guest) {
      router.push("/login");
      return;
    }
    setCreateOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#171916] text-[#F2EFE7]">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 sm:py-12 space-y-14">
        {/* Editorial Hero */}
        <section className="grid gap-8 border-b border-[#F2EFE7]/12 pb-12 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7 space-y-6">
            <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.14em] text-[#A6AA9A]">
              <span className="h-2 w-2 rounded-full bg-[#D8E36A]" />
              <span>Browser-Tab Audio · Stereo 48 kHz Opus</span>
            </div>

            <h1 className="font-display text-5xl leading-[0.98] tracking-tight text-[#F2EFE7] sm:text-6xl lg:text-7xl">
              Listen Together.{" "}
              <span className="italic text-[#D8E36A]">Vibe Together.</span>
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-[#A6AA9A]">
              Play music from any Chrome or Edge tab — YouTube, Spotify Web, SoundCloud, Bandcamp —
              and share the room in real time without uploading files or pasting stream links.
            </p>

            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 pt-1">
              <Button size="lg" onClick={handleCreateClick}>
                <Plus className="h-4 w-4" />
                Host a Listening Room
              </Button>

              <form onSubmit={handleQuickJoin} className="flex items-center gap-2">
                <Input
                  aria-label="Room code"
                  placeholder="Room code (e.g. JAM-7K4P2X)"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  className="w-full sm:w-56 font-mono text-xs uppercase"
                />
                <Button type="submit" variant="secondary" size="lg">
                  Join
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </div>

          {/* Warm Paper Signal Sheet */}
          <div className="lg:col-span-5">
            <div className="rounded-[4px] border border-[#171916] bg-[#F2EFE7] p-6 text-[#171916]">
              <div className="flex items-center justify-between border-b border-[#171916]/15 pb-4">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#C87552] font-semibold">
                    Session Cue Sheet
                  </p>
                  <p className="mt-0.5 font-display text-2xl leading-tight text-[#171916]">
                    How a room goes live
                  </p>
                </div>
                <span className="rounded-[2px] border border-[#171916]/25 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-[#171916]">
                  LiveKit SFU
                </span>
              </div>

              <ol className="divide-y divide-[#171916]/12 pt-2">
                {[
                  {
                    num: "01",
                    title: "Open a room",
                    detail: "Public for the directory, or private with an expiring invite link.",
                  },
                  {
                    num: "02",
                    title: "Route a browser tab",
                    detail: "Select any playing tab in Desktop Chrome or Edge with audio enabled.",
                  },
                  {
                    num: "03",
                    title: "Listen & react in sync",
                    detail: "Listeners join by code or link, unlock playback once, and share vibes.",
                  },
                ].map((row) => (
                  <li key={row.num} className="flex items-start gap-4 py-3.5">
                    <span className="font-mono text-xs font-semibold text-[#C87552] pt-0.5">
                      {row.num}
                    </span>
                    <div>
                      <p className="text-sm font-semibold text-[#171916]">{row.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-[#171916]/75">
                        {row.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* My Hosted Rooms */}
        {myRooms.length > 0 && (
          <section className="space-y-5">
            <div className="flex items-baseline justify-between border-b border-[#F2EFE7]/12 pb-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D8E36A]">
                  Host Desk
                </p>
                <h2 className="font-display text-3xl text-[#F2EFE7]">Your Active Rooms</h2>
              </div>
              <span className="font-mono text-xs text-[#A6AA9A]">
                {myRooms.length} {myRooms.length === 1 ? "room" : "rooms"}
              </span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {myRooms.map((room) => (
                <RoomCard key={room.id} room={room} isOwner />
              ))}
            </div>
          </section>
        )}

        {/* Public Listening Directory */}
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#F2EFE7]/12 pb-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#C87552]">
                Open Directory
              </p>
              <h2 className="font-display text-3xl text-[#F2EFE7]">Live Listening Rooms</h2>
            </div>
            <Button variant="outline" size="sm" onClick={() => loadRooms(identity)}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-44 rounded-[4px] border border-[#F2EFE7]/10 bg-[#22251F] animate-pulse"
                />
              ))}
            </div>
          ) : publicRooms.length === 0 ? (
            <div className="rounded-[4px] border border-[#F2EFE7]/12 bg-[#22251F] px-6 py-12 text-center space-y-4">
              <Headphones className="mx-auto h-8 w-8 text-[#A6AA9A]" />
              <div className="space-y-1">
                <p className="font-display text-2xl text-[#F2EFE7]">
                  The floor is quiet right now
                </p>
                <p className="text-sm text-[#A6AA9A]">
                  No public sessions are live. Open a listening room and share the code with friends.
                </p>
              </div>
              <Button onClick={handleCreateClick}>
                <Plus className="h-4 w-4" />
                Host a Listening Room
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {publicRooms.map((room) => (
                <RoomCard key={room.id} room={room} />
              ))}
            </div>
          )}
        </section>
      </main>

      <CreateRoomModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

function RoomCard({ room, isOwner = false }: { room: RoomResponse; isOwner?: boolean }) {
  return (
    <div className="flex flex-col justify-between rounded-[4px] border border-[#F2EFE7]/14 bg-[#22251F] p-5 transition-colors hover:border-[#D8E36A]/50">
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Badge variant={room.status === "ACTIVE" ? "emerald" : "amber"}>
              {room.status}
            </Badge>
            {room.broadcasting && <Badge variant="paper">On Air</Badge>}
          </div>
          <span className="font-mono text-xs text-[#A6AA9A]">{room.roomCode}</span>
        </div>

        <div>
          <h3 className="truncate font-display text-2xl leading-snug text-[#F2EFE7]">
            {room.name}
          </h3>
          <p className="mt-1 flex items-center gap-2 text-xs text-[#A6AA9A]">
            <span>Host: {room.hostUsername}</span>
            <span>·</span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] uppercase">
              {room.visibility === "PUBLIC" ? (
                <Globe className="h-3 w-3" />
              ) : (
                <Lock className="h-3 w-3" />
              )}
              {room.visibility}
            </span>
          </p>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between border-t border-[#F2EFE7]/10 pt-4">
        <span className="flex items-center gap-1.5 font-mono text-xs text-[#A6AA9A]">
          <Users className="h-3.5 w-3.5 text-[#D8E36A]" />
          {room.activeParticipantCount}/{room.maxParticipants}
        </span>

        <Link href={isOwner ? `/rooms/${room.roomCode}` : `/join/${room.roomCode}`}>
          <Button size="sm" variant={isOwner ? "default" : "paper"}>
            {isOwner ? "Open Console" : "Tune In"}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </div>
    </div>
  );
}
