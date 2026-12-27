"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, Radio } from "lucide-react";
import { jamSyncApi, formatClientError } from "@/lib/api";
import { Navbar } from "@/components/layout/Navbar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";

export default function LoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError("Enter both your username/email and password.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await jamSyncApi.login(identifier.trim(), password);
      router.push("/");
    } catch (err) {
      setError(formatClientError(err, "Sign in failed. Check your credentials."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
      <Navbar />

      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
        <Card surface="ivory" className="w-full overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#641B2B]/20 hw-burgundy-bar px-6 py-3">
            <div className="flex items-center gap-2">
              <LedIndicator tone="cream" size="xs" />
              <span className="hw-label-cream">Operator Access · Sign In</span>
            </div>
            <Radio className="h-3.5 w-3.5 text-[#DCCBB5]" />
          </div>

          <CardHeader className="border-b-0 pb-2">
            <CardTitle className="text-3xl text-[#641B2B]">Enter the console</CardTitle>
            <CardDescription className="text-[#7A293A]">
              Sign in with your JamSync handle or email to host rooms and manage sessions.
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-2">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-identifier" className="hw-label-ivory block mb-1.5">
                  Username or Email
                </label>
                <Input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  placeholder="dj_midnight"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="login-password" className="hw-label-ivory block mb-1.5">
                  Password
                </label>
                <Input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-[4px] border-2 border-[#641B2B] bg-[#42101D] px-3.5 py-2.5 text-xs text-[#FFF9EF]"
                >
                  {error}
                </div>
              )}

              <Button type="submit" variant="secondary" disabled={submitting} className="w-full" size="lg">
                <KeyRound className="h-4 w-4" />
                {submitting ? "Authenticating..." : "Sign In"}
              </Button>
            </form>

            <div className="mt-5 border-t border-[#641B2B]/15 pt-4 text-center text-xs text-[#7A293A]">
              Need an operator account?{" "}
              <Link href="/register" className="font-semibold text-[#641B2B] underline">
                Create Account
              </Link>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
