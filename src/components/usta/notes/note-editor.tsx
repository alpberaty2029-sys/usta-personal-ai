import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { format, formatDistanceToNowStrict } from "date-fns";
import {
  AlertTriangle,
  ArrowLeft,
  Bold,
  Check,
  Code,
  Eye,
  Heading2,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Loader2,
  MoreHorizontal,
  PenLine,
  Pin,
  Quote,
  Sparkles,
  Strikethrough,
  Trash2,
} from "lucide-react";

import { MessageResponse } from "@/components/ai-elements/message";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NoteAiDialog, type NoteAiRunner } from "@/components/usta/notes/note-ai-dialog";
import { useNoteAutosave } from "@/hooks/use-note-autosave";
import type { NoteDraft, SaveOutcome } from "@/lib/autosave";
import {
  applyFormat,
  continueList,
  NOTE_AI_ACTIONS,
  NOTE_LIMITS,
  type FormatKind,
  type Note,
  type NoteAiAction,
} from "@/lib/notes";
import { cn } from "@/lib/utils";

export interface NoteEditorProps {
  note: Note;
  folders: string[];
  save: (draft: NoteDraft, version: string) => Promise<SaveOutcome>;
  onDelete: () => Promise<void>;
  onSaveAsNew: (draft: { title: string; content: string; folder: string }) => Promise<void>;
  onSaved?: () => void;
  runAi: NoteAiRunner;
}

const TOOLBAR: { kind: FormatKind; label: string; shortcut?: string; icon: typeof Bold }[] = [
  { kind: "bold", label: "Bold", shortcut: "⌘B", icon: Bold },
  { kind: "italic", label: "Italic", shortcut: "⌘I", icon: Italic },
  { kind: "strike", label: "Strikethrough", icon: Strikethrough },
  { kind: "heading", label: "Heading", icon: Heading2 },
  { kind: "bullet", label: "Bulleted list", icon: List },
  { kind: "numbered", label: "Numbered list", icon: ListOrdered },
  { kind: "checklist", label: "Checklist", icon: ListChecks },
  { kind: "quote", label: "Quote", icon: Quote },
  { kind: "code", label: "Code", icon: Code },
  { kind: "link", label: "Link", shortcut: "⌘K", icon: Link2 },
];

