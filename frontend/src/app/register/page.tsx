"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiClientError, formatClientError, jamSyncApi } from "@/lib/api";
import {
  type RegisterFieldErrors,
  mapRegistrationApiError,
  validateEmail,
  validatePassword,
  validateRegisterForm,
  validateUsername,
  validateUsernameLive,
} from "@/lib/validation";

export default function RegisterPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  const setSingleFieldError = (field: keyof RegisterFieldErrors, nextError: string | null) => {
    setFieldErrors((prev) => {
      if (nextError) {
        return prev[field] === nextError ? prev : { ...prev, [field]: nextError };
      }
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleUsernameChange = (nextValue: string) => {
    setUsername(nextValue);
    setError(null);
    setSingleFieldError("username", validateUsernameLive(nextValue, Boolean(fieldErrors.username)));
  };

  const handleEmailChange = (nextValue: string) => {
    setEmail(nextValue);
    setError(null);
    if (fieldErrors.email) {
      setSingleFieldError("email", validateEmail(nextValue));
    }
  };

  const handlePasswordChange = (nextValue: string) => {
    setPassword(nextValue);
    setError(null);
    if (fieldErrors.password) {
      setSingleFieldError("password", validatePassword(nextValue));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const clientErrors = validateRegisterForm({ username, email, password });
    if (clientErrors.username || clientErrors.email || clientErrors.password) {
      setFieldErrors(clientErrors);
      const firstInvalidId = clientErrors.username
        ? "register-username"
        : clientErrors.email
          ? "register-email"
          : "register-password";
      document.getElementById(firstInvalidId)?.focus();
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      await jamSyncApi.register(username, email, password);
      router.push("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        const mapped = mapRegistrationApiError(err);
        setFieldErrors(mapped.fieldErrors);
        if (mapped.formError) {
          setError(
            err.correlationId ? `${mapped.formError} (Ref: ${err.correlationId})` : mapped.formError
          );
        }
      } else {
        setError(formatClientError(err, "Registration failed"));
      }
    } finally {
      setLoading(false);
    }
  };

  const hasClientBlockingErrors = Boolean(
    fieldErrors.username || fieldErrors.email || fieldErrors.password
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#171916] text-[#F2EFE7]">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-[4px] border border-[#F2EFE7]/16 bg-[#22251F]">
          <div className="border-b border-[#F2EFE7]/12 px-6 py-6">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D8E36A]">
              Host Registration
            </p>
            <h1 className="mt-1 font-display text-3xl text-[#F2EFE7]">
              Create a JamSync Account
            </h1>
            <p className="mt-1 text-sm text-[#A6AA9A]">
              Host listening rooms, issue invitations, and share browser-tab audio.
            </p>
          </div>

          <div className="p-6">
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="register-username"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]"
                >
                  Username
                </label>
                <Input
                  id="register-username"
                  name="username"
                  required
                  minLength={3}
                  maxLength={50}
                  autoComplete="username"
                  placeholder="dj_midnight"
                  value={username}
                  aria-invalid={Boolean(fieldErrors.username)}
                  aria-describedby={
                    fieldErrors.username
                      ? "register-username-hint register-username-error"
                      : "register-username-hint"
                  }
                  className={
                    fieldErrors.username ? "border-[#C87552] focus-visible:border-[#C87552]" : undefined
                  }
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  onBlur={() => {
                    if (username) {
                      setSingleFieldError("username", validateUsername(username));
                    }
                  }}
                />
                <p id="register-username-hint" className="mt-1 text-[11px] text-[#A6AA9A]">
                  3–50 characters: letters, numbers, underscores (_), dots (.), or hyphens (-). No spaces.
                </p>
                {fieldErrors.username && (
                  <p id="register-username-error" role="alert" className="mt-1 text-xs text-[#EEA687]">
                    {fieldErrors.username}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="register-email"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]"
                >
                  Email
                </label>
                <Input
                  id="register-email"
                  name="email"
                  required
                  type="email"
                  maxLength={255}
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? "register-email-error" : undefined}
                  className={
                    fieldErrors.email ? "border-[#C87552] focus-visible:border-[#C87552]" : undefined
                  }
                  onChange={(e) => handleEmailChange(e.target.value)}
                  onBlur={() => {
                    if (email) {
                      setSingleFieldError("email", validateEmail(email));
                    }
                  }}
                />
                {fieldErrors.email && (
                  <p id="register-email-error" role="alert" className="mt-1 text-xs text-[#EEA687]">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="register-password"
                  className="mb-1.5 block font-mono text-[11px] uppercase tracking-[0.08em] text-[#A6AA9A]"
                >
                  Password
                </label>
                <Input
                  id="register-password"
                  name="password"
                  required
                  minLength={8}
                  maxLength={100}
                  type="password"
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={password}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "register-password-error" : undefined}
                  className={
                    fieldErrors.password ? "border-[#C87552] focus-visible:border-[#C87552]" : undefined
                  }
                  onChange={(e) => handlePasswordChange(e.target.value)}
                  onBlur={() => {
                    if (password) {
                      setSingleFieldError("password", validatePassword(password));
                    }
                  }}
                />
                {fieldErrors.password && (
                  <p id="register-password-error" role="alert" className="mt-1 text-xs text-[#EEA687]">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              {error && (
                <p role="alert" className="rounded-[3px] border border-[#C87552]/50 bg-[#C87552]/12 px-3 py-2 text-xs text-[#EEA687]">
                  {error}
                </p>
              )}

              <Button type="submit" className="w-full" disabled={loading || hasClientBlockingErrors}>
                {loading ? "Creating account..." : "Create Account"}
              </Button>
            </form>

            <p className="mt-5 border-t border-[#F2EFE7]/10 pt-4 text-center text-xs text-[#A6AA9A]">
              Already have an account?{" "}
              <Link href="/login" className="text-[#D8E36A] hover:underline">
                Sign in
              </Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
