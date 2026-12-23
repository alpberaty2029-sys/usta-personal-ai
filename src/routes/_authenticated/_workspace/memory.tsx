import { useMemo, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, DatabaseZap, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { clearMemories, createMemory, deleteMemory, updateMemory } from "@/lib/memories.functions";
import { MEMORY_CATEGORIES, MEMORY_LIMITS, type Memory, type MemoryCategory } from "@/lib/memory";
import { memoriesQueryOptions } from "@/lib/queries";
import { updateSettings, useSettings } from "@/hooks/use-settings";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_workspace/memory")({
  head: () => ({
    meta: [
      { title: "Memory — Usta Personal AI" },
      { name: "description", content: "See and manage what Usta Personal AI remembers about you." },
      { property: "og:title", content: "Memory — Usta Personal AI" },
      { property: "og:description", content: "Your assistant's long-term memory." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MemoryPage,
});

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function CategoryPicker({
  value,
  onChange,
}: {
  value: MemoryCategory;
  onChange: (category: MemoryCategory) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Memory category">
      {MEMORY_CATEGORIES.map((category) => (
        <button
          key={category.id}
          type="button"
          role="radio"
          aria-checked={value === category.id}
          onClick={() => onChange(category.id)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
            value === category.id
              ? "border-primary/50 bg-primary/15 text-foreground"
              : "text-muted-foreground hover:border-primary/30 hover:text-foreground",
          )}
        >
          {category.name}
        </button>
      ))}
    </div>
  );
}

function MemoryItem({
  memory,
  onSave,
  onDelete,
}: {
  memory: Memory;
  onSave: (memory: Memory, content: string, category: MemoryCategory) => Promise<void>;
  onDelete: (memory: Memory) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [content, setContent] = useState(memory.content);
  const [category, setCategory] = useState<MemoryCategory>(memory.category);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await onSave(memory, content, category);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <li className="space-y-3 rounded-xl border border-primary/30 bg-background/70 p-3 animate-in fade-in duration-200">
        <Textarea
          value={content}
          onChange={(event) => setContent(event.target.value)}
          maxLength={MEMORY_LIMITS.maxLength}
          rows={2}
          autoFocus
          aria-label="Edit memory"
          className="resize-none bg-background"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CategoryPicker value={category} onChange={setCategory} />
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setContent(memory.content);
                setCategory(memory.category);
              }}
            >
              <X /> Cancel
            </Button>
            <Button size="sm" disabled={busy || !content.trim()} onClick={() => void save()}>
              <Check /> Save
            </Button>
          </div>
        </div>
      </li>
    );
  }

  return (
    <li className="group flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-secondary/50">
      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/70" />
      <p className="min-w-0 flex-1 text-sm leading-6">{memory.content}</p>
      {memory.source === "auto" && (
        <span className="mt-1 hidden shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline">
          Learned
        </span>
      )}
      <div className="flex shrink-0 gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground"
          aria-label={`Edit memory: ${memory.content}`}
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-destructive"
          aria-label={`Delete memory: ${memory.content}`}
          onClick={() => void onDelete(memory)}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </li>
  );
}

