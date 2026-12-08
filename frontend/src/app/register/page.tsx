"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Disc3 } from "lucide-react";
import { Navbar } from "@/components/layout/Navbar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <Card className="w-full max-w-md">
          <CardHeader className="text-center">
            <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-fuchsia-600">
              <Disc3 className="h-6 w-6 text-white" />
            </div>
            <CardTitle className="text-2xl">Create your JamSync account</CardTitle>
            <CardDescription>Host parties, invite friends, and share real-time device audio.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="register-username" className="mb-1.5 block text-xs font-medium text-slate-300">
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
                    fieldErrors.username ? "border-rose-500/70 focus-visible:ring-rose-500" : undefined
                  }
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  onBlur={() => {
                    if (username) {
                      setSingleFieldError("username", validateUsername(username));
                    }
                  }}
                />
                <p id="register-username-hint" className="mt-1 text-[11px] text-slate-400">
                  3–50 characters: letters, numbers, underscores (_), dots (.), or hyphens (-). No spaces.
                </p>
                {fieldErrors.username && (
                  <p id="register-username-error" role="alert" className="mt-1 text-xs text-rose-300">
                    {fieldErrors.username}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="register-email" className="mb-1.5 block text-xs font-medium text-slate-300">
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
                    fieldErrors.email ? "border-rose-500/70 focus-visible:ring-rose-500" : undefined
                  }
                  onChange={(e) => handleEmailChange(e.target.value)}
                  onBlur={() => {
                    if (email) {
                      setSingleFieldError("email", validateEmail(email));
                    }
                  }}
                />
                {fieldErrors.email && (
                  <p id="register-email-error" role="alert" className="mt-1 text-xs text-rose-300">
                    {fieldErrors.email}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="register-password" className="mb-1.5 block text-xs font-medium text-slate-300">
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
                    fieldErrors.password ? "border-rose-500/70 focus-visible:ring-rose-500" : undefined
                  }
                  onChange={(e) => handlePasswordChange(e.target.value)}
                  onBlur={() => {
                    if (password) {
                      setSingleFieldError("password", validatePassword(password));
                    }
                  }}
                />
                {fieldErrors.password && (
                  <p id="register-password-error" role="alert" className="mt-1 text-xs text-rose-300">
                    {fieldErrors.password}
                  </p>
                )}
              </div>
              {error && (
                <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={loading || hasClientBlockingErrors}>
                {loading ? "Creating account..." : "Create Account"}
              </Button>
            </form>
            <p className="mt-4 text-center text-xs text-slate-400">
              Already have an account?{" "}
              <Link href="/login" className="text-violet-400 hover:underline">
                Sign in
              </Link>
            </p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
