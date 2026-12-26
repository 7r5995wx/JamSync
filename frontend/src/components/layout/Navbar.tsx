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
    <header className="sticky top-0 z-40 border-b border-white/[0.1] hw-brushed-strip shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
      <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
        {/* Hardware Receiver Nameplate */}
        <Link
          href="/"
          className="group flex items-center gap-3 rounded-[4px] py-1 pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF9E42]"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-[5px] border border-[#F5CC86]/40 bg-gradient-to-b from-[#2A2F36] to-[#16191D] text-[#DF9E42] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_4px_10px_rgba(0,0,0,0.65)] transition-transform group-hover:scale-[1.03]">
            <Radio className="h-4.5 w-4.5" />
          </span>
          <div className="flex flex-col leading-none">
            <div className="flex items-center gap-2">
              <span className="font-display text-xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
                JamSync
              </span>
              <LedIndicator tone="emerald" size="xs" />
            </div>
            <span className="mt-0.5 hidden font-mono text-[9px] uppercase tracking-[0.16em] text-[#8A94A0] sm:inline">
              JS-2.0 · Stereo WebRTC Console
            </span>
          </div>
        </Link>

        {/* Transport & Identity Bay */}
        <nav className="flex flex-wrap items-center gap-2 sm:gap-2.5" aria-label="Main navigation">
          <Link href="/">
            <Button variant={pathname === "/" ? "secondary" : "ghost"} size="sm">
              Directory
            </Button>
          </Link>

          {identity ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-[4px] border border-white/12 bg-[#0B0D10] px-3 py-1.5 shadow-[inset_0_2px_4px_rgba(0,0,0,0.85)] transition-colors hover:border-[#DF9E42]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DF9E42]"
              >
                <User className="h-3.5 w-3.5 text-[#DF9E42]" />
                <span className="max-w-[140px] truncate text-xs font-medium text-[#F2EDE2]">
                  {identity.username}
                </span>
                {identity.guest && <Badge variant="amber">Guest</Badge>}
              </Link>

              <Link href="/profile" className="hidden sm:inline-flex">
                <Button
                  variant={pathname === "/profile" ? "secondary" : "outline"}
                  size="sm"
                  title="Console profile and audio calibration"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#9BA4AF]" />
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
                <Button variant={pathname === "/profile" ? "secondary" : "ghost"} size="sm">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Audio Prefs</span>
                </Button>
              </Link>
              <Link href="/login">
                <Button variant={pathname === "/login" ? "secondary" : "outline"} size="sm">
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
