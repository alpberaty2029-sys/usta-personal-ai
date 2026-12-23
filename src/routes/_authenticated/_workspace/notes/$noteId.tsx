import { useCallback } from "react";
import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { AlertCircle, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { NoteEditor } from "@/components/usta/notes/note-editor";
import type { NoteAiRunner } from "@/components/usta/notes/note-ai-dialog";
import { useNotesContext } from "@/components/usta/notes/notes-context";
import { Button } from "@/components/ui/button";
import { useSettings } from "@/hooks/use-settings";
import { streamText } from "@/lib/api-client";
import type { NoteDraft, SaveOutcome } from "@/lib/autosave";
import { deleteNote, updateNote } from "@/lib/notes.functions";
import { noteQueryOptions } from "@/lib/queries";

export const Route = createFileRoute("/_authenticated/_workspace/notes/$noteId")({
  // Always load the latest version when opening a note, so edits from other devices show up.
  loader: ({ context, params }) => context.queryClient.fetchQuery(noteQueryOptions(params.noteId)),
  component: NoteRoute,
  errorComponent: NoteError,
});

function NoteError({ error }: { error: unknown }) {
  const router = useRouter();
  return (
    <div className="flex flex-1 items-center justify-center px-6">
      <div role="alert" className="max-w-sm text-center">
        <AlertCircle className="mx-auto mb-4 size-7 text-muted-foreground" />
        <h2 className="text-lg font-semibold">This note couldn't be opened</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {error instanceof Error ? error.message : "Please try again."}
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <Button variant="outline" onClick={() => void router.invalidate()}>
            <RotateCcw className="size-3.5" /> Try again
          </Button>
          <Button asChild>
            <Link to="/notes">Back to notes</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function NoteRoute() {
  const { noteId } = Route.useParams();
  const { data: note } = useSuspenseQuery(noteQueryOptions(noteId));
  const { folders, createNote, refreshList } = useNotesContext();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const updateFn = useServerFn(updateNote);
  const deleteFn = useServerFn(deleteNote);

  const save = useCallback(
    async (draft: NoteDraft, version: string): Promise<SaveOutcome> => {
      const result = await updateFn({ data: { id: noteId, ...draft, expectedUpdatedAt: version } });
      if (result.status === "missing") return { status: "missing" };
      if (result.status === "conflict") {
        const { title, content, folder, pinned } = result.note;
        return {
          status: "conflict",
          version: result.note.updatedAt,
          remote: { title, content, folder, pinned },
        };
      }
      queryClient.setQueryData(noteQueryOptions(noteId).queryKey, result.note);
      return { status: "saved", version: result.note.updatedAt, savedAt: result.note.updatedAt };
    },
    [noteId, queryClient, updateFn],
  );

  // Uses the model selected in chat, with the same settings.
  const runAi = useCallback<NoteAiRunner>(
    (request, onDelta, signal) =>
      streamText("/api/note-ai", { ...request, model: settings.model }, onDelta, signal),
    [settings.model],
  );

  if (!note) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="max-w-sm text-center">
          <AlertCircle className="mx-auto mb-4 size-7 text-muted-foreground" />
          <h2 className="text-lg font-semibold">Note not found</h2>
          <p className="mt-2 text-sm text-muted-foreground">It may have been deleted.</p>
          <Button className="mt-5" asChild>
            <Link to="/notes">Back to notes</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <NoteEditor
      key={note.id}
      note={note}
      folders={folders}
      save={save}
      onSaved={refreshList}
      runAi={runAi}
      onSaveAsNew={(draft) => createNote(draft)}
      onDelete={async () => {
        try {
          await deleteFn({ data: noteId });
          queryClient.removeQueries({ queryKey: noteQueryOptions(noteId).queryKey });
          refreshList();
          toast.success("Note deleted");
          await navigate({ to: "/notes" });
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Could not delete this note.");
        }
      }}
    />
  );
}
