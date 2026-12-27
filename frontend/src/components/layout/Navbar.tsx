"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LogOut, Radio, SlidersHorizontal, User } from "lucide-react";
import { jamSyncApi, getStoredIdentity } from "@/lib/api";
import type { CurrentIdentity } from "@/types/jamsync";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LedIndicator } from "@/components/ui/led-indicator";

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [identity, setIdentity] = useState<CurrentIdentity | null>(null);

  useEffect(() => {
    setIdentity(getStoredIdentity());
  }, [pathname]);

  const handleLogout = async () => {
    await jamSyncApi.logout();
    setIdentity(null);
    router.push("/");
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[#F5EBDD]/20 hw-burgundy-bar shadow-[0_10px_28px_rgba(42,8,18,0.52)]">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
        {/* Dual-Tone Brand Crest */}
        <Link
          href="/"
          className="group flex items-center gap-3 rounded-[5px] py-1 pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EF]"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-[5px] border border-[#FFF9EF]/70 bg-gradient-to-b from-[#FFF9EF] to-[#EDE1CF] text-[#641B2B] shadow-[inset_0_1px_0_#FFF9EF,0_4px_10px_rgba(30,5,11,0.55)] transition-transform group-hover:scale-[1.03]">
            <Radio className="h-4.5 w-4.5" />
          </span>
          <div className="flex flex-col leading-none">
            <div className="flex items-center gap-2">
              <span className="font-display text-xl font-semibold tracking-[-0.02em] text-[#FFF9EF]">
                JamSync
              </span>
              <LedIndicator tone="cream" size="xs" />
            </div>
            <span className="mt-0.5 hidden font-mono text-[9px] uppercase tracking-[0.16em] text-[#DCCBB5] sm:inline">
              JS-2.0 · Stereo WebRTC Console
            </span>
          </div>
        </Link>

        {/* Transport & Identity Controls */}
        <nav className="flex flex-wrap items-center gap-2 sm:gap-2.5" aria-label="Main navigation">
          <Link href="/">
            <Button variant={pathname === "/" ? "paper" : "ghost"} size="sm">
              Directory
            </Button>
          </Link>

          {identity ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-[4px] border border-[#F5EBDD]/28 bg-[#2E0913] px-3 py-1.5 shadow-[inset_0_2px_4px_rgba(20,3,8,0.85)] transition-colors hover:border-[#FFF9EF]/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFF9EF]"
              >
                <User className="h-3.5 w-3.5 text-[#FFF9EF]" />
                <span className="max-w-[140px] truncate text-xs font-medium text-[#F5EBDD]">
                  {identity.username}
                </span>
                {identity.guest && <Badge variant="amber">Guest</Badge>}
              </Link>

              <Link href="/profile" className="hidden sm:inline-flex">
                <Button
                  variant={pathname === "/profile" ? "paper" : "outline"}
                  size="sm"
                  title="Console profile and audio calibration"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Console Prefs</span>
                </Button>
              </Link>

              <Button variant="outline" size="sm" onClick={handleLogout}>
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </Button>
            </>
          ) : (
            <>
              <Link href="/profile" className="hidden sm:inline-flex">
                <Button variant={pathname === "/profile" ? "paper" : "ghost"} size="sm">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Audio Prefs</span>
                </Button>
              </Link>
              <Link href="/login">
                <Button variant={pathname === "/login" ? "paper" : "outline"} size="sm">
                  Sign In
                </Button>
              </Link>
              <Link href="/register">
                <Button variant="default" size="sm">
                  Create Account
                </Button>
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
