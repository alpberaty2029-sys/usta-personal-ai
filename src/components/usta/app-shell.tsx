import { useState, type ReactNode } from "react";
import { Menu, Plus } from "lucide-react";

import { ChatSidebar } from "@/components/usta/chat-sidebar";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { ConversationSummary } from "@/lib/conversations.functions";

interface AppShellProps {
  children: ReactNode;
  conversations: ConversationSummary[];
  activeThreadId: string | null;
  userEmail: string;
  onNewChat: () => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AppShell(props: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarProps = {
    conversations: props.conversations,
    activeThreadId: props.activeThreadId,
    userEmail: props.userEmail,
    onNewChat: props.onNewChat,
    onRename: props.onRename,
    onDelete: props.onDelete,
    onSignOut: props.onSignOut,
  };

  return (
    <div className="flex h-dvh min-h-0 overflow-hidden bg-background">
      <aside className="hidden w-72 shrink-0 border-r border-sidebar-border lg:block xl:w-[18.5rem]">
        <ChatSidebar {...sidebarProps} />
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[min(88vw,320px)] gap-0 border-sidebar-border bg-sidebar p-0"
        >
          <SheetTitle className="sr-only">Conversation navigation</SheetTitle>
          <ChatSidebar {...sidebarProps} onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <main className="ambient-glow flex min-w-0 flex-1 flex-col">
        <header className="glass-panel sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between border-b border-border/60 px-3 pt-[env(safe-area-inset-top)] lg:hidden">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setMobileOpen(true)}
            aria-label="Open conversations"
          >
            <Menu className="size-5" />
          </Button>
          <div className="flex items-center gap-2">
            <UstaMark className="size-7" />
            <span className="text-sm font-semibold">Usta Personal AI</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void props.onNewChat()}
            aria-label="New conversation"
          >
            <Plus className="size-5" />
          </Button>
        </header>
        <div
          key={props.activeThreadId ?? "page"}
          className="flex min-h-0 flex-1 flex-col animate-page-in"
        >
          {props.children}
        </div>
      </main>
    </div>
  );
}
