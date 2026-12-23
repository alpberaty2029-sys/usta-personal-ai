import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";

import { conversationListQueryOptions } from "@/lib/queries";
import { createConversation } from "@/lib/conversations.functions";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/_workspace/chat/")({
  head: () => ({
    meta: [
      { title: "Your conversations — Usta Personal AI" },
      {
        name: "description",
        content:
          "Start a new private conversation with Usta Personal AI or return to a recent one.",
      },
      { property: "og:title", content: "Your conversations — Usta Personal AI" },
      { property: "og:description", content: "Your personal AI workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ChatIndex,
});

function ChatIndex() {
  const { data: conversations } = useSuspenseQuery(conversationListQueryOptions);
  const navigate = useNavigate();
  const { queryClient } = Route.useRouteContext();
  const createFn = useServerFn(createConversation);
  const [busy, setBusy] = useState(false);
  const latest = conversations[0];

  useEffect(() => {
    if (latest) {
      void navigate({ to: "/chat/$threadId", params: { threadId: latest.id }, replace: true });
    }
  }, [latest, navigate]);

  const start = async () => {
    setBusy(true);
    try {
      const conversation = await createFn();
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      await navigate({ to: "/chat/$threadId", params: { threadId: conversation.id } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create a conversation.");
      setBusy(false);
    }
  };

  if (latest) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Opening your latest conversation…
      </div>
    );
  }

  return (
    <div className="dot-grid flex flex-1 items-center justify-center px-6">
      <div className="max-w-md text-center animate-fade-up">
        <UstaMark className="mx-auto mb-6 size-16 shadow-glow" />
        <h1 className="text-3xl font-semibold tracking-[-0.035em]">Your workspace is ready.</h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          Start your first private conversation with Usta Personal AI. It will be saved securely and
          available whenever you return.
        </p>
        <Button className="mt-7 h-11 rounded-xl px-5" disabled={busy} onClick={() => void start()}>
          {busy ? "Creating…" : "Start a conversation"} <ArrowRight />
        </Button>
      </div>
    </div>
  );
}
