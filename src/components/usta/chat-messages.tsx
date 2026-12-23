import { useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  ImageIcon,
  RotateCcw,
  Square,
  Volume2,
} from "lucide-react";

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageAction,
  MessageActions,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { UstaMark } from "@/components/usta/usta-mark";
import { Button } from "@/components/ui/button";
import {
  textFromMessage,
  type AttachmentMeta,
  type ChatMessage,
  type ChatStatus,
} from "@/lib/chat-types";

interface ChatMessagesProps {
  messages: ChatMessage[];
  draft: ChatMessage | null;
  status: ChatStatus;
  error: string | null;
  onRetry: () => void;
  onSuggestion: (text: string) => void;
  /** Read a reply aloud; hidden when not provided. */
  onSpeak?: (message: ChatMessage) => void;
  speakingId?: string | null;
}

const suggestions = [
  { title: "Plan with clarity", prompt: "Help me plan my week around three important goals." },
  {
    title: "Explain something",
    prompt:
      "Explain a difficult topic to me in simple terms. Start with how neural networks learn.",
  },
  {
    title: "Write better code",
    prompt: "Show me how to write a TypeScript function that safely parses JSON, with examples.",
  },
];

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return "Working late?";
  if (hour < 12) return "Good morning.";
  if (hour < 18) return "Good afternoon.";
  return "Good evening.";
}

function MessageAttachments({ files }: { files: AttachmentMeta[] }) {
  return (
    <div className="flex max-w-[85%] flex-wrap items-start justify-end gap-2 self-end sm:max-w-[75%]">
      {files.map((file, index) =>
        file.previewUrl ? (
          <img
            key={`${file.name}-${index}`}
            src={file.previewUrl}
            alt={file.name}
            className="max-h-48 max-w-[14rem] rounded-2xl border object-cover"
          />
        ) : (
          <span
            key={`${file.name}-${index}`}
            className="inline-flex max-w-[14rem] items-center gap-2 rounded-xl border bg-card/60 px-3 py-2 text-xs text-muted-foreground"
            title={file.name}
          >
            {file.kind === "image" ? (
              <ImageIcon className="size-3.5 shrink-0" />
            ) : (
              <FileText className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{file.name}</span>
          </span>
        ),
      )}
    </div>
  );
}

export function ChatMessages({
  messages,
  draft,
  status,
  error,
  onRetry,
  onSuggestion,
  onSpeak,
  speakingId,
}: ChatMessagesProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const visibleMessages = draft ? [...messages, draft] : messages;
  const isEmpty = visibleMessages.length === 0;

  const copyMessage = async (message: ChatMessage) => {
    await navigator.clipboard.writeText(textFromMessage(message));
    setCopiedId(message.id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <Conversation className="min-h-0 flex-1">
      <ConversationContent className="mx-auto w-full max-w-3xl gap-8 px-4 pb-10 pt-8 sm:px-6 sm:pt-12">
        {isEmpty ? (
          <div className="flex min-h-[52vh] flex-col items-center justify-center py-8 text-center">
            <div className="animate-fade-up">
              <UstaMark className="mx-auto mb-6 size-16 shadow-glow" />
              <p className="text-sm font-medium text-primary/90">{greeting()}</p>
              <h1 className="mt-1 text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
                Where should we start?
              </h1>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground sm:text-[15px]">
                Ask a question, share a photo or document, or talk it through by voice.
              </p>
            </div>
            <div className="mt-10 grid w-full gap-2.5 sm:grid-cols-3">
              {suggestions.map((suggestion, index) => (
                <button
                  key={suggestion.title}
                  type="button"
                  onClick={() => onSuggestion(suggestion.prompt)}
                  className="group animate-fade-up rounded-2xl border bg-card/50 p-4 text-left transition-colors hover:border-primary/35 hover:bg-card"
                  style={{ animationDelay: `${index * 70}ms` }}
                >
                  <span className="flex items-center justify-between text-sm font-medium">
                    {suggestion.title}
                    <ArrowUpRight className="size-3.5 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary" />
                  </span>
                  <span className="mt-2 line-clamp-2 text-xs leading-5 text-muted-foreground">
                    {suggestion.prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          visibleMessages.map((message) => {
            const text = textFromMessage(message);
            const isDraft = message.id === draft?.id;
            return (
              <Message key={message.id} from={message.role} className="max-w-full animate-fade-up">
                {message.role === "user" && message.attachments?.length ? (
                  <MessageAttachments files={message.attachments} />
                ) : null}
                {message.role === "assistant" && (
                  <div className="mb-1 flex items-center gap-2">
                    <UstaMark className="size-7" />
                    <span className="text-xs font-semibold tracking-wide text-muted-foreground">
                      USTA PERSONAL AI
                    </span>
                  </div>
                )}
                {(message.role !== "user" || text) && (
                  <MessageContent
                    className={
                      message.role === "user"
                        ? "max-w-[85%] rounded-2xl group-[.is-user]:bg-chat-user group-[.is-user]:text-chat-user-foreground sm:max-w-[75%]"
                        : "w-full text-[15px] leading-7"
                    }
                  >
                    {message.role === "user" ? (
                      text ? (
                        <p className="whitespace-pre-wrap break-words text-[15px] leading-6">
                          {text}
                        </p>
                      ) : null
                    ) : (
                      <>
                        {text ? (
                          <MessageResponse
                            isAnimating={isDraft && status === "streaming"}
                            className="[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-primary/50 [&_blockquote]:pl-4 [&_code]:font-mono [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-3 [&_pre]:overflow-x-auto [&_pre]:text-[13px] [&_pre]:leading-6 [&_ul]:list-disc [&_ul]:pl-5"
                          >
                            {text}
                          </MessageResponse>
                        ) : (
                          <Shimmer className="text-sm font-medium">
                            Usta Personal AI is thinking…
                          </Shimmer>
                        )}
                        {isDraft && status === "streaming" && !text && null}
                      </>
                    )}
                  </MessageContent>
                )}
                {message.role === "assistant" && text && !isDraft && (
                  <MessageActions className="mt-1">
                    <MessageAction
                      tooltip={copiedId === message.id ? "Copied" : "Copy response"}
                      label="Copy response"
                      onClick={() => void copyMessage(message)}
                      className="size-7 text-muted-foreground"
                    >
                      {copiedId === message.id ? (
                        <Check className="size-3.5 text-primary" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </MessageAction>
                    {onSpeak && (
                      <MessageAction
                        tooltip={speakingId === message.id ? "Stop reading" : "Read aloud"}
                        label={speakingId === message.id ? "Stop reading" : "Read aloud"}
                        onClick={() => onSpeak(message)}
                        className="size-7 text-muted-foreground"
                      >
                        {speakingId === message.id ? (
                          <Square className="size-3 fill-current text-primary" />
                        ) : (
                          <Volume2 className="size-3.5" />
                        )}
                      </MessageAction>
                    )}
                  </MessageActions>
                )}
              </Message>
            );
          })
        )}

        {status === "submitted" && !draft && (
          <div className="flex items-center gap-3">
            <UstaMark className="size-7" />
            <Shimmer className="text-sm font-medium">Usta Personal AI is thinking…</Shimmer>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/35 bg-destructive/10 p-4 text-sm"
          >
            <p className="font-medium text-foreground">The response didn’t finish</p>
            <p className="mt-1 leading-6 text-muted-foreground">{error}</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
              <RotateCcw className="size-3.5" /> Try again
            </Button>
          </div>
        )}
      </ConversationContent>
      <ConversationScrollButton className="bottom-5 bg-elevated" />
    </Conversation>
  );
}
