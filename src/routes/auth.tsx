import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { z } from "zod";

import { supabase } from "@/integrations/supabase/client";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const searchSchema = z.object({
  redirect: z.string().optional(),
  access: z.enum(["denied"]).optional(),
});

export const Route = createFileRoute("/auth")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "Sign in to Usta Personal AI" },
      {
        name: "description",
        content: "Access your private Usta Personal AI conversations and personal AI settings.",
      },
      { property: "og:title", content: "Sign in to Usta Personal AI" },
      { property: "og:description", content: "Your personal AI workspace, kept private." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { redirect, access } = Route.useSearch();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    access === "denied" ? "This account is not authorized to access Usta Personal AI." : null,
  );
  const [confirmationSent, setConfirmationSent] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const destination = redirect?.startsWith("/") && !redirect.startsWith("//") ? redirect : "/chat";

  useEffect(() => {
    if (access === "denied") {
      void supabase.auth.signOut();
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) void navigate({ to: destination, replace: true });
    });
  }, [access, destination, navigate]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "sign-up") {
        const response = await fetch("/api/public/bootstrap", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const result = (await response.json().catch(() => null)) as { error?: string } | null;
        if (!response.ok) {
          throw new Error(result?.error ?? "Could not send the secure setup link.");
        }
        setConfirmationSent(true);
        return;
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
      }
      await navigate({ to: destination, replace: true });
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Could not continue. Please try again.";
      setError(
        message === "Invalid login credentials" ? "The email or password is incorrect." : message,
      );
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    if (!email.trim()) {
      setError("Enter your email address first, then choose forgot password.");
      return;
    }
    setBusy(true);
    setError(null);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    setBusy(false);
    if (resetError) {
      setError(resetError.message);
    } else {
      setResetSent(true);
    }
  };

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1.05fr_0.95fr]">
      <section className="relative hidden overflow-hidden border-r bg-sidebar p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="dot-grid pointer-events-none absolute inset-0 opacity-45" />
        <div className="relative flex items-center gap-3">
          <UstaMark className="size-11" />
          <div>
            <p className="font-semibold tracking-tight">Usta Personal AI</p>
            <p className="text-[10px] font-medium tracking-[0.18em] text-muted-foreground">
              PERSONAL AI
            </p>
          </div>
        </div>
        <div className="relative max-w-lg">
          <p className="mb-5 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
            Your ideas, remembered
          </p>
          <h1 className="text-balance text-5xl font-semibold leading-[1.08] tracking-[-0.045em]">
            A quieter place to think, build, and discover.
          </h1>
          <p className="mt-6 max-w-md text-base leading-7 text-muted-foreground">
            Thoughtful answers from OpenAI, with every conversation kept private to your account.
          </p>
          <div className="mt-8 flex items-center gap-2 text-xs text-muted-foreground">
            <LockKeyhole className="size-3.5 text-primary" /> Private cloud history · Secure
            server-side AI
          </div>
        </div>
        <p className="relative text-xs text-muted-foreground">
          Designed for one. Built around you.
        </p>
      </section>

      <main className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-sm animate-fade-up">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <UstaMark className="size-10" />
            <span className="font-semibold">Usta Personal AI</span>
          </div>

          {confirmationSent || resetSent ? (
            <div className="text-center">
              <div className="mx-auto mb-6 flex size-14 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                {confirmationSent ? <Mail className="size-6" /> : <Check className="size-6" />}
              </div>
              <h2 className="text-2xl font-semibold tracking-tight">Check your email</h2>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">
                {confirmationSent
                  ? `We sent a secure setup link to ${email}. Open it to choose your password and activate your private workspace.`
                  : `If an account exists for ${email}, a password reset link is on its way.`}
              </p>
              <Button
                variant="outline"
                className="mt-8 w-full"
                onClick={() => {
                  setConfirmationSent(false);
                  setResetSent(false);
                  setMode("sign-in");
                }}
              >
                <ArrowLeft /> Back to sign in
              </Button>
            </div>
          ) : (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
                Welcome to Usta Personal AI
              </p>
              <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em]">
                {mode === "sign-in" ? "Good to see you." : "Set up your private account."}
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {mode === "sign-in"
                  ? "Sign in to continue your conversations."
                  : "We’ll email you a secure link to choose your password."}
              </p>

              <form className="mt-8 space-y-5" onSubmit={submit}>
                <div className="space-y-2">
                  <Label htmlFor="email">Email address</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@example.com"
                    className="h-11 bg-card"
                  />
                </div>
                {mode === "sign-in" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Password</Label>
                      <button
                        type="button"
                        onClick={() => void resetPassword()}
                        className="text-xs text-muted-foreground transition-colors hover:text-primary"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        minLength={6}
                        required
                        value={password}
                        onChange={(event) => setPassword(event.target.value)}
                        placeholder="At least 6 characters"
                        className="h-11 bg-card pr-11"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-1 top-1 size-9"
                        onClick={() => setShowPassword((value) => !value)}
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? <EyeOff /> : <Eye />}
                      </Button>
                    </div>
                  </div>
                )}

                {error && (
                  <p
                    role="alert"
                    className="rounded-lg bg-destructive/10 p-3 text-xs leading-5 text-destructive"
                  >
                    {error}
                  </p>
                )}

                <Button type="submit" className="h-11 w-full" disabled={busy}>
                  {busy
                    ? "Please wait…"
                    : mode === "sign-in"
                      ? "Sign in"
                      : "Send secure setup link"}
                  {!busy && <ArrowRight />}
                </Button>
              </form>

              <p className="mt-7 text-center text-sm text-muted-foreground">
                {mode === "sign-in" ? "First time using Usta Personal AI?" : "Already set up?"}{" "}
                <button
                  type="button"
                  className="font-medium text-primary hover:underline"
                  onClick={() => {
                    setMode(mode === "sign-in" ? "sign-up" : "sign-in");
                    setError(null);
                  }}
                >
                  {mode === "sign-in" ? "Set up your account" : "Sign in"}
                </button>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
