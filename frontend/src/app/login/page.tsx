"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { jamSyncApi } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await jamSyncApi.login(identifier, password);
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#171916] text-[#F2EFE7]">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]">
          <div className="border-b border-[#F2EFE7]/12 px-6 py-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D8E36A]">
              Member Check-In
            </p>
            <h1 className="mt-1 font-display text-3xl text-[#F2EFE7]">
              Return to the Lounge
            </h1>
            <p className="mt-1 text-sm text-[#A6AA9A]">
              Sign in to open rooms, manage co-hosts, and broadcast tab audio.
            </p>
          </div>

          <div className="p-6">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="login-identifier"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]"
                >
                  Email or Username
                </label>
                <Input
                  id="login-identifier"
                  required
                  placeholder="dj_alex or alex@example.com"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]"
                >
                  Password
                </label>
                <Input
                  id="login-password"
                  required
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-[3px] border border-[#C87552]/50 bg-[#C87552]/12 px-3 py-2 text-xs text-[#EEA687]"
                >
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Signing in..." : "Sign In"}
              </Button>
            </form>

            <p className="mt-5 border-t border-[#F2EFE7]/10 pt-4 text-center text-xs text-[#A6AA9A]">
              New to JamSync?{" "}
              <Link href="/register" className="text-[#D8E36A] hover:underline">
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
