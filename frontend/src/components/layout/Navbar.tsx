"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LogOut, User } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
    <header className="sticky top-0 z-40 border-b border-[#F2EFE7]/12 bg-[#171916]">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 sm:gap-4 px-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 sm:gap-3 group shrink-0">
          <div
            aria-hidden="true"
            className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-[3px] border border-[#F2EFE7]/20 bg-[#22251F] transition-colors group-hover:border-[#D8E36A]"
          >
            <span className="h-2 w-2 sm:h-2.5 sm:w-2.5 rounded-full border border-[#171916] bg-[#D8E36A]" />
          </div>
          <div className="flex items-baseline gap-2.5">
            <span className="font-display text-xl sm:text-2xl leading-none tracking-tight text-[#F2EFE7]">
              JamSync
            </span>
            <span className="hidden md:inline-block font-mono text-[10px] uppercase tracking-[0.14em] text-[#A6AA9A]">
              The Listening Lounge
            </span>
          </div>
        </Link>

        <nav className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <Link
            href="/"
            className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A] hover:text-[#F2EFE7] transition-colors shrink-0"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#D8E36A]" />
            Directory
          </Link>

          {identity ? (
            <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 rounded-[3px] border border-[#F2EFE7]/14 bg-[#22251F] px-2 sm:px-2.5 py-1 sm:py-1.5">
                <User className="h-3.5 w-3.5 text-[#D8E36A] shrink-0" />
                <span className="max-w-[76px] min-[420px]:max-w-[110px] sm:max-w-[160px] truncate font-mono text-xs text-[#F2EFE7]">
                  {identity.username}
                </span>
                {identity.guest && (
                  <Badge variant="slate" className="hidden min-[375px]:inline-flex shrink-0 px-1.5 py-0 text-[10px]">
                    Guest
                  </Badge>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleLogout}
                title="Sign out"
                aria-label="Sign out"
                className="shrink-0 px-2 sm:px-3"
              >
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Sign Out</span>
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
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
