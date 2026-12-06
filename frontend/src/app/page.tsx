"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ArrowRight, Disc3, Globe, Headphones, Lock, Plus, Radio, Sparkles, Users } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { CreateRoomModal } from "@/components/room/CreateRoomModal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
      // Backend might be starting up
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
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6 space-y-12">
        {/* Hero */}
        <section className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="lg:col-span-7 space-y-6"
          >
            <Badge variant="default" className="px-3 py-1">
              <Sparkles className="h-3.5 w-3.5" />
              Real-Time WebRTC & LiveKit SFU Audio Parties
            </Badge>

            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl">
              Listen Together.{" "}
              <span className="bg-gradient-to-r from-violet-400 via-fuchsia-400 to-emerald-400 bg-clip-text text-transparent">
                Vibe Together.
              </span>
            </h1>

            <p className="max-w-2xl text-base sm:text-lg text-slate-300 leading-relaxed">
              No file uploads. No playlists. Just open YouTube, Spotify Web, SoundCloud, or any browser tab,
              click share audio, and broadcast what you hear to friends in crystal-clear real time.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={handleCreateClick}>
                <Plus className="h-5 w-5" />
                Host a Listening Party
              </Button>
              <form onSubmit={handleQuickJoin} className="flex items-center gap-2">
                <Input
                  placeholder="Enter Room Code (e.g. JAM-7K4P2X)"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  className="w-60 uppercase"
                />
                <Button type="submit" variant="secondary" size="lg">
                  Join <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="lg:col-span-5"
          >
            <Card className="border-violet-500/25 bg-gradient-to-br from-[#131727] to-[#0b0e17] p-6 space-y-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-600/25 text-violet-300 border border-violet-500/30">
                    <Disc3 className="h-6 w-6 animate-[spin_6s_linear_infinite]" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">Zero-Friction Device Audio</p>
                    <p className="text-xs text-slate-400">YouTube · Spotify Web · SoundCloud · Browser Tabs</p>
                  </div>
                </div>
                <Badge variant="emerald">48kHz Stereo</Badge>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { label: "Step 1", title: "Create Room", desc: "Public or Private" },
                  { label: "Step 2", title: "Share Audio", desc: "Any app or tab" },
                  { label: "Step 3", title: "Sync Live", desc: "Invite via link" },
                ].map((step) => (
                  <div key={step.label} className="rounded-xl border border-white/10 bg-black/30 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-violet-400">
                      {step.label}
                    </p>
                    <p className="mt-1 text-xs font-semibold text-white">{step.title}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{step.desc}</p>
                  </div>
                ))}
              </div>
            </Card>
          </motion.div>
        </section>

        {/* My Hosted Rooms */}
        {myRooms.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold text-white">Your Active Parties</h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {myRooms.map((room) => (
                <RoomCard key={room.id} room={room} isOwner />
              ))}
            </div>
          </section>
        )}

        {/* Public Listening Parties */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-white flex items-center gap-2">
                <Radio className="h-5 w-5 text-emerald-400" />
                Live Public Listening Parties
              </h2>
              <p className="text-sm text-slate-400">Jump into an open room or start your own session.</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => loadRooms(identity)}>
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-44 rounded-2xl border border-white/10 bg-white/5 animate-pulse" />
              ))}
            </div>
          ) : publicRooms.length === 0 ? (
            <Card className="p-10 text-center space-y-3">
              <Headphones className="mx-auto h-10 w-10 text-slate-500" />
              <p className="text-base font-medium text-white">No public parties running right now</p>
              <p className="text-sm text-slate-400">
                Be the first DJ — create a listening party and invite friends with a link.
              </p>
              <div className="pt-2">
                <Button onClick={handleCreateClick}>
                  <Plus className="h-4 w-4" />
                  Create Listening Party
                </Button>
              </div>
            </Card>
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
    <Card className="flex flex-col justify-between transition hover:border-violet-500/40">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <Badge variant={room.status === "ACTIVE" ? "emerald" : "amber"}>
            {room.status}
          </Badge>
          <div className="flex items-center gap-1.5">
            {room.broadcasting && <Badge variant="default">Broadcasting</Badge>}
            <span className="text-xs font-mono text-slate-400">{room.roomCode}</span>
          </div>
        </div>
        <CardTitle className="pt-2 truncate">{room.name}</CardTitle>
        <CardDescription className="flex items-center gap-2">
          <span>Hosted by {room.hostUsername}</span>
          <span>·</span>
          <span className="inline-flex items-center gap-1">
            {room.visibility === "PUBLIC" ? <Globe className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
            {room.visibility}
          </span>
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center justify-between pt-2">
        <span className="flex items-center gap-1.5 text-xs text-slate-300">
          <Users className="h-3.5 w-3.5 text-violet-400" />
          {room.activeParticipantCount} / {room.maxParticipants} listening
        </span>
        <Link href={isOwner ? `/rooms/${room.roomCode}` : `/join/${room.roomCode}`}>
          <Button size="sm" variant={isOwner ? "default" : "secondary"}>
            {isOwner ? "Open Studio" : "Tune In"}
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </Link>
      </CardContent>
    </Card>
  );
}
