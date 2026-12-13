"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MailCheckIcon } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function friendlyError(message: string | undefined): string {
  if (!message) return "Something went wrong. Please try again.";
  const m = message.toLowerCase();
  if (m.includes("already registered") || m.includes("already exists"))
    return "That email already has an account. Try logging in instead.";
  if (m.includes("password should be at least"))
    return "Your password is too short — please use at least 8 characters.";
  if (m.includes("rate limit"))
    return "Too many attempts. Please wait a minute and try again.";
  if (m.includes("unable to validate email") || m.includes("invalid email"))
    return "That email address doesn't look valid. Please check it.";
  return message;
}

export function SignupForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [confirmationSent, setConfirmationSent] = useState<string | null>(null);

  async function handleEmailSignup(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError("Please use a password with at least 8 characters.");
      return;
    }

    setLoadingEmail(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // Used by the confirmation email link.
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/onboarding`,
        },
      });

      if (error) {
        setError(friendlyError(error.message));
        return;
      }

      // No session means the project requires email confirmation.
      if (!data.session) {
        setConfirmationSent(email);
        return;
      }

      // Confirmation is disabled in the project: straight to onboarding.
      router.push("/onboarding");
      router.refresh();
    } finally {
      setLoadingEmail(false);
    }
  }

  async function handleGoogleSignup() {
    setGoogleError(null);
    setLoadingGoogle(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=/onboarding`,
        },
      });
      if (error) {
        setGoogleError(friendlyError(error.message));
        setLoadingGoogle(false);
      }
    } catch {
      setGoogleError("Could not start Google sign-up. Please try again.");
      setLoadingGoogle(false);
    }
  }

  if (confirmationSent) {
    return (
      <div className="flex flex-col items-center gap-4 text-center">
        <span
          className="grid size-16 place-items-center rounded-full border-2 border-foreground/20 bg-secondary/30"
          aria-hidden="true"
        >
          <MailCheckIcon className="size-8 text-primary" />
        </span>
        <div className="flex flex-col gap-1">
          <h2 className="font-heading text-xl font-extrabold">Check your email</h2>
          <p className="text-sm text-muted-foreground">
            We sent a confirmation link to <strong>{confirmationSent}</strong>. Click it
            to activate your account, then log in.
          </p>
        </div>
        <Button asChild variant="outline" size="lg" className="w-full">
          <Link href="/login">Back to log in</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {googleError && (
        <p className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
          {googleError}
        </p>
      )}

      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        onClick={handleGoogleSignup}
        disabled={loadingGoogle}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52Z"
          />
        </svg>
        {loadingGoogle ? "Opening Google…" : "Continue with Google"}
      </Button>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or with email
        <span className="h-px flex-1 bg-border" />
      </div>

      <form onSubmit={handleEmailSignup} className="flex flex-col gap-4" noValidate>
        {error && (
          <p
            role="alert"
            className="rounded-xl border-2 border-destructive/30 bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive"
          >
            {error}
          </p>
        )}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <Button type="submit" size="lg" disabled={loadingEmail} className="w-full">
          {loadingEmail ? "Creating account…" : "Create account"}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link
          href="/login"
          className="font-semibold text-primary underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </div>
  );
}
