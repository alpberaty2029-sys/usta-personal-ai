import { useEffect, useRef, useState } from "react";
import { Check, Copy, FilePlus2, Loader2, RotateCcw, Sparkles, Square } from "lucide-react";

import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NOTE_AI_ACTIONS, type NoteAiAction } from "@/lib/notes";

/** Streams an AI action for a note and resolves with the full text. */
export type NoteAiRunner = (
  request: { action: NoteAiAction; title: string; content: string },
  onDelta: (text: string) => void,
  signal: AbortSignal,
) => Promise<string>;

interface NoteAiDialogProps {
  action: NoteAiAction;
  title: string;
  content: string;
  runAi: NoteAiRunner;
  onClose: () => void;
  onReplace: (text: string) => void;
  onAppend: (text: string) => void;
  onPrepend: (text: string) => void;
  onSaveAsNew: (title: string, text: string) => Promise<void> | void;
}

const NEW_NOTE_TITLE: Record<NoteAiAction, string> = {
  summarize: "Summary",
  improve: "Improved",
  tasks: "Tasks",
  explain: "Explanation",
};

export function NoteAiDialog(props: NoteAiDialogProps) {
  const definition = NOTE_AI_ACTIONS.find((action) => action.id === props.action)!;
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"running" | "done" | "stopped" | "error">("running");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const controllerRef = useRef<AbortController | null>(null);
  const { runAi, action, title, content } = props;

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setText("");
    setError(null);
    setStatus("running");
    runAi(
      { action, title, content },
      (delta) => setText((current) => current + delta),
      controller.signal,
    )
      .then((full) => {
        if (controller.signal.aborted) return;
        setText(full);
        setStatus(full.trim() ? "done" : "error");
        if (!full.trim()) setError("The AI returned an empty answer. Try again.");
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setStatus("error");
        setError(caught instanceof Error ? caught.message : "Something went wrong. Try again.");
      });
    return () => controller.abort();
    // Run once per attempt with the note as it was when the action was chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const stop = () => {
    controllerRef.current?.abort();
    setStatus("stopped");
  };

  const finish = (apply: () => void) => {
    apply();
    props.onClose();
  };

  const usable = (status === "done" || status === "stopped") && text.trim().length > 0;
  const noTasks = action === "tasks" && /^no tasks found/i.test(text.trim());
  const newTitle = `${NEW_NOTE_TITLE[action]}: ${title.trim() || "Untitled note"}`.slice(0, 200);

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" /> {definition.name}
          </DialogTitle>
          <DialogDescription>
            {status === "running" ? "Usta is working on your note…" : definition.description}
          </DialogDescription>
        </DialogHeader>
        <div
          className="mt-4 min-h-32 flex-1 overflow-y-auto rounded-xl border bg-background/60 p-4 text-sm leading-6"
          aria-live="polite"
        >
          {text ? (
            <MessageResponse
              isAnimating={status === "running"}
              className="[&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
            >
              {text}
            </MessageResponse>
          ) : status === "running" ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Thinking…
            </p>
          ) : null}
          {error && (
            <p role="alert" className="mt-2 text-destructive">
              {error}
            </p>
          )}
          {status === "stopped" && <p className="mt-2 text-xs text-muted-foreground">Stopped.</p>}
        </div>
        <DialogFooter className="mt-4 flex-wrap gap-2 sm:justify-between">
          <div className="flex gap-2">
            {status === "running" ? (
              <Button variant="outline" size="sm" onClick={stop}>
                <Square className="size-3 fill-current" /> Stop
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setAttempt((value) => value + 1)}>
                <RotateCcw className="size-3.5" /> Try again
              </Button>
            )}
            {usable && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigator.clipboard.writeText(text).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  });
                }}
              >
                {copied ? (
                  <Check className="size-3.5 text-primary" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {copied ? "Copied" : "Copy"}
              </Button>
            )}
          </div>
          {usable && !noTasks && (
            <div className="flex flex-wrap gap-2">
              {action !== "improve" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void Promise.resolve(props.onSaveAsNew(newTitle, text)).then(props.onClose);
                  }}
                >
                  <FilePlus2 className="size-3.5" /> Save as new note
                </Button>
              )}
              {action === "improve" && (
                <Button size="sm" onClick={() => finish(() => props.onReplace(text))}>
                  Replace note
                </Button>
              )}
              {action === "summarize" && (
                <Button size="sm" onClick={() => finish(() => props.onPrepend(text))}>
                  Add to top of note
                </Button>
              )}
              {action === "tasks" && (
                <Button size="sm" onClick={() => finish(() => props.onAppend(text))}>
                  Add to note
                </Button>
              )}
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
