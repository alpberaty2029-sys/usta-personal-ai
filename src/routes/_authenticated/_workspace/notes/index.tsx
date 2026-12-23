import { createFileRoute } from "@tanstack/react-router";
import { NotebookPen, Plus } from "lucide-react";

import { useNotesContext } from "@/components/usta/notes/notes-context";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/_workspace/notes/")({
  component: NotesIndex,
});

function NotesIndex() {
  const { createNote, creating } = useNotesContext();
  return (
    <div className="dot-grid flex flex-1 items-center justify-center px-6">
      <div className="max-w-sm text-center animate-fade-up">
        <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
          <NotebookPen className="size-5" />
        </div>
        <h2 className="mt-5 text-xl font-semibold tracking-[-0.03em]">Select a note</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Pick a note from the list, or start a new one. Changes save automatically.
        </p>
        <Button className="mt-6 rounded-xl" disabled={creating} onClick={() => void createNote()}>
          <Plus className="size-4" /> New note
        </Button>
      </div>
    </div>
  );
}
