import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Reset your Usta Personal AI password" },
      {
        name: "description",
        content: "Choose a new password for your private Usta Personal AI account.",
      },
      { property: "og:title", content: "Reset your Usta Personal AI password" },
      {
        property: "og:description",
        content: "Securely restore access to your personal AI workspace.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const isPasswordSetup = /type=(recovery|invite)/.test(window.location.hash);
    if (!isPasswordSetup) {
      setError("Open this page from the account setup or password reset link in your email.");
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) setReady(true);
      else setError("This reset link is invalid or has expired. Request a new one from sign in.");
    });
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    await navigate({ to: "/chat", replace: true });
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5">
      <div className="w-full max-w-sm animate-fade-up">
        <UstaMark className="mb-8 size-12" />
        <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
          <KeyRound className="size-5" />
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Use at least 6 characters. You’ll stay signed in after updating it.
        </p>
        <form onSubmit={submit} className="mt-7 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              minLength={6}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={!ready}
              className="h-11 bg-card"
            />
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-destructive/10 p-3 text-xs leading-5 text-destructive"
            >
              {error}
            </p>
          )}
          <Button type="submit" className="h-11 w-full" disabled={!ready || busy}>
            {busy ? "Updating…" : "Update password"}
          </Button>
        </form>
        <Link
          to="/auth"
          className="mt-6 inline-block text-sm text-muted-foreground hover:text-primary"
        >
          Back to sign in
        </Link>
      </div>
    </main>
  );
}
