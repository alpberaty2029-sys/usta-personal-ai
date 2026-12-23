import { useCallback, useEffect, useRef, useState } from "react";

import {
  AutosaveController,
  type AutosaveState,
  type NoteDraft,
  type SaveOutcome,
} from "@/lib/autosave";
import type { Note } from "@/lib/notes";

export interface NoteAutosave {
  draft: NoteDraft;
  state: AutosaveState;
  update: (next: Partial<NoteDraft>, options?: { immediate?: boolean }) => void;
  flush: () => Promise<void>;
  retry: () => void;
  resolveConflict: (keep: "mine" | "theirs") => void;
}

/**
 * Autosave for one note. `save` receives the draft and the version it was based on; the
 * server only applies it if the note was not changed elsewhere in the meantime.
 */
export function useNoteAutosave(
  note: Note,
  save: (draft: NoteDraft, version: string) => Promise<SaveOutcome>,
  onSaved?: () => void,
): NoteAutosave {
  const initial: NoteDraft = {
    title: note.title,
    content: note.content,
    folder: note.folder,
    pinned: note.pinned,
  };
  const [draft, setDraft] = useState<NoteDraft>(initial);
  const [state, setState] = useState<AutosaveState>({
    status: "saved",
    lastSavedAt: note.updatedAt,
    remote: null,
  });
  const saveRef = useRef(save);
  saveRef.current = save;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const controllerRef = useRef<AutosaveController | null>(null);

  if (!controllerRef.current) {
    controllerRef.current = new AutosaveController(initial, note.updatedAt, {
      save: (value, version) => saveRef.current(value, version),
      onState: (next) => {
        setState((current) => ({ ...next, lastSavedAt: next.lastSavedAt ?? current.lastSavedAt }));
        if (next.status === "saved") onSavedRef.current?.();
        if (next.status === "saved" && next.remote === null) {
          setDraft(controllerRef.current?.current ?? initial);
        }
      },
    });
  }

  useEffect(() => {
    const controller = controllerRef.current!;
    // Warn before closing the tab with unsaved changes, and save when the tab is hidden.
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (controller.hasUnsavedChanges) {
        void controller.flush();
        event.preventDefault();
      }
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") void controller.flush();
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("visibilitychange", hidden);
      // Leaving the note: save what's pending, then stop.
      void controller.flush().finally(() => controller.dispose());
    };
  }, []);

  const update = useCallback((next: Partial<NoteDraft>, options?: { immediate?: boolean }) => {
    setDraft((current) => ({ ...current, ...next }));
    controllerRef.current?.update(next, options);
  }, []);

  return {
    draft,
    state,
    update,
    flush: useCallback(() => controllerRef.current!.flush(), []),
    retry: useCallback(() => controllerRef.current?.retry(), []),
    resolveConflict: useCallback((keep: "mine" | "theirs") => {
      controllerRef.current?.resolveConflict(keep);
      setDraft(controllerRef.current!.current);
    }, []),
  };
}
