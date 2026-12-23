import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { NotesContext, type NotesContextValue } from "@/components/usta/notes/notes-context";
import { NotesListPane, type FolderFilter } from "@/components/usta/notes/notes-list-pane";
import { createFolder, createNote, deleteFolder, renameFolder } from "@/lib/notes.functions";
import { allFolders } from "@/lib/notes";
import { notesListQueryOptions } from "@/lib/queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_workspace/notes")({
  head: () => ({
    meta: [
      { title: "Notes — Usta Personal AI" },
      { name: "description", content: "Your private notes, synced across your devices." },
      { property: "og:title", content: "Notes — Usta Personal AI" },
      { property: "og:description", content: "Private notes with AI help." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: NotesLayout,
});

function useDebounced(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function NotesLayout() {
  const params = useParams({ strict: false });
  const activeNoteId = typeof params.noteId === "string" ? params.noteId : null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FolderFilter>({ kind: "all" });
  const [creating, setCreating] = useState(false);
  const search = useDebounced(query.trim(), 250);
  const list = useQuery(notesListQueryOptions(search));
  const createFn = useServerFn(createNote);
  const createFolderFn = useServerFn(createFolder);
  const renameFolderFn = useServerFn(renameFolder);
  const deleteFolderFn = useServerFn(deleteFolder);

  const refreshList = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["notes"] });
  }, [queryClient]);

  const folders = useMemo(
    () =>
      allFolders(
        list.data?.customFolders ?? [],
        (list.data?.notes ?? []).map((note) => note.folder),
      ),
    [list.data],
  );

  const create = useCallback(
    async (draft?: { title?: string; content?: string; folder?: string }) => {
      setCreating(true);
      try {
        const folder = draft?.folder ?? (filter.kind === "folder" ? filter.name : undefined);
        const note = await createFn({
          data: {
            ...(folder ? { folder } : {}),
            ...(draft?.title ? { title: draft.title } : {}),
            ...(draft?.content ? { content: draft.content } : {}),
          },
        });
        refreshList();
        await navigate({ to: "/notes/$noteId", params: { noteId: note.id } });
        if (draft?.content) toast.success("Saved as a new note");
      } catch (error) {
        toast.error(errorMessage(error, "Could not create a note."));
      } finally {
        setCreating(false);
      }
    },
    [createFn, filter, navigate, refreshList],
  );

  const context = useMemo<NotesContextValue>(
    () => ({ folders, createNote: create, refreshList, creating }),
    [folders, create, refreshList, creating],
  );

  return (
    <NotesContext.Provider value={context}>
      <div className="flex min-h-0 flex-1">
        <NotesListPane
          className={cn(
            "w-full border-r border-border/60 lg:w-80 lg:shrink-0 xl:w-[22rem]",
            activeNoteId ? "hidden lg:flex" : "flex",
          )}
          notes={list.data?.notes}
          customFolders={list.data?.customFolders ?? []}
          available={list.data?.available ?? true}
          loading={list.isLoading}
          error={list.isError ? errorMessage(list.error, "Please try again.") : null}
          searching={list.isFetching && !list.isLoading}
          query={query}
          onQueryChange={setQuery}
          filter={filter}
          onFilterChange={setFilter}
          activeNoteId={activeNoteId}
          creating={creating}
          onCreate={() => void create()}
          onRetry={() => void list.refetch()}
          onCreateFolder={async (name) => {
            await createFolderFn({ data: name });
            refreshList();
            setFilter({ kind: "folder", name });
            toast.success(`Folder “${name}” created`);
          }}
          onRenameFolder={async (from, to) => {
            await renameFolderFn({ data: { from, to } });
            refreshList();
            void queryClient.invalidateQueries({ queryKey: ["note"] });
            setFilter({ kind: "folder", name: to });
            toast.success("Folder renamed");
          }}
          onDeleteFolder={async (name) => {
            await deleteFolderFn({ data: name });
            refreshList();
            void queryClient.invalidateQueries({ queryKey: ["note"] });
            setFilter({ kind: "all" });
            toast.success("Folder deleted. Its notes moved to Personal.");
          }}
        />
        <div className={cn("min-w-0 flex-1 flex-col", activeNoteId ? "flex" : "hidden lg:flex")}>
          <Outlet />
        </div>
      </div>
    </NotesContext.Provider>
  );
}
