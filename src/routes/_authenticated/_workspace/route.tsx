import { useEffect, useRef, useState } from "react";
import { createFileRoute, Outlet, redirect, useNavigate, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import {
  createConversation,
  deleteConversation,
  renameConversation,
} from "@/lib/conversations.functions";
import { conversationListQueryOptions } from "@/lib/queries";
import { getUstaAccess } from "@/lib/private-access.functions";
import { AppShell } from "@/components/usta/app-shell";
import { resetCloudSync, useCloudPreferencesSync } from "@/hooks/use-settings";

export const Route = createFileRoute("/_authenticated/_workspace")({
  beforeLoad: async ({ context }) => {
    const { allowed } = await getUstaAccess();
    if (allowed) return;

    await context.queryClient.cancelQueries();
    context.queryClient.clear();
    throw redirect({ to: "/auth", search: { access: "denied" } });
  },
  loader: ({ context }) => context.queryClient.ensureQueryData(conversationListQueryOptions),
  component: WorkspaceLayout,
});

function WorkspaceLayout() {
  const { queryClient } = Route.useRouteContext();
  const { data: conversations } = useSuspenseQuery(conversationListQueryOptions);
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const activeThreadId = typeof params.threadId === "string" ? params.threadId : null;
  const [userEmail, setUserEmail] = useState("Personal account");
  const createFn = useServerFn(createConversation);
  const renameFn = useServerFn(renameConversation);
  const deleteFn = useServerFn(deleteConversation);

  useCloudPreferencesSync();

  useEffect(() => {
    void supabase.auth.getUser().then(({ data }) => {
      if (data.user?.email) setUserEmail(data.user.email);
    });
  }, []);

  const handleNewChat = async () => {
    try {
      const conversation = await createFn();
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      await navigate({ to: "/chat/$threadId", params: { threadId: conversation.id } });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create a conversation.");
    }
  };

  const handleRename = async (id: string, title: string) => {
    await renameFn({ data: { id, title } });
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["conversations"] }),
      queryClient.invalidateQueries({ queryKey: ["conversation", id] }),
    ]);
    toast.success("Conversation renamed");
  };

  const handleDelete = async (id: string) => {
    await deleteFn({ data: id });
    await queryClient.invalidateQueries({ queryKey: ["conversations"] });
    queryClient.removeQueries({ queryKey: ["conversation", id] });
    toast.success("Conversation deleted");
    if (activeThreadId === id) await navigate({ to: "/chat" });
  };

  const handleSignOut = async () => {
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      resetCloudSync();
      await supabase.auth.signOut();
      await navigate({ to: "/auth", replace: true });
    } catch {
      toast.error("Could not sign out cleanly. Please try again.");
    }
  };

  // Ctrl/⌘+Shift+O starts a new conversation, as in other chat assistants.
  const newChatRef = useRef(handleNewChat);
  newChatRef.current = handleNewChat;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void newChatRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <AppShell
      conversations={conversations}
      activeThreadId={activeThreadId}
      userEmail={userEmail}
      onNewChat={handleNewChat}
      onRename={handleRename}
      onDelete={handleDelete}
      onSignOut={handleSignOut}
    >
      <Outlet />
    </AppShell>
  );
}
