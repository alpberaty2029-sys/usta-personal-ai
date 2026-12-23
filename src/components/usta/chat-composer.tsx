import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  AudioLines,
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Sparkles,
  Square,
  X,
} from "lucide-react";

import {
  PromptInput,
  PromptInputButton,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputProvider,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  usePromptInputAttachments,
  usePromptInputController,
} from "@/components/ai-elements/prompt-input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PERSONALITY_OPTIONS, type PersonalityId } from "@/lib/assistant-prompt";
import {
  ACCEPTED_FILE_TYPES,
  attachmentKind,
  ATTACHMENT_LIMITS,
  prepareAttachment,
} from "@/lib/attachments";
import {
  MODEL_OPTIONS,
  VOICE_LANGUAGES,
  type ChatAttachment,
  type ChatStatus,
  type ModelId,
  type VoiceLanguage,
} from "@/lib/chat-types";
import { useVoiceDictation } from "@/hooks/use-voice-dictation";
import { cn } from "@/lib/utils";

interface ChatComposerProps {
  threadId: string;
  status: ChatStatus;
  model: ModelId;
  personality?: PersonalityId;
  voiceLanguage?: VoiceLanguage;
  onSend: (text: string, attachments?: ChatAttachment[]) => void;
  onStop: () => void;
  onModelChange?: (model: ModelId) => void;
  onPersonalityChange?: (personality: PersonalityId) => void;
  onVoiceLanguageChange?: (language: VoiceLanguage) => void;
  /** Opens the hands-free voice conversation. Hidden when not provided. */
  onVoiceMode?: () => void;
}

const draftKey = (threadId: string) => `usta.draft.${threadId}`;

function readDraft(threadId: string): string {
  try {
    return window.sessionStorage.getItem(draftKey(threadId)) ?? "";
  } catch {
    return "";
  }
}

