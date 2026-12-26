"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Disc3,
  Globe,
  Headphones,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  Volume2,
} from "lucide-react";
import { jamSyncApi, getStoredIdentity, formatClientError } from "@/lib/api";
import type { RoomResponse } from "@/types/jamsync";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { LedIndicator } from "@/components/ui/led-indicator";
import { CreateRoomModal } from "@/components/room/CreateRoomModal";

type DirectoryFilter = "ALL" | "ON_AIR" | "STANDBY";

export default function HomePage() {
  const router = useRouter();
  const [publicRooms, setPublicRooms] = useState<RoomResponse[]>([]);
  const [myRooms, setMyRooms] = useState<RoomResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [joinCode, setJoinCode] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [directoryFilter, setDirectoryFilter] = useState<DirectoryFilter>("ALL");
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<ReturnType<typeof getStoredIdentity>>(null);

  useEffect(() => {
    setIdentity(getStoredIdentity());
  }, []);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const pub = await jamSyncApi.listPublicRooms();
      setPublicRooms(pub);
      if (identity && !identity.guest) {
        const mine = await jamSyncApi.listMyRooms();
        setMyRooms(mine);
      } else {
        setMyRooms([]);
      }
    } catch (err) {
      setError(formatClientError(err, "Unable to load listening rooms."));
    } finally {
      setLoading(false);
    }
  }, [identity?.userId, identity?.guest]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const handleJoinCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim();
    if (!cleaned) return;
    if (cleaned.includes("/join/")) {
      const tokenPart = cleaned.split("/join/")[1]?.split(/[?#]/)[0];
      if (tokenPart) {
        router.push(`/join/${encodeURIComponent(tokenPart)}`);
        return;
      }
    }
    router.push(`/join/${encodeURIComponent(cleaned.toUpperCase())}`);
  };

  const handleHostClick = () => {
    if (!identity || identity.guest) {
      router.push("/login");
      return;
    }
    setModalOpen(true);
  };

  const filteredPublicRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return publicRooms.filter((room) => {
      if (directoryFilter === "ON_AIR" && !room.broadcasting) return false;
      if (directoryFilter === "STANDBY" && room.broadcasting) return false;
      if (!q) return true;
      return (
        room.name.toLowerCase().includes(q) ||
        room.hostUsername.toLowerCase().includes(q) ||
        room.roomCode.toLowerCase().includes(q)
      );
    });
  }, [publicRooms, searchQuery, directoryFilter]);

  const liveStreamCount = useMemo(
    () => publicRooms.filter((room) => room.broadcasting).length,
    [publicRooms]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#101214] text-[#F2EDE2]">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 space-y-10">
        {/* Hardware Studio Hero Console */}
        <section className="rounded-[8px] hw-faceplate overflow-hidden">
          {/* Rack Strip Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] hw-brushed-strip px-5 py-3 sm:px-7">
            <div className="flex items-center gap-2.5">
              <LedIndicator tone="emerald" size="xs" pulse={liveStreamCount > 0} />
              <span className="hw-engraved">
                JamSync Model JS-2.0 · Synchronized Browser-Tab Audio Console
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[#9BA4AF]">
              <span className="whitespace-nowrap">Opus 128 kbps</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">Stereo 48 kHz</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap text-[#F0BC6B]">
                {loading ? "Syncing..." : `${publicRooms.length} Public`}
              </span>
            </div>
          </div>

          <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-12 lg:items-center">
            {/* Left Copy & Primary Hardware Actuators */}
            <div className="lg:col-span-7 space-y-6">
              <div className="space-y-3">
                <p className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-[#DF9E42]">
                  <Radio className="h-3.5 w-3.5" />
                  LiveKit SFU WebRTC Audio Deck
                </p>
                <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold leading-[1.03] tracking-[-0.025em] text-[#F2EDE2]">
                  Listen Together. Vibe Together.
                </h1>
                <p className="max-w-xl text-sm sm:text-base text-[#A5AEB9] leading-relaxed">
                  Route stereo audio from any browser tab through a precision broadcast console.
                  Host public rooms or private sessions where listeners tune in synchronously with
                  low-latency Opus playback.
                </p>
              </div>

              {/* Dual Workflow Distinction */}
              <div className="flex flex-wrap items-center gap-3">
                <Button size="lg" onClick={handleHostClick}>
                  <Plus className="h-4 w-4" />
                  Host a Listening Room
                </Button>
                <a href="#room-directory">
                  <Button size="lg" variant="secondary">
                    <Headphones className="h-4 w-4 text-[#DF9E42]" />
                    Browse Live Rooms
                  </Button>
                </a>
              </div>

              {/* Hardware Role Summary Plates */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-[5px] hw-gunmetal p-3.5">
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#F0BC6B]">
                    <LedIndicator tone="amber" size="xs" />
                    <span>For Hosts & Co-Hosts</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#9BA4AF] leading-relaxed">
                    Capture YouTube, Spotify Web, or any browser tab cleanly at 128 kbps stereo
                    with participant controls and lockable entry.
                  </p>
                </div>

                <div className="rounded-[5px] hw-gunmetal p-3.5">
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[#7BD3DF]">
                    <LedIndicator tone="cyan" size="xs" />
                    <span>For Listeners & Guests</span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#9BA4AF] leading-relaxed">
                    Tune in with a 6-character code or invite link—no account required—with rotary
                    gain control and live stereo metering.
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column: Static Hardware Signal Path Unit + Direct Room Tuner */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-[6px] hw-gunmetal p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                  <span className="hw-engraved">Signal Chain Reference</span>
                  <Badge variant="slate">Standby Preview</Badge>
                </div>

                {/* Signal Routing Bus */}
                <div className="rounded-[4px] hw-well p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Volume2 className="h-4 w-4 text-[#DF9E42]" />
                      <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#F2EDE2]">
                        1. Tab Capture
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#9BA4AF]">48 kHz Stereo</span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Disc3 className="h-4 w-4 text-[#5CE6A8]" />
                      <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#F2EDE2]">
                        2. Opus Encode
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#5CE6A8]">128 kbps · RED Off</span>
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#7BD3DF]" />
                      <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#F2EDE2]">
                        3. Listener Deck
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#7BD3DF]">25 ms Target</span>
                  </div>
                </div>

                {/* Direct Room Code / Invite Link Tuner */}
                <form onSubmit={handleJoinCodeSubmit} className="space-y-2">
                  <label htmlFor="quick-tuner-input" className="hw-engraved block">
                    Direct Tuner · Room Code or Invite Link
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="quick-tuner-input"
                      placeholder="ABC123 or invite link"
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      className="font-mono uppercase placeholder:normal-case placeholder:font-sans"
                    />
                    <Button type="submit" variant="paper" className="shrink-0">
                      Tune In
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-[#D95D4B]/55 bg-[#1F100E] px-4 py-3 text-xs text-[#F5B0A6]"
          >
            <span>{error}</span>
            <Button size="sm" variant="outline" onClick={loadDirectory}>
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Directory
            </Button>
          </div>
        )}

        {/* Authenticated Operator's Hosted / Joined Rooms */}
        {identity && !identity.guest && myRooms.length > 0 && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <LedIndicator tone="amber" size="xs" />
                  <span className="hw-engraved">Operator Channels</span>
                </div>
                <h2 className="mt-0.5 font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
                  My Hosted Rooms
                </h2>
              </div>
              <Badge variant="amber">{myRooms.length} channels</Badge>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {myRooms.map((room) => (
                <RoomCard key={room.id} room={room} isOwner />
              ))}
            </div>
          </section>
        )}

        {/* Public Audio Library / Directory */}
        <section id="room-directory" className="space-y-5">
          <div className="rounded-[6px] hw-gunmetal p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <LedIndicator tone={liveStreamCount > 0 ? "emerald" : "off"} size="xs" />
                  <span className="hw-engraved">Public Airwaves · Live Directory</span>
                </div>
                <h2 className="mt-0.5 font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
                  Live Listening Rooms
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78828E]" />
                  <Input
                    aria-label="Filter listening rooms"
                    placeholder="Filter rooms, hosts, codes..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-9 pl-8 text-xs"
                  />
                </div>

                <div className="flex items-center rounded-[4px] border border-white/10 bg-[#0D1013] p-0.5">
                  {(
                    [
                      { key: "ALL", label: "All" },
                      { key: "ON_AIR", label: "On Air" },
                      { key: "STANDBY", label: "Standby" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setDirectoryFilter(tab.key)}
                      className={`rounded-[3px] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.09em] transition-colors cursor-pointer ${
                        directoryFilter === tab.key
                          ? "bg-[#DF9E42] text-[#111315] font-semibold"
                          : "text-[#9BA4AF] hover:text-[#F2EDE2]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <Button variant="outline" size="sm" onClick={loadDirectory}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </Button>
              </div>
            </div>
          </div>

          {loading ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-48 rounded-[6px] hw-gunmetal animate-pulse border border-white/[0.06]"
                />
              ))}
            </div>
          ) : filteredPublicRooms.length === 0 ? (
            <Card surface="gunmetal" className="p-10 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-[5px] hw-well text-[#DF9E42]">
                <Radio className="h-5 w-5" />
              </div>
              <div className="space-y-1.5">
                <h3 className="font-display text-2xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
                  {publicRooms.length === 0
                    ? "No public rooms on the air right now"
                    : "No channels match your filter"}
                </h3>
                <p className="text-xs text-[#9BA4AF]">
                  {publicRooms.length === 0
                    ? "Open a studio bay to start sharing browser-tab stereo audio."
                    : "Clear your search or channel mode filter to inspect all public rooms."}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {publicRooms.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearchQuery("");
                      setDirectoryFilter("ALL");
                    }}
                  >
                    Clear Filters
                  </Button>
                )}
                <Button size="sm" onClick={handleHostClick}>
                  <Plus className="h-3.5 w-3.5" />
                  Host a Listening Room
                </Button>
              </div>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredPublicRooms.map((room) => (
                <RoomCard key={room.id} room={room} />
              ))}
            </div>
          )}
        </section>
      </main>

      <CreateRoomModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onCreated={(detail) => {
          setModalOpen(false);
          router.push(`/rooms/${detail.room.roomCode}`);
        }}
      />
    </div>
  );
}

function RoomCard({ room, isOwner }: { room: RoomResponse; isOwner?: boolean }) {
  const occupancyPct = Math.min(
    100,
    Math.round((room.activeParticipantCount / Math.max(1, room.maxParticipants)) * 100)
  );

  return (
    <Card
      surface="faceplate"
      className="flex flex-col justify-between overflow-hidden transition-transform duration-150 hover:-translate-y-0.5"
    >
      {/* Top Rack Strip */}
      <div className="flex items-center justify-between border-b border-white/[0.08] hw-brushed-strip px-4 py-2.5">
        <div className="flex items-center gap-2">
          <LedIndicator
            tone={room.broadcasting ? "emerald" : room.status === "ACTIVE" ? "amber" : "off"}
            size="xs"
            pulse={room.broadcasting}
          />
          <span className="font-mono text-[10px] uppercase tracking-[0.11em] text-[#9BA4AF]">
            CH #{room.roomCode}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {room.broadcasting ? (
            <Badge variant="emerald">On Air</Badge>
          ) : (
            <Badge variant={room.status === "ACTIVE" ? "amber" : "slate"}>{room.status}</Badge>
          )}
          {isOwner && <Badge variant="paper">Host</Badge>}
        </div>
      </div>

      {/* Main Faceplate Body */}
      <div className="flex flex-1 flex-col justify-between gap-4 p-4 sm:p-5">
        <div>
          <h3 className="font-display text-xl font-semibold leading-snug tracking-[-0.015em] text-[#F2EDE2] line-clamp-2">
            {room.name}
          </h3>
          <div className="mt-1.5 flex items-center gap-2 text-xs text-[#9BA4AF]">
            <Globe className="h-3.5 w-3.5 text-[#7D8793]" />
            <span className="truncate">
              Host: <strong className="font-medium text-[#F2EDE2]">{room.hostUsername}</strong>
            </span>
          </div>
          {room.broadcasting && room.broadcastSourceLabel && (
            <div className="mt-2.5 rounded-[3px] hw-well px-2.5 py-1.5 font-mono text-[11px] text-[#5CE6A8] truncate">
              SOURCE: {room.broadcastSourceLabel}
            </div>
          )}
        </div>

        {/* Capacity Meter Bar + Action */}
        <div className="space-y-3 border-t border-white/[0.07] pt-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.09em] text-[#88929E]">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3 w-3" />
                Occupancy
              </span>
              <span className="tabular-nums text-[#F2EDE2]">
                {room.activeParticipantCount} / {room.maxParticipants}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#090B0D] border border-white/[0.07]">
              <div
                style={{ width: `${occupancyPct}%` }}
                className="h-full rounded-full bg-gradient-to-r from-[#DF9E42] to-[#2ECC87] transition-all duration-300"
              />
            </div>
          </div>

          <Link href={isOwner ? `/rooms/${room.roomCode}` : `/join/${room.roomCode}`} className="block">
            <Button variant={isOwner ? "default" : "secondary"} size="sm" className="w-full">
              {isOwner ? "Open Studio Console" : "Tune In"}
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>
    </Card>
  );
}