function MemoryPage() {
  const queryClient = useQueryClient();
  const settings = useSettings();
  const { data, isLoading, isError } = useQuery(memoriesQueryOptions);
  const createFn = useServerFn(createMemory);
  const updateFn = useServerFn(updateMemory);
  const deleteFn = useServerFn(deleteMemory);
  const clearFn = useServerFn(clearMemories);
  const [content, setContent] = useState("");
  const [category, setCategory] = useState<MemoryCategory>("profile");
  const [adding, setAdding] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const memories = useMemo(() => data?.memories ?? [], [data]);
  const available = data?.available ?? true;
  const grouped = useMemo(
    () =>
      MEMORY_CATEGORIES.map((group) => ({
        ...group,
        items: memories.filter((memory) => memory.category === group.id),
      })).filter((group) => group.items.length),
    [memories],
  );

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["memories"] });

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!content.trim()) return;
    setAdding(true);
    try {
      await createFn({ data: { content: content.trim(), category } });
      setContent("");
      await refresh();
      toast.success("Memory saved");
    } catch (error) {
      toast.error(errorMessage(error, "Could not save this memory."));
    } finally {
      setAdding(false);
    }
  };

  const save = async (memory: Memory, next: string, nextCategory: MemoryCategory) => {
    try {
      await updateFn({ data: { id: memory.id, content: next.trim(), category: nextCategory } });
      await refresh();
      toast.success("Memory updated");
    } catch (error) {
      toast.error(errorMessage(error, "Could not update this memory."));
      throw error;
    }
  };

  const remove = async (memory: Memory) => {
    try {
      await deleteFn({ data: memory.id });
      await refresh();
      toast.success("Memory deleted");
    } catch (error) {
      toast.error(errorMessage(error, "Could not delete this memory."));
    }
  };

  const clearAll = async () => {
    try {
      await clearFn();
      await refresh();
      setConfirmClear(false);
      toast.success("All memories cleared");
    } catch (error) {
      toast.error(errorMessage(error, "Could not clear your memories."));
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="animate-fade-up">
          <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
            <Brain className="size-5" />
          </div>
          <h1 className="mt-5 text-3xl font-semibold tracking-[-0.035em]">Memory</h1>
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
            Usta Personal AI remembers useful things about you across conversations, and brings up
            only what is relevant. You're always in control of what it keeps.
          </p>
        </div>

        {!available && (
          <div className="mt-8 flex gap-3 rounded-2xl border border-primary/25 bg-accent/40 p-5 animate-fade-up">
            <DatabaseZap className="mt-0.5 size-5 shrink-0 text-primary" />
            <div className="text-sm leading-6">
              <p className="font-medium">Memory storage needs a one-time database update</p>
              <p className="mt-1 text-muted-foreground">
                Run <code>supabase/setup.sql</code> in Supabase. Until then, Usta Personal AI works
                normally without long-term memory.
              </p>
            </div>
          </div>
        )}

        <section
          className="mt-8 rounded-2xl border bg-card/45 p-5 animate-fade-up sm:p-6"
          style={{ animationDelay: "60ms" }}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold">Learn from conversations</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Automatically save lasting facts you share, like your name, work or preferences.
                Passwords, card and ID numbers are never saved.
              </p>
            </div>
            <Switch
              checked={settings.autoMemory}
              aria-label="Learn from conversations"
              onCheckedChange={(autoMemory) => {
                void updateSettings({ ...settings, autoMemory });
                toast.success(autoMemory ? "Automatic memory on" : "Automatic memory off");
              }}
            />
          </div>
          <form onSubmit={add} className="mt-6 space-y-3">
            <Textarea
              value={content}
              onChange={(event) => setContent(event.target.value)}
              maxLength={MEMORY_LIMITS.maxLength}
              rows={2}
              disabled={!available}
              placeholder="Add something to remember, e.g. “I prefer answers in Turkish.”"
              aria-label="New memory"
              className="resize-none bg-background leading-6"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CategoryPicker value={category} onChange={setCategory} />
              <Button type="submit" size="sm" disabled={!available || adding || !content.trim()}>
                <Plus /> {adding ? "Saving…" : "Remember"}
              </Button>
            </div>
          </form>
        </section>

        <section
          className="mt-6 rounded-2xl border bg-card/45 p-3 animate-fade-up sm:p-4"
          style={{ animationDelay: "120ms" }}
        >
          {isLoading ? (
            <div className="space-y-3 p-2">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-6 w-full rounded-lg" />
              ))}
            </div>
          ) : isError ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              Your memories could not be loaded. Please try again.
            </p>
          ) : memories.length === 0 ? (
            <div className="px-6 py-10 text-center">
              <ShieldCheck className="mx-auto size-6 text-muted-foreground" />
              <p className="mt-3 text-sm font-medium">Nothing remembered yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                Tell Usta about yourself in a conversation, or add a memory above.{" "}
                <Link to="/chat" className="text-primary underline-offset-4 hover:underline">
                  Start chatting
                </Link>
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {grouped.map((group) => (
                <div key={group.id}>
                  <h3 className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {group.name}
                  </h3>
                  <ul className="space-y-0.5">
                    {group.items.map((memory) => (
                      <MemoryItem key={memory.id} memory={memory} onSave={save} onDelete={remove} />
                    ))}
                  </ul>
                </div>
              ))}
              <div className="flex items-center justify-between border-t px-3 pt-3 text-xs text-muted-foreground">
                <span>
                  {memories.length} of {MEMORY_LIMITS.maxStored} memories
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmClear(true)}
                >
                  <Trash2 /> Clear all
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Clear all memories?</DialogTitle>
            <DialogDescription>
              Usta Personal AI will forget everything it has learned about you. Your conversations
              are not affected.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="ghost" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void clearAll()}>
              Clear memories
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