function SaveIndicator({
  status,
  lastSavedAt,
  onRetry,
}: {
  status: string;
  lastSavedAt: string | null;
  onRetry: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const saved = lastSavedAt ? Date.parse(lastSavedAt) : NaN;
  const ago =
    Number.isNaN(saved) || Date.now() - saved < 60_000
      ? "just now"
      : `${formatDistanceToNowStrict(saved)} ago`;
  return (
    <span
      role="status"
      aria-live="polite"
      className="flex items-center gap-1.5 text-xs text-muted-foreground"
    >
      {status === "saving" ? (
        <>
          <Loader2 className="size-3 animate-spin" /> Saving…
        </>
      ) : status === "dirty" ? (
        <>
          <span className="size-1.5 rounded-full bg-muted-foreground" /> Unsaved changes
        </>
      ) : status === "error" ? (
        <>
          <AlertTriangle className="size-3 text-destructive" /> Couldn't save
          <button
            type="button"
            onClick={onRetry}
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Retry
          </button>
        </>
      ) : status === "saved" ? (
        <>
          <Check className="size-3 text-primary" /> Saved {ago}
        </>
      ) : null}
    </span>
  );
}

export function NoteEditor({
  note,
  folders,
  save,
  onDelete,
  onSaveAsNew,
  onSaved,
  runAi,
}: NoteEditorProps) {
  const autosave = useNoteAutosave(note, save, onSaved);
  const { draft, state, update } = autosave;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [aiAction, setAiAction] = useState<NoteAiAction | null>(null);
  const pendingSelection = useRef<[number, number] | null>(null);

  useEffect(() => {
    const selection = pendingSelection.current;
    const textarea = textareaRef.current;
    if (selection && textarea) {
      textarea.focus();
      textarea.setSelectionRange(selection[0], selection[1]);
      pendingSelection.current = null;
    }
  });

  const format_ = (kind: FormatKind) => {
    const textarea = textareaRef.current;
    if (mode !== "write" || !textarea) {
      setMode("write");
      return;
    }
    const result = applyFormat(draft.content, textarea.selectionStart, textarea.selectionEnd, kind);
    pendingSelection.current = [result.selectionStart, result.selectionEnd];
    update({ content: result.text });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && !event.shiftKey && !event.altKey) {
      const kind = ({ b: "bold", i: "italic", k: "link" } as Record<string, FormatKind>)[
        event.key.toLowerCase()
      ];
      if (kind) {
        event.preventDefault();
        format_(kind);
        return;
      }
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void autosave.flush();
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey && !mod) {
      const textarea = event.currentTarget;
      if (textarea.selectionStart !== textarea.selectionEnd) return;
      const result = continueList(draft.content, textarea.selectionStart);
      if (result) {
        event.preventDefault();
        pendingSelection.current = [result.selectionStart, result.selectionEnd];
        update({ content: result.text });
      }
    }
  };

  // Apply an AI result to the note, with an undo that restores the previous text.
  const applyAi = (content: string, message: string) => {
    const previous = draft.content;
    update({ content }, { immediate: true });
    toast.success(message, {
      action: { label: "Undo", onClick: () => update({ content: previous }, { immediate: true }) },
    });
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const readOnly = state.status === "conflict" || state.status === "missing";
  const characters = draft.content.length;

  return (
    <article
      aria-label={draft.title.trim() || "Untitled note"}
      className="flex min-h-0 flex-1 flex-col animate-page-in"
    >
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border/60 px-3 sm:px-5">
        <Button variant="ghost" size="icon" className="size-8 lg:hidden" asChild>
          <Link to="/notes" aria-label="Back to notes">
            <ArrowLeft className="size-4" />
          </Link>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            className="max-w-[9rem] truncate rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
            aria-label={`Folder: ${draft.folder}`}
            disabled={readOnly}
          >
            {draft.folder}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">
              Move to folder
            </DropdownMenuLabel>
            {folders.map((folder) => (
              <DropdownMenuItem
                key={folder}
                onSelect={() => update({ folder }, { immediate: true })}
              >
                <Check
                  className={cn("size-3.5", folder === draft.folder ? "opacity-100" : "opacity-0")}
                />
                {folder}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="ml-auto flex items-center gap-1">
          <span className="mr-2 hidden sm:block">
            <SaveIndicator
              status={state.status}
              lastSavedAt={state.lastSavedAt}
              onRetry={autosave.retry}
            />
          </span>
          <Button
            variant="ghost"
            size="icon"
            className={cn("size-8", draft.pinned ? "text-primary" : "text-muted-foreground")}
            aria-label={draft.pinned ? "Unpin note" : "Pin note"}
            aria-pressed={draft.pinned}
            disabled={readOnly}
            onClick={() => update({ pinned: !draft.pinned }, { immediate: true })}
          >
            <Pin className={cn("size-4", draft.pinned && "fill-current")} />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 rounded-lg text-xs"
                disabled={readOnly || !draft.content.trim()}
                aria-label="AI actions"
              >
                <Sparkles className="size-3.5 text-primary" />{" "}
                <span className="hidden sm:inline">AI</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Ask Usta about this note
              </DropdownMenuLabel>
              {NOTE_AI_ACTIONS.map((action) => (
                <DropdownMenuItem
                  key={action.id}
                  onSelect={() => setAiAction(action.id)}
                  className="items-start"
                >
                  <span>
                    <span className="block text-sm">{action.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {action.description}
                    </span>
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 text-muted-foreground"
                aria-label="More note actions"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => void autosave.flush()}>
                <Check /> Save now
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onSelect={() => setConfirmDelete(true)}
              >
                <Trash2 /> Delete note
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {state.status === "conflict" && (
        <div
          role="alert"
          className="mx-3 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[#fbb31566] bg-card/80 px-4 py-3 text-sm sm:mx-5"
        >
          <AlertTriangle className="size-4 shrink-0" style={{ color: "#fbb315" }} />
          <p className="min-w-0 flex-1">
            This note was changed on another device. Choose which version to keep.
          </p>
          <Button size="sm" variant="outline" onClick={() => autosave.resolveConflict("theirs")}>
            Use the other version
          </Button>
          <Button size="sm" onClick={() => autosave.resolveConflict("mine")}>
            Keep my version
          </Button>
        </div>
      )}
      {state.status === "missing" && (
        <div
          role="alert"
          className="mx-3 mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-sm sm:mx-5"
        >
          <p className="min-w-0 flex-1">
            This note was deleted elsewhere. Your text is still here.
          </p>
          <Button
            size="sm"
            onClick={() =>
              void onSaveAsNew({ title: draft.title, content: draft.content, folder: draft.folder })
            }
          >
            Save as a new note
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pb-16 pt-6 sm:px-8 sm:pt-8">
          <input
            value={draft.title}
            onChange={(event) => update({ title: event.target.value })}
            maxLength={NOTE_LIMITS.title}
            readOnly={readOnly}
            placeholder="Untitled note"
            aria-label="Note title"
            className="w-full bg-transparent text-2xl font-semibold tracking-[-0.03em] outline-none placeholder:text-muted-foreground/60 sm:text-3xl"
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Created {format(Date.parse(note.createdAt), "MMM d, yyyy")}
            <span aria-hidden="true"> · </span>
            Updated {format(Date.parse(state.lastSavedAt ?? note.updatedAt), "MMM d, yyyy, HH:mm")}
          </p>
          <span className="mt-1 sm:hidden">
            <SaveIndicator
              status={state.status}
              lastSavedAt={state.lastSavedAt}
              onRetry={autosave.retry}
            />
          </span>

          <div className="sticky top-0 z-10 -mx-2 mt-5 flex items-center gap-1 rounded-xl border bg-elevated/90 px-1.5 py-1 backdrop-blur">
            <div
              role="toolbar"
              aria-label="Formatting"
              className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
            >
              {TOOLBAR.map(({ kind, label, shortcut, icon: Icon }) => (
                <Button
                  key={kind}
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={label}
                  title={shortcut ? `${label} (${shortcut})` : label}
                  disabled={readOnly}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => format_(kind)}
                >
                  <Icon className="size-4" />
                </Button>
              ))}
            </div>
            <div
              className="ml-auto flex shrink-0 rounded-lg bg-background/60 p-0.5"
              role="group"
              aria-label="Editor mode"
            >
              {(["write", "preview"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                  className={cn(
                    "flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    mode === value
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {value === "write" ? <PenLine className="size-3" /> : <Eye className="size-3" />}
                  <span className="sr-only sm:not-sr-only">
                    {value === "write" ? "Write" : "Preview"}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {mode === "write" ? (
            <textarea
              ref={textareaRef}
              value={draft.content}
              onChange={(event) => update({ content: event.target.value })}
              onKeyDown={onKeyDown}
              readOnly={readOnly}
              maxLength={NOTE_LIMITS.content}
              placeholder="Start writing… Use the toolbar or Markdown for headings, lists and checklists."
              aria-label="Note content"
              className="mt-4 min-h-[55vh] w-full flex-1 resize-none bg-transparent text-[15px] leading-7 outline-none placeholder:text-muted-foreground/60"
            />
          ) : (
            <div
              className="mt-4 min-h-[55vh] cursor-text text-[15px] leading-7"
              onDoubleClick={() => !readOnly && setMode("write")}
            >
              {draft.content.trim() ? (
                <MessageResponse className="[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:border-l-primary/50 [&_blockquote]:pl-4 [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-3 [&_pre]:overflow-x-auto [&_pre]:text-[13px] [&_ul]:list-disc [&_ul]:pl-5">
                  {draft.content}
                </MessageResponse>
              ) : (
                <p className="text-muted-foreground">Nothing to preview yet.</p>
              )}
            </div>
          )}
          <p className="mt-6 text-right text-[11px] text-muted-foreground">
            {characters.toLocaleString("en-US")} / {NOTE_LIMITS.content.toLocaleString("en-US")}{" "}
            characters
          </p>
        </div>
      </div>

      {aiAction && (
        <NoteAiDialog
          action={aiAction}
          title={draft.title}
          content={draft.content}
          runAi={runAi}
          onClose={() => setAiAction(null)}
          onReplace={(text) => applyAi(text, "Note updated")}
          onAppend={(text) =>
            applyAi(`${draft.content.trimEnd()}\n\n${text}`.trimStart(), "Tasks added to the note")
          }
          onPrepend={(text) =>
            applyAi(`${text}\n\n${draft.content}`.trimEnd(), "Summary added to the top")
          }
          onSaveAsNew={(title, text) => onSaveAsNew({ title, content: text, folder: draft.folder })}
        />
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this note?</AlertDialogTitle>
            <AlertDialogDescription>
              “{draft.title.trim() || "Untitled note"}” will be permanently deleted from all your
              devices.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void remove();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? "Deleting…" : "Delete note"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
