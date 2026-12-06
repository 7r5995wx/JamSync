"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Disc3, LogOut, Radio, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { getStoredIdentity, jamSyncApi } from "@/lib/api";
import type { CurrentIdentity } from "@/types/jamsync";

export function Navbar() {
  const router = useRouter();
  const [identity, setIdentity] = useState<CurrentIdentity | null>(null);

  useEffect(() => {
    setIdentity(getStoredIdentity());
  }, []);

  const handleLogout = async () => {
    await jamSyncApi.logout();
    setIdentity(null);
    router.push("/");
    router.refresh();
  };

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#07080d]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-lg shadow-violet-600/30 group-hover:scale-105 transition-transform">
            <Disc3 className="h-5 w-5 text-white animate-[spin_8s_linear_infinite]" />
          </div>
          <div>
            <span className="text-lg font-bold tracking-tight text-white">JamSync</span>
            <span className="hidden sm:inline-block ml-2 text-xs text-slate-400">
              Listen Together. Vibe Together.
            </span>
          </div>
        </Link>

        <nav className="flex items-center gap-3">
          <Link
            href="/"
            className="hidden sm:inline-flex items-center gap-1.5 text-sm text-slate-300 hover:text-white px-3 py-1.5 rounded-lg hover:bg-white/5 transition"
          >
            <Radio className="h-4 w-4 text-emerald-400" />
            Live Parties
          </Link>

          {identity ? (
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1">
                <User className="h-3.5 w-3.5 text-violet-400" />
                <span className="text-xs font-medium text-white">{identity.username}</span>
                {identity.guest && <Badge variant="slate">Guest</Badge>}
              </div>
              <Button variant="ghost" size="sm" onClick={handleLogout}>
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign Out</span>
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link href="/login">
                <Button variant="ghost" size="sm">
                  Sign In
                </Button>
              </Link>
              <Link href="/register">
                <Button size="sm">Create Account</Button>
              </Link>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
