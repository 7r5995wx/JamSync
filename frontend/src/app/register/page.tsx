"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { UserPlus } from "lucide-react";
import { jamSyncApi, ApiClientError } from "@/lib/api";
import {
  EMAIL_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
  mapRegistrationApiError,
  validateEmail,
  validatePassword,
  validateUsername,
  validateUsernameLive,
  type RegisterFieldErrors,
} from "@/lib/validation";
import { Navbar } from "@/components/layout/Navbar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LedIndicator } from "@/components/ui/led-indicator";

export default function RegisterPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  const handleUsernameChange = (next: string) => {
    setUsername(next);
    setError(null);
    const liveError = validateUsernameLive(next, Boolean(fieldErrors.username));
    setFieldErrors((prev) => ({
      ...prev,
      username: liveError ?? undefined,
    }));
  };

  const handleUsernameBlur = () => {
    if (!username && !fieldErrors.username) return;
    const err = validateUsername(username);
    setFieldErrors((prev) => ({ ...prev, username: err ?? undefined }));
  };

  const handleEmailChange = (next: string) => {
    setEmail(next);
    setError(null);
    if (fieldErrors.email) {
      const err = validateEmail(next);
      setFieldErrors((prev) => ({ ...prev, email: err ?? undefined }));
    }
  };

  const handleEmailBlur = () => {
    if (!email && !fieldErrors.email) return;
    const err = validateEmail(email);
    setFieldErrors((prev) => ({ ...prev, email: err ?? undefined }));
  };

  const handlePasswordChange = (next: string) => {
    setPassword(next);
    setError(null);
    if (fieldErrors.password) {
      const err = validatePassword(next);
      setFieldErrors((prev) => ({ ...prev, password: err ?? undefined }));
    }
  };

  const handlePasswordBlur = () => {
    if (!password && !fieldErrors.password) return;
    const err = validatePassword(password);
    setFieldErrors((prev) => ({ ...prev, password: err ?? undefined }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextFieldErrors: RegisterFieldErrors = {
      username: validateUsername(username) ?? undefined,
      email: validateEmail(email) ?? undefined,
      password: validatePassword(password) ?? undefined,
    };

    if (nextFieldErrors.username || nextFieldErrors.email || nextFieldErrors.password) {
      setFieldErrors(nextFieldErrors);
      setError("Please review the highlighted fields before continuing.");
      return;
    }

    setSubmitting(true);
    setFieldErrors({});
    setError(null);

    try {
      await jamSyncApi.register(username, email.trim(), password);
      router.push("/");
    } catch (err) {
      if (err instanceof ApiClientError) {
        const mapped = mapRegistrationApiError(err);
        setFieldErrors(mapped.fieldErrors);
        setError(mapped.formError);
      } else {
        setError("Could not create account.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const usernameNoSpaces = !/\s/.test(username);
  const usernameCharsetOk = username.length === 0 || /^[a-zA-Z0-9_.-]+$/.test(username);
  const usernameLengthOk =
    username.length >= USERNAME_MIN_LENGTH && username.length <= USERNAME_MAX_LENGTH;
  const passwordLengthOk =
    password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;

  return (
    <div className="min-h-screen flex flex-col bg-[#641B2B] text-[#F5EBDD]">
      <Navbar />

      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
        <Card surface="ivory" className="w-full overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#641B2B]/20 hw-burgundy-bar px-6 py-3">
            <div className="flex items-center gap-2">
              <LedIndicator tone="cream" size="xs" />
              <span className="hw-label-cream">Operator Registration · New Bay</span>
            </div>
            <span className="font-mono text-[10px] text-[#DCCBB5]">REG-01</span>
          </div>

          <CardHeader className="border-b-0 pb-2">
            <CardTitle className="text-3xl text-[#641B2B]">Create Account</CardTitle>
            <CardDescription className="text-[#7A293A]">
              Register a persistent handle to host stereo listening sessions and manage moderators.
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-2">
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="register-username" className="hw-label-ivory block mb-1.5">
                  Username
                </label>
                <Input
                  id="register-username"
                  type="text"
                  autoComplete="username"
                  placeholder="dj_midnight"
                  maxLength={USERNAME_MAX_LENGTH}
                  value={username}
                  aria-invalid={Boolean(fieldErrors.username)}
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  onBlur={handleUsernameBlur}
                />
                {fieldErrors.username ? (
                  <p className="mt-1.5 text-xs font-medium text-[#42101D] underline" role="alert">
                    {fieldErrors.username}
                  </p>
                ) : (
                  <div className="mt-2 grid grid-cols-3 gap-1.5 rounded-[4px] hw-burgundy-well px-2.5 py-2 font-mono text-[10px]">
                    <span className="flex items-center gap-1.5 text-[#F5EBDD]">
                      <LedIndicator tone={usernameLengthOk ? "cream" : "off"} size="xs" />
                      <span>3–50 chars</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[#F5EBDD]">
                      <LedIndicator
                        tone={username.length > 0 && usernameNoSpaces ? "cream" : "off"}
                        size="xs"
                      />
                      <span>No spaces</span>
                    </span>
                    <span className="flex items-center gap-1.5 text-[#F5EBDD]">
                      <LedIndicator
                        tone={username.length > 0 && usernameCharsetOk ? "cream" : "off"}
                        size="xs"
                      />
                      <span>A-Z 0-9 _.-</span>
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="register-email" className="hw-label-ivory block mb-1.5">
                  Email
                </label>
                <Input
                  id="register-email"
                  type="email"
                  autoComplete="email"
                  placeholder="midnight@jamsync.fm"
                  maxLength={EMAIL_MAX_LENGTH}
                  value={email}
                  aria-invalid={Boolean(fieldErrors.email)}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  onBlur={handleEmailBlur}
                />
                {fieldErrors.email && (
                  <p className="mt-1.5 text-xs font-medium text-[#42101D] underline" role="alert">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="register-password" className="hw-label-ivory block mb-1.5">
                  Password
                </label>
                <Input
                  id="register-password"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Minimum 8 characters"
                  maxLength={PASSWORD_MAX_LENGTH}
                  value={password}
                  aria-invalid={Boolean(fieldErrors.password)}
                  onChange={(e) => handlePasswordChange(e.target.value)}
                  onBlur={handlePasswordBlur}
                />
                {fieldErrors.password ? (
                  <p className="mt-1.5 text-xs font-medium text-[#42101D] underline" role="alert">
                    {fieldErrors.password}
                  </p>
                ) : (
                  <div className="mt-2 flex items-center gap-2 rounded-[4px] hw-burgundy-well px-2.5 py-2 font-mono text-[10px] text-[#F5EBDD]">
                    <LedIndicator tone={passwordLengthOk ? "cream" : "off"} size="xs" />
                    <span>Minimum {PASSWORD_MIN_LENGTH} characters required</span>
                  </div>
                )}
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
                <UserPlus className="h-4 w-4" />
                {submitting ? "Commissioning Account..." : "Create Account"}
              </Button>
            </form>

            <div className="mt-5 border-t border-[#641B2B]/15 pt-4 text-center text-xs text-[#7A293A]">
              Already registered?{" "}
              <Link href="/login" className="font-semibold text-[#641B2B] underline">
                Sign In
              </Link>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
