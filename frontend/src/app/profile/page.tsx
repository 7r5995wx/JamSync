"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Disc3, Save, ShieldCheck, SlidersHorizontal, User } from "lucide-react";
import {
  formatClientError,
  getStoredIdentity,
  jamSyncApi,
} from "@/lib/api";
import {
  formatGainReadout,
  getPreferredListenerVolume,
  setPreferredListenerVolume,
} from "@/lib/preferences";
import { validateUsername } from "@/lib/validation";
import type { CurrentIdentity, UserProfile } from "@/types/jamsync";
import { Navbar } from "@/components/layout/Navbar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { LedIndicator } from "@/components/ui/led-indicator";
import { RotaryKnob } from "@/components/ui/rotary-knob";

export default function ProfileSettingsPage() {
  const [identity, setIdentity] = useState<CurrentIdentity | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [username, setUsername] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null);

  const [defaultVolume, setDefaultVolume] = useState<number>(0.85);
  const [prefsSaved, setPrefsSaved] = useState(false);

  useEffect(() => {
    setDefaultVolume(getPreferredListenerVolume());
    const stored = getStoredIdentity();
    setIdentity(stored);

    if (!stored || stored.guest) {
      setLoading(false);
      return;
    }

    jamSyncApi
      .getProfile()
      .then((data) => {
        setProfile(data);
        setUsername(data.username);
        setAvatarUrl(data.avatarUrl ?? "");
      })
      .catch((err) => {
        setProfileError(formatClientError(err, "Unable to load profile details."));
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileSuccess(null);

    const usernameErr = validateUsername(username);
    if (usernameErr) {
      setProfileError(usernameErr);
      return;
    }
    const trimmedAvatar = avatarUrl.trim();
    if (trimmedAvatar && !/^https?:\/\/.+/.test(trimmedAvatar)) {
      setProfileError("Avatar URL must start with http:// or https://.");
      return;
    }

    setSavingProfile(true);
    try {
      const updated = await jamSyncApi.updateProfile({
        username,
        avatarUrl: trimmedAvatar,
      });
      setProfile(updated);
      setUsername(updated.username);
      setAvatarUrl(updated.avatarUrl ?? "");
      setIdentity(getStoredIdentity());
      setProfileSuccess("Console operator profile updated.");
    } catch (err) {
      setProfileError(formatClientError(err, "Unable to update profile."));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleVolumeChange = (next: number) => {
    const saved = setPreferredListenerVolume(next);
    setDefaultVolume(saved);
    setPrefsSaved(true);
    setTimeout(() => setPrefsSaved(false), 1800);
  };

  const gainReadout = formatGainReadout(defaultVolume);

  return (
    <div className="min-h-screen flex flex-col bg-[#101214] text-[#F2EDE2]">
      <Navbar />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <LedIndicator tone="amber" size="xs" />
              <span className="hw-engraved">Operator Station · Profile & Receiver Calibration</span>
            </div>
            <h1 className="mt-1 font-display text-3xl sm:text-4xl font-semibold tracking-[-0.02em] text-[#F2EDE2]">
              Console Preferences
            </h1>
          </div>
          <Link href="/">
            <Button variant="outline" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Directory
            </Button>
          </Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Operator Identity Panel */}
          <Card className="lg:col-span-7 overflow-hidden">
            <CardHeader className="hw-brushed-strip">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-[#DF9E42]" />
                  <CardTitle className="text-xl">Operator Profile</CardTitle>
                </div>
                {identity?.guest ? (
                  <Badge variant="amber">Guest Session</Badge>
                ) : profile ? (
                  <Badge variant="emerald">{profile.role}</Badge>
                ) : (
                  <Badge variant="slate">Unauthenticated</Badge>
                )}
              </div>
              <CardDescription>
                Manage your JamSync operator handle synced across rooms and host consoles.
              </CardDescription>
            </CardHeader>

            <CardContent>
              {loading ? (
                <div className="h-40 rounded-[4px] hw-well animate-pulse" />
              ) : !identity || identity.guest ? (
                <div className="space-y-4 rounded-[4px] hw-well p-5">
                  <p className="text-sm text-[#F2EDE2]">
                    {identity?.guest
                      ? `Signed in temporarily as guest listener “${identity.username}”.`
                      : "Sign in or create a full account to persist your operator profile."}
                  </p>
                  <p className="text-xs text-[#9BA4AF] leading-relaxed">
                    Account profiles store your persistent username and optional avatar URL on the
                    JamSync server. Guest listeners only hold a room-scoped identity.
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <Link href="/login">
                      <Button variant="outline" size="sm">
                        Sign In
                      </Button>
                    </Link>
                    <Link href="/register">
                      <Button variant="default" size="sm">
                        Create Account
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveProfile} className="space-y-4">
                  <div>
                    <label htmlFor="profile-username" className="hw-engraved block mb-1.5">
                      Operator Handle
                    </label>
                    <Input
                      id="profile-username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      maxLength={50}
                      placeholder="dj_midnight"
                    />
                  </div>

                  <div>
                    <label htmlFor="profile-email" className="hw-engraved block mb-1.5">
                      Registered Email
                    </label>
                    <Input id="profile-email" value={profile?.email ?? ""} disabled />
                  </div>

                  <div>
                    <label htmlFor="profile-avatar" className="hw-engraved block mb-1.5">
                      Avatar URL (Optional)
                    </label>
                    <Input
                      id="profile-avatar"
                      value={avatarUrl}
                      onChange={(e) => setAvatarUrl(e.target.value)}
                      maxLength={512}
                      placeholder="https://example.com/avatar.png"
                    />
                  </div>

                  {profileError && (
                    <div
                      role="alert"
                      className="rounded-[4px] border border-[#D95D4B]/55 bg-[#1F100E] px-3.5 py-2.5 text-xs text-[#F5B0A6]"
                    >
                      {profileError}
                    </div>
                  )}

                  {profileSuccess && (
                    <div className="flex items-center gap-2 rounded-[4px] border border-[#2ECC87]/45 bg-[#0D1C15] px-3.5 py-2.5 text-xs text-[#5CE6A8]">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>{profileSuccess}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-white/[0.08] pt-4">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-[#88929E]">
                      <ShieldCheck className="h-3.5 w-3.5 text-[#52B6C4]" />
                      Synced with JamSync operator account
                    </span>
                    <Button type="submit" disabled={savingProfile}>
                      <Save className="h-3.5 w-3.5" />
                      {savingProfile ? "Saving..." : "Save Profile"}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          {/* Local Receiver Output Calibration */}
          <Card className="lg:col-span-5 overflow-hidden">
            <CardHeader className="hw-brushed-strip">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-[#DF9E42]" />
                  <CardTitle className="text-xl">Receiver Calibration</CardTitle>
                </div>
                {prefsSaved && <Badge variant="emerald">Saved</Badge>}
              </div>
              <CardDescription>
                Default local playback gain applied when entering a listening deck.
              </CardDescription>
            </CardHeader>

            <CardContent className="space-y-5">
              <div className="flex flex-col items-center rounded-[5px] hw-gunmetal p-5">
                <RotaryKnob
                  value={defaultVolume}
                  onChange={handleVolumeChange}
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={0.85}
                  size="lg"
                  accent="amber"
                  label="Startup Output"
                  readout={`${gainReadout.percentLabel} · ${gainReadout.dbLabel}`}
                />
              </div>

              <div className="rounded-[4px] hw-well p-3.5 space-y-2 text-xs text-[#9BA4AF]">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.1em] text-[#88929E]">
                  <span className="inline-flex items-center gap-1.5">
                    <Disc3 className="h-3.5 w-3.5 text-[#52B6C4]" />
                    Transport Spec
                  </span>
                  <span className="text-[#5CE6A8]">Opus 128k Stereo</span>
                </div>
                <p className="leading-relaxed">
                  Audio jitter target is calibrated to 25 ms in WebRTC receivers while stereo channel
                  balance is preserved verbatim from host tab capture.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
