import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns";
import {
  DatabaseZap,
  FolderPlus,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  allFolders,
  displayTitle,
  isBuiltInFolder,
  normalizeFolderName,
  type NoteSummary,
} from "@/lib/notes";
import { cn } from "@/lib/utils";

export type FolderFilter = { kind: "all" } | { kind: "pinned" } | { kind: "folder"; name: string };

interface NotesListPaneProps {
  notes: NoteSummary[] | undefined;
  customFolders: string[];
  available: boolean;
  loading: boolean;
  error: string | null;
  searching: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  filter: FolderFilter;
  onFilterChange: (filter: FolderFilter) => void;
  activeNoteId: string | null;
  creating: boolean;
  onCreate: () => void;
  onRetry: () => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (from: string, to: string) => Promise<void>;
  onDeleteFolder: (name: string) => Promise<void>;
  className?: string;
}

function relative(date: string): string {
  const time = Date.parse(date);
  if (Number.isNaN(time)) return "";
  return Date.now() - time < 60_000 ? "just now" : `${formatDistanceToNowStrict(time)} ago`;
}

type FolderDialog =
  { mode: "create" } | { mode: "rename"; name: string } | { mode: "delete"; name: string };

export function NotesListPane(props: NotesListPaneProps) {
  const { notes, filter, onFilterChange } = props;
  const [dialog, setDialog] = useState<FolderDialog | null>(null);
  const [folderName, setFolderName] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const folders = useMemo(
    () =>
      allFolders(
        props.customFolders,
        (notes ?? []).map((note) => note.folder),
      ),
    [props.customFolders, notes],
  );
  const visible = useMemo(() => {
    const list = notes ?? [];
    if (filter.kind === "pinned") return list.filter((note) => note.pinned);
    if (filter.kind === "folder") return list.filter((note) => note.folder === filter.name);
    return list;
  }, [notes, filter]);
  const pinned = visible.filter((note) => note.pinned);
  const others = visible.filter((note) => !note.pinned);

  useEffect(() => {
    setFolderName(dialog?.mode === "rename" ? dialog.name : "");
    setDialogError(null);
  }, [dialog]);

  const submitFolder = async (event: FormEvent) => {
    event.preventDefault();
    if (!dialog) return;
    setBusy(true);
    setDialogError(null);
    try {
      if (dialog.mode === "delete") {
        await props.onDeleteFolder(dialog.name);
      } else {
        const name = normalizeFolderName(folderName);
        if (!name) throw new Error("Folder names must be 1–40 characters.");
        if (dialog.mode === "create") await props.onCreateFolder(name);
        else await props.onRenameFolder(dialog.name, name);
      }
      setDialog(null);
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const chip = (label: string, active: boolean, onClick: () => void, key?: string) => (
    <button
      key={key ?? label}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-primary/50 bg-primary/15 text-foreground"
          : "border-transparent bg-sidebar-accent/50 text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );

  const renderNote = (note: NoteSummary) => {
    const active = note.id === props.activeNoteId;
    return (
      <li key={note.id}>
        <Link
          to="/notes/$noteId"
          params={{ noteId: note.id }}
          preload="intent"
          aria-current={active ? "page" : undefined}
          className={cn(
            "block rounded-xl px-3 py-2.5 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
            active ? "bg-sidebar-accent" : "hover:bg-sidebar-accent/60",
          )}
        >
          <span className="flex items-center gap-1.5">
            {note.pinned && (
              <Pin className="size-3 shrink-0 fill-current text-primary" aria-label="Pinned" />
            )}
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[13px] font-medium",
                !note.title.trim() && "text-muted-foreground",
              )}
            >
              {displayTitle(note.title)}
            </span>
          </span>
          <span className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">
            {note.snippet || "No content yet"}
          </span>
          <span className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground/80">
            <span className="truncate">{note.folder}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{relative(note.updatedAt)}</span>
          </span>
        </Link>
      </li>
    );
  };

  let body: React.ReactNode;
  if (props.loading) {
    body = (
      <div className="space-y-3 px-3 pt-2" aria-label="Loading notes">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-16 rounded-xl" />
        ))}
      </div>
    );
  } else if (props.error) {
    body = (
      <div
        role="alert"
        className="mx-3 mt-2 rounded-xl border border-destructive/35 bg-destructive/10 p-4 text-sm"
      >
        <p className="font-medium">Notes couldn't be loaded</p>
        <p className="mt-1 text-xs text-muted-foreground">{props.error}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={props.onRetry}>
          <RotateCcw className="size-3.5" /> Try again
        </Button>
      </div>
    );
  } else if (!props.available) {
    body = (
      <div className="mx-3 mt-2 flex gap-3 rounded-xl border border-primary/25 bg-accent/40 p-4 text-sm">
        <DatabaseZap className="mt-0.5 size-4 shrink-0 text-primary" />
        <div>
          <p className="font-medium">Notes need a one-time database update</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Run <code>supabase/setup.sql</code> in Supabase. Chat and everything else keep working.
          </p>
        </div>
      </div>
    );
  } else if (!visible.length) {
    body = (
      <div className="px-6 py-12 text-center">
        <NotebookPen className="mx-auto size-6 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">
          {props.query
            ? "No notes match your search"
            : filter.kind === "all"
              ? "No notes yet"
              : "Nothing here yet"}
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {props.query
            ? "Try different words."
            : "Capture ideas, class notes and plans. They sync across your devices."}
        </p>
        {!props.query && (
          <Button size="sm" className="mt-4" onClick={props.onCreate} disabled={props.creating}>
            <Plus className="size-3.5" /> New note
          </Button>
        )}
      </div>
    );
  } else {
    body = (
      <div className={cn("px-2 pb-4 transition-opacity", props.searching && "opacity-60")}>
        {pinned.length > 0 && filter.kind !== "pinned" && (
          <>
            <h2 className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Pinned
            </h2>
            <ul className="space-y-0.5">{pinned.map(renderNote)}</ul>
            <h2 className="px-3 pb-1 pt-4 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Recently updated
            </h2>
          </>
        )}
        <ul className="space-y-0.5">
          {(filter.kind === "pinned" ? pinned : others).map(renderNote)}
        </ul>
      </div>
    );
  }

  const customSelected =
    filter.kind === "folder" && !isBuiltInFolder(filter.name) ? filter.name : null;

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-sidebar/40", props.className)}>
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-5">
        <h1 className="text-lg font-semibold tracking-tight">Notes</h1>
        <Button
          size="sm"
          className="h-8 rounded-lg"
          onClick={props.onCreate}
          disabled={props.creating || !props.available}
          aria-label="New note"
        >
          <Plus className="size-3.5" /> New
        </Button>
      </div>
      <div className="px-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={props.query}
            onChange={(event) => props.onQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") props.onQueryChange("");
            }}
            placeholder="Search notes"
            aria-label="Search notes"
            className="h-9 border-transparent bg-sidebar-accent/60 pl-9 text-xs shadow-none placeholder:text-muted-foreground"
          />
        </div>
        <div
          className="-mx-3 mt-3 flex gap-1.5 overflow-x-auto px-3 pb-1"
          role="group"
          aria-label="Folders"
        >
          {chip("All", filter.kind === "all", () => onFilterChange({ kind: "all" }))}
          {chip("Pinned", filter.kind === "pinned", () => onFilterChange({ kind: "pinned" }))}
          {folders.map((name) =>
            chip(name, filter.kind === "folder" && filter.name === name, () =>
              onFilterChange({ kind: "folder", name }),
            ),
          )}
          <button
            type="button"
            onClick={() => setDialog({ mode: "create" })}
            disabled={!props.available}
            aria-label="New folder"
            className="flex shrink-0 items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            <FolderPlus className="size-3" /> Folder
          </button>
        </div>
        {customSelected && (
          <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="truncate">Custom folder</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Actions for folder ${customSelected}`}
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  onSelect={() => setDialog({ mode: "rename", name: customSelected })}
                >
                  <Pencil /> Rename folder
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setDialog({ mode: "delete", name: customSelected })}
                >
                  <Trash2 /> Delete folder
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">{body}</div>

      <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={(event) => void submitFolder(event)}>
            <DialogHeader>
              <DialogTitle>
                {dialog?.mode === "create"
                  ? "New folder"
                  : dialog?.mode === "rename"
                    ? "Rename folder"
                    : `Delete “${dialog?.mode === "delete" ? dialog.name : ""}”?`}
              </DialogTitle>
              <DialogDescription>
                {dialog?.mode === "delete"
                  ? "The folder is removed. Its notes are kept and moved to Personal."
                  : "Up to 40 characters."}
              </DialogDescription>
            </DialogHeader>
            {dialog?.mode !== "delete" && (
              <Input
                value={folderName}
                onChange={(event) => setFolderName(event.target.value)}
                maxLength={40}
                autoFocus
                className="my-5"
                aria-label="Folder name"
                placeholder="e.g. Thesis"
              />
            )}
            {dialogError && (
              <p role="alert" className="mb-3 text-xs text-destructive">
                {dialogError}
              </p>
            )}
            <DialogFooter className={dialog?.mode === "delete" ? "mt-4" : undefined}>
              <Button type="button" variant="ghost" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={dialog?.mode === "delete" ? "destructive" : "default"}
                disabled={busy || (dialog?.mode !== "delete" && !folderName.trim())}
              >
                {dialog?.mode === "delete"
                  ? "Delete folder"
                  : dialog?.mode === "rename"
                    ? "Rename"
                    : "Create folder"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