function ComposerForm({
  threadId,
  status,
  model,
  personality,
  voiceLanguage,
  onSend,
  onStop,
  onModelChange,
  onPersonalityChange,
  onVoiceLanguageChange,
  onVoiceMode,
}: ChatComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const controller = usePromptInputController();
  const attachments = usePromptInputAttachments();
  const [speechLanguage, setSpeechLanguage] = useState<string>(voiceLanguage ?? "tr-TR");
  const [fileError, setFileError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [sharpImages, setSharpImages] = useState<Set<string>>(new Set());
  const voice = useVoiceDictation(controller.textInput.setInput);
  const busy = status === "submitted" || status === "streaming";
  const modelName = MODEL_OPTIONS.find((option) => option.id === model)?.name ?? model;
  const personalityName = PERSONALITY_OPTIONS.find((option) => option.id === personality)?.name;
  const hasFiles = attachments.files.length > 0;
  const text = controller.textInput.value;

  useEffect(() => {
    if (voiceLanguage) setSpeechLanguage(voiceLanguage);
  }, [voiceLanguage]);

  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true });
  }, [threadId, status]);

  // Keep an unsent draft for each conversation during this browser session.
  useEffect(() => {
    try {
      if (text) window.sessionStorage.setItem(draftKey(threadId), text);
      else window.sessionStorage.removeItem(draftKey(threadId));
    } catch {
      // Drafts are a convenience; ignore unavailable storage.
    }
  }, [text, threadId]);

  const toggleSharp = (id: string) =>
    setSharpImages((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="shrink-0 bg-gradient-to-t from-background via-background to-background/0 px-3 pb-3 pt-2 sm:px-6 sm:pb-5">
      <div className="mx-auto w-full max-w-3xl">
        <PromptInput
          accept={ACCEPTED_FILE_TYPES}
          maxFiles={ATTACHMENT_LIMITS.maxFiles}
          maxFileSize={ATTACHMENT_LIMITS.maxFileBytes}
          className="composer-shell [&_[data-slot=input-group]]:rounded-[1.35rem] [&_[data-slot=input-group]]:border-border [&_[data-slot=input-group]]:bg-elevated [&_[data-slot=input-group]]:shadow-composer [&_[data-slot=input-group]]:transition-[box-shadow,border-color] [&_[data-slot=input-group]]:duration-300"
          onError={({ code }) => {
            setFileError(
              code === "max_file_size"
                ? "Choose a file smaller than 10 MB."
                : code === "max_files"
                  ? "Attach up to 4 files at a time. Remove one to add another."
                  : "Choose an image (JPEG, PNG, WebP, GIF), a PDF, or a text file (TXT, MD, CSV, JSON).",
            );
          }}
          onSubmit={async ({ text: message, files }) => {
            const trimmed = message.trim();
            if ((!trimmed && !files.length) || busy || voice.recording || preparing) return;
            const ids = attachments.files.map((file) => file.id);
            let prepared: ChatAttachment[] = [];
            if (files.length) {
              setPreparing(true);
              try {
                prepared = await Promise.all(
                  files.map((file, index) =>
                    prepareAttachment(file, {
                      detail: sharpImages.has(ids[index] ?? "") ? "high" : "low",
                    }),
                  ),
                );
              } catch (error) {
                setFileError(
                  error instanceof Error ? error.message : "A file could not be read. Try again.",
                );
                throw error;
              } finally {
                setPreparing(false);
              }
            }
            setFileError(null);
            setSharpImages(new Set());
            if (prepared.length) onSend(trimmed, prepared);
            else onSend(trimmed);
          }}
        >
          {hasFiles && (
            <PromptInputHeader className="flex-wrap gap-2 px-3 pt-3">
              {attachments.files.map((file) => {
                const kind = attachmentKind(file.mediaType);
                const name = file.filename ?? (kind === "image" ? "Selected image" : "File");
                if (kind === "image") {
                  const sharp = sharpImages.has(file.id);
                  return (
                    <div
                      key={file.id}
                      className="group/file relative size-16 shrink-0 overflow-hidden rounded-xl border bg-sidebar animate-in fade-in zoom-in-95 duration-200"
                    >
                      <img
                        src={file.url}
                        alt={name}
                        width={64}
                        height={64}
                        className="size-full object-cover"
                      />
                      <button
                        type="button"
                        aria-label="Remove image"
                        title="Remove image"
                        disabled={busy || preparing}
                        onClick={() => {
                          attachments.remove(file.id);
                          setFileError(null);
                        }}
                        className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm transition-colors hover:bg-background disabled:opacity-50"
                      >
                        <X className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-pressed={sharp}
                        aria-label={sharp ? "Use standard image detail" : "Use high image detail"}
                        title={
                          sharp
                            ? "High detail: better for small text, costs more"
                            : "Standard detail: lowest cost. Tap for high detail"
                        }
                        disabled={busy || preparing}
                        onClick={() => toggleSharp(file.id)}
                        className={cn(
                          "absolute bottom-1 left-1 rounded-md px-1 py-px text-[9px] font-bold tracking-wide shadow-sm transition-colors",
                          sharp
                            ? "bg-primary text-primary-foreground"
                            : "bg-background/85 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        HD
                      </button>
                    </div>
                  );
                }
                return (
                  <div
                    key={file.id}
                    className="relative flex h-16 w-52 shrink-0 items-center gap-3 rounded-xl border bg-sidebar py-2 pl-3 pr-9 animate-in fade-in zoom-in-95 duration-200"
                  >
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                      <FileText className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium" title={name}>
                        {name}
                      </p>
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                        {kind === "pdf" ? "PDF document" : "Text file"}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      title="Remove file"
                      disabled={busy || preparing}
                      onClick={() => {
                        attachments.remove(file.id);
                        setFileError(null);
                      }}
                      className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:opacity-50"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                );
              })}
            </PromptInputHeader>
          )}
          <PromptInputTextarea
            ref={textareaRef}
            placeholder={hasFiles ? "Ask about your files…" : "Message Usta Personal AI…"}
            aria-label="Message Usta Personal AI"
            className="min-h-[64px] px-4 py-4 text-[15px] leading-6 placeholder:text-muted-foreground"
            disabled={busy}
            readOnly={voice.recording}
          />
          <PromptInputFooter className="gap-2 px-2.5 pb-2.5">
            <PromptInputTools className="min-w-0 gap-1">
              <PromptInputButton
                aria-label="Attach files"
                title="Attach images, PDFs or text files (up to 4, 10 MB each)"
                disabled={busy || voice.recording || preparing}
                className="size-9 rounded-xl text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setFileError(null);
                  attachments.openFileDialog();
                }}
              >
                <Paperclip className="size-4" />
              </PromptInputButton>
              {onModelChange || onPersonalityChange ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
                    aria-label="Model and personality"
                  >
                    <span className="size-1.5 shrink-0 rounded-full bg-primary" />
                    <span className="truncate">{modelName}</span>
                    {personalityName && (
                      <span className="hidden truncate text-muted-foreground/70 sm:inline">
                        · {personalityName}
                      </span>
                    )}
                    <ChevronDown className="size-3 shrink-0" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-64">
                    {onModelChange && (
                      <>
                        <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">
                          Model
                        </DropdownMenuLabel>
                        {MODEL_OPTIONS.map((option) => (
                          <DropdownMenuItem
                            key={option.id}
                            onSelect={() => onModelChange(option.id)}
                            className="items-start gap-2"
                          >
                            <Check
                              className={cn(
                                "mt-0.5 size-3.5",
                                option.id === model ? "opacity-100" : "opacity-0",
                              )}
                            />
                            <span>
                              <span className="block text-sm font-medium">{option.name}</span>
                              <span className="block text-xs text-muted-foreground">
                                {option.description}
                              </span>
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </>
                    )}
                    {onModelChange && onPersonalityChange && <DropdownMenuSeparator />}
                    {onPersonalityChange && (
                      <>
                        <DropdownMenuLabel className="text-[11px] uppercase tracking-wider text-muted-foreground">
                          Personality
                        </DropdownMenuLabel>
                        {PERSONALITY_OPTIONS.map((option) => (
                          <DropdownMenuItem
                            key={option.id}
                            onSelect={() => onPersonalityChange(option.id)}
                            className="gap-2"
                          >
                            <Check
                              className={cn(
                                "size-3.5",
                                option.id === personality ? "opacity-100" : "opacity-0",
                              )}
                            />
                            <span className="text-sm">{option.name}</span>
                          </DropdownMenuItem>
                        ))}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <div className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground">
                  <span className="size-1.5 rounded-full bg-primary" />
                  {modelName}
                </div>
              )}
            </PromptInputTools>
            <div className="flex shrink-0 items-center gap-1">
              <select
                aria-label="Dictation language"
                value={speechLanguage}
                onChange={(event) => {
                  setSpeechLanguage(event.target.value);
                  onVoiceLanguageChange?.(event.target.value as VoiceLanguage);
                }}
                disabled={busy || voice.recording}
                className="h-8 cursor-pointer rounded-lg bg-transparent px-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              >
                {VOICE_LANGUAGES.map((language) => (
                  <option key={language.id} value={language.id}>
                    {language.short}
                  </option>
                ))}
              </select>
              <PromptInputButton
                aria-label={voice.recording ? "Stop recording" : "Start voice input"}
                aria-pressed={voice.recording}
                title={
                  voice.supported
                    ? "Dictate into the message box"
                    : "Voice input is unavailable in this browser"
                }
                disabled={busy}
                className={cn(
                  "size-9 rounded-xl",
                  voice.recording
                    ? "bg-primary/15 text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() =>
                  voice.recording
                    ? voice.stop()
                    : voice.start(speechLanguage, controller.textInput.value)
                }
              >
                {voice.recording ? (
                  <Square className="size-3.5 fill-current" />
                ) : (
                  <Mic className="size-4" />
                )}
              </PromptInputButton>
              {onVoiceMode && !text.trim() && !hasFiles && !busy ? (
                <PromptInputButton
                  aria-label="Start voice conversation"
                  title="Talk with Usta Personal AI"
                  disabled={voice.recording}
                  className="size-9 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                  onClick={onVoiceMode}
                >
                  <AudioLines className="size-4" />
                </PromptInputButton>
              ) : (
                <PromptInputSubmit
                  status={status === "idle" || status === "error" ? "ready" : status}
                  onStop={onStop}
                  disabled={
                    preparing ||
                    voice.recording ||
                    (!busy && !controller.textInput.value.trim() && !hasFiles)
                  }
                  className="size-9 rounded-xl"
                  aria-label={busy ? "Stop generating" : "Send message"}
                >
                  {preparing ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : busy ? undefined : (
                    <ArrowUp className="size-4" />
                  )}
                </PromptInputSubmit>
              )}
            </div>
          </PromptInputFooter>
        </PromptInput>
        <p
          role={voice.error || fileError ? "alert" : "status"}
          className="mt-2 min-h-4 text-center text-[11px] leading-4 text-muted-foreground"
        >
          {fileError ??
            voice.error ??
            (voice.recording ? (
              "Listening… Stop recording to edit your text. Nothing is sent automatically."
            ) : (
              <span className="inline-flex items-center gap-1">
                <Sparkles className="size-3 text-primary/80" />
                Usta Personal AI can make mistakes. Check important information.
              </span>
            ))}
        </p>
      </div>
    </div>
  );
}

export function ChatComposer(props: ChatComposerProps) {
  return (
    <PromptInputProvider
      initialInput={typeof window === "undefined" ? "" : readDraft(props.threadId)}
    >
      <ComposerForm {...props} />
    </PromptInputProvider>
  );
}
