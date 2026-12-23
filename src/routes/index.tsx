import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { supabase } from "@/integrations/supabase/client";
import { UstaMark } from "@/components/usta/usta-mark";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Usta Personal AI — Your private AI workspace" },
      {
        name: "description",
        content:
          "A private personal AI chat powered by OpenAI, with cloud conversation history and a beautiful focused interface.",
      },
      { property: "og:title", content: "Usta Personal AI — Your private AI workspace" },
      {
        property: "og:description",
        content: "Think, build, and discover with your private AI assistant.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();
  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      void navigate({ to: data.session ? "/chat" : "/auth", replace: true });
    });
  }, [navigate]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4">
        <UstaMark className="size-14 animate-pulse-soft" />
        <p className="text-sm font-medium text-muted-foreground">Opening your workspace…</p>
      </div>
    </main>
  );
}
