import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Brain,
  NotebookPen,
  Gauge,
  LogOut,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import type { ConversationSummary } from "@/lib/conversations.functions";
import { conversationSearchQueryOptions } from "@/lib/queries";
import { groupLabel } from "@/lib/date-groups";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

interface ChatSidebarProps {
  conversations: ConversationSummary[];
  activeThreadId: string | null;
  userEmail: string;
  onNewChat: () => Promise<void>;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSignOut: () => Promise<void>;
  onNavigate?: () => void;
}

function useDebounced<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function ChatSidebar({
  conversations,
  activeThreadId,
  userEmail,
  onNewChat,
  onRename,
  onDelete,
  onSignOut,
  onNavigate,
}: ChatSidebarProps) {
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchTerm = useDebounced(query.trim(), 250);
  const contentSearch = useQuery({
    ...conversationSearchQueryOptions(searchTerm),
    enabled: searchTerm.length >= 2,
  });
  const titleMatchIds = new Set(
    conversations
      .filter((conversation) =>
        conversation.title.toLowerCase().includes(query.trim().toLowerCase()),
      )
      .map((conversation) => conversation.id),
  );
  const messageMatches = (searchTerm.length >= 2 ? (contentSearch.data ?? []) : []).filter(
    (match) => !titleMatchIds.has(match.id),
  );

  // Ctrl/⌘+K focuses search from anywhere in the workspace.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!searchRef.current || searchRef.current.offsetParent === null) return;
        event.preventDefault();
        searchRef.current.focus();
        searchRef.current.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const grouped = useMemo(() => {
    const filtered = conversations.filter((conversation) =>
      conversation.title.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const groups = new Map<string, ConversationSummary[]>();
    for (const conversation of filtered) {
      const label = groupLabel(conversation.updatedAt);
      groups.set(label, [...(groups.get(label) ?? []), conversation]);
    }
    return [...groups.entries()];
  }, [conversations, query]);

  const openRename = (conversation: ConversationSummary) => {
    setRenaming(conversation);
    setTitle(conversation.title);
  };

  const submitRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!renaming || !title.trim()) return;
    setBusy(true);
    try {
      await onRename(renaming.id, title.trim());
      setRenaming(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rename this conversation.");
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await onDelete(deleting.id);
      setDeleting(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete this conversation.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex items-center gap-3 px-5 pb-5 pt-5">
        <UstaMark />
        <div className="min-w-0">
          <p className="text-[15px] font-bold tracking-tight text-foreground">Usta Personal AI</p>
          <p className="text-[11px] font-medium tracking-wide text-muted-foreground">PERSONAL AI</p>
        </div>
      </div>

      <div className="space-y-2 px-3">
        <Button
          className="h-11 w-full justify-start gap-2.5 rounded-xl font-semibold"
          onClick={() => void onNewChat()}
        >
          <Plus className="size-4" />
          New conversation
          <kbd className="ml-auto hidden rounded border border-primary-foreground/25 px-1.5 text-[10px] font-medium opacity-70 lg:block">
            ⇧⌘O
          </kbd>
        </Button>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setQuery("");
            }}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="h-9 border-transparent bg-sidebar-accent/60 pl-9 pr-12 text-xs shadow-none transition-colors placeholder:text-muted-foreground focus-visible:bg-sidebar-accent"
          />
          <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border border-sidebar-border px-1.5 text-[10px] font-medium text-muted-foreground lg:block">
            ⌘K
          </kbd>
        </div>
      </div>

      <div className="mt-5 min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {grouped.length === 0 && messageMatches.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <MessageSquareText className="mx-auto mb-3 size-5 text-muted-foreground" />
            <p className="text-xs leading-5 text-muted-foreground">
              {query
                ? contentSearch.isFetching
                  ? "Searching your messages…"
                  : "No conversations match your search."
                : "Your conversations will appear here."}
            </p>
          </div>
        ) : (
          grouped.map(([label, items]) => (
            <section key={label} className="mb-4">
              <h2 className="px-2 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {label}
              </h2>
              <div className="space-y-0.5">
                {items.map((conversation) => (
                  <div
                    key={conversation.id}
                    className={cn(
                      "group relative flex items-center rounded-lg transition-colors",
                      activeThreadId === conversation.id
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "hover:bg-sidebar-accent/60",
                    )}
                  >
                    <Link
                      to="/chat/$threadId"
                      params={{ threadId: conversation.id }}
                      preload="intent"
                      onClick={onNavigate}
                      className="min-w-0 flex-1 truncate rounded-lg py-2.5 pl-3 pr-9 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-ring"
                      title={conversation.title}
                    >
                      {conversation.title}
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Actions for ${conversation.title}`}
                          className="absolute right-0.5 size-8 text-muted-foreground opacity-70 hover:text-foreground group-hover:opacity-100"
                        >
                          <MoreHorizontal className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-40">
                        <DropdownMenuItem onSelect={() => openRename(conversation)}>
                          <Pencil /> Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => setDeleting(conversation)}
                        >
                          <Trash2 /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ))}
              </div>
            </section>
          ))
        )}
        {messageMatches.length > 0 && (
          <section className="mb-4 animate-fade-up">
            <h2 className="px-2 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              In messages
            </h2>
            <div className="space-y-0.5">
              {messageMatches.map((match) => (
                <Link
                  key={match.id}
                  to="/chat/$threadId"
                  params={{ threadId: match.id }}
                  preload="intent"
                  onClick={onNavigate}
                  className={cn(
                    "block rounded-lg px-3 py-2 outline-none transition-colors hover:bg-sidebar-accent/60 focus-visible:ring-1 focus-visible:ring-ring",
                    activeThreadId === match.id && "bg-sidebar-accent",
                  )}
                >
                  <span className="block truncate text-[13px]">{match.title}</span>
                  <span className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
                    {match.snippet}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>

      <div className="border-t border-sidebar-border p-3">
        <Link
          to="/notes"
          onClick={onNavigate}
          activeProps={{ className: "bg-sidebar-accent text-foreground" }}
          className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <NotebookPen className="size-4" /> Notes
        </Link>
        <Link
          to="/memory"
          onClick={onNavigate}
          activeProps={{ className: "bg-sidebar-accent text-foreground" }}
          className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <Brain className="size-4" /> Memory
        </Link>
        <Link
          to="/usage"
          onClick={onNavigate}
          activeProps={{ className: "bg-sidebar-accent text-foreground" }}
          className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <Gauge className="size-4" /> Usage
        </Link>
        <Link
          to="/settings"
          onClick={onNavigate}
          activeProps={{ className: "bg-sidebar-accent text-foreground" }}
          className="flex h-10 items-center gap-3 rounded-lg px-3 text-[13px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <Settings className="size-4" /> Settings
        </Link>
        <div className="mt-1 flex items-center gap-2 rounded-lg px-2 py-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
            {userEmail.slice(0, 1).toUpperCase()}
          </div>
          <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={userEmail}>
            {userEmail}
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => void onSignOut()}
            aria-label="Sign out"
          >
            <LogOut className="size-3.5" />
          </Button>
        </div>
      </div>

      <Dialog open={Boolean(renaming)} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submitRename}>
            <DialogHeader>
              <DialogTitle>Rename conversation</DialogTitle>
              <DialogDescription>Choose a name that helps you find it later.</DialogDescription>
            </DialogHeader>
            <Input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              maxLength={80}
              autoFocus
              className="my-5"
              aria-label="Conversation title"
            />
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !title.trim()}>
                Save name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this conversation?</DialogTitle>
            <DialogDescription>
              “{deleting?.title}” and all of its messages will be permanently removed.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void confirmDelete()}>
              {busy ? "Deleting…" : "Delete conversation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
