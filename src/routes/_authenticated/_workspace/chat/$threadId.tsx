import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useSuspenseQuery } from "@tanstack/react-query";
import { AlertCircle, AudioLines } from "lucide-react";
import { toast } from "sonner";

import { appendMessage } from "@/lib/conversations.functions";
import { deleteMemory } from "@/lib/memories.functions";
import { conversationQueryOptions } from "@/lib/queries";
import {
  contentForModel,
  createTextMessage,
  encodeMessageContent,
  selectContextMessages,
  textFromMessage,
  type AttachmentMeta,
  type ChatAttachment,
  type ChatMessage,
  type ChatStatus,
} from "@/lib/chat-types";
import { shouldExtractMemory } from "@/lib/memory";
import { SSEPayloadParser } from "@/lib/openai-stream";
import { authorizedFetch, extractMemories, getAccessToken } from "@/lib/api-client";
import { SpeechPlayer, unlockAudio } from "@/lib/speech-player";
import { SentenceChunker } from "@/lib/speech-text";
import { updateSettings, useSettings } from "@/hooks/use-settings";
import { ChatComposer } from "@/components/usta/chat-composer";
import { ChatMessages } from "@/components/usta/chat-messages";
import { BudgetBanner } from "@/components/usta/budget-banner";
import { useBudget } from "@/hooks/use-usage";
import { VoiceMode, type VoiceReplyHandlers } from "@/components/usta/voice-mode";
import { voiceModeSupported } from "@/lib/speech-recognition";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/_workspace/chat/$threadId")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(conversationQueryOptions(params.threadId)),
  head: () => ({
    meta: [
      { title: "Conversation — Usta Personal AI" },
      {
        name: "description",
        content: "Continue a private conversation with your personal AI assistant.",
      },
      { property: "og:title", content: "Conversation — Usta Personal AI" },
      { property: "og:description", content: "A private conversation with Usta Personal AI." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: ChatThreadRoute,
});

function ChatThreadRoute() {
  const { threadId } = Route.useParams();
  return <ChatThread key={threadId} threadId={threadId} />;
}

type ClientStreamEvent =
  { type: "delta"; text: string } | { type: "done" } | { type: "error"; error: string };

interface ResponseOptions {
  voice?: boolean;
  handlers?: VoiceReplyHandlers;
}

const FILE_ONLY_PROMPT = "Please look at the attached file(s) and tell me what is important.";

function ChatThread({ threadId }: { threadId: string }) {
  const { data: conversation } = useSuspenseQuery(conversationQueryOptions(threadId));
  const { queryClient } = Route.useRouteContext();
  const navigate = useNavigate();
  const append = useServerFn(appendMessage);
  const removeMemory = useServerFn(deleteMemory);
  const settings = useSettings();
  const budget = useBudget();
  const [localMessages, setLocalMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState<ChatMessage | null>(null);
  const [status, setStatus] = useState<ChatStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  // Image previews for this browser session only, keyed by saved message id.
  const [previews, setPreviews] = useState<Record<string, AttachmentMeta[]>>({});
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const lastFilesRef = useRef<{ messageId: string; attachments: ChatAttachment[] } | null>(null);
  const readerRef = useRef<SpeechPlayer | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      readerRef.current?.dispose();
    };
  }, []);

  const refreshConversation = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["conversation", threadId] }),
      queryClient.invalidateQueries({ queryKey: ["conversations"] }),
    ]);
  }, [queryClient, threadId]);

  const rememberFrom = useCallback(
    (userText: string, answer: string) => {
      if (!settings.autoMemory || !shouldExtractMemory(userText)) return;
      void extractMemories(userText, answer, threadId)
        .then((saved) => {
          if (!saved.length) return;
          void queryClient.invalidateQueries({ queryKey: ["memories"] });
          toast.success(saved.length === 1 ? "Memory updated" : `${saved.length} memories saved`, {
            description: saved.map((memory) => memory.content).join(" · "),
            action: {
              label: "Undo",
              onClick: () => {
                void Promise.all(saved.map((memory) => removeMemory({ data: memory.id }))).then(
                  () => queryClient.invalidateQueries({ queryKey: ["memories"] }),
                );
              },
            },
          });
        })
        .catch(() => undefined);
    },
    [queryClient, removeMemory, settings.autoMemory, threadId],
  );

  const completeResponse = useCallback(
    async (
      contextMessages: ChatMessage[],
      attachments: ChatAttachment[] = [],
      options: ResponseOptions = {},
    ) => {
      if (!contextMessages.length) return;
      const controller = new AbortController();
      abortRef.current = controller;
      let answer = "";
      const assistantDraft = createTextMessage("assistant", "");
      setDraft(assistantDraft);
      setStatus("submitted");
      setError(null);

      const finishLocal = () => {
        if (!mountedRef.current) return;
        setDraft(null);
        setLocalMessages([]);
      };

      const lastIndex = contextMessages.length - 1;
      const requestMessages = selectContextMessages(
        contextMessages.map((message, index) => {
          const content =
            index === lastIndex
              ? textFromMessage(message).trim() || FILE_ONLY_PROMPT
              : contentForModel(message).trim() || "(empty message)";
          return {
            role: message.role,
            content: content.slice(0, 32_000),
            ...(index === lastIndex && attachments.length ? { attachments } : {}),
          };
        }),
      );
      const lastUserText = textFromMessage(
        contextMessages[lastIndex] ?? createTextMessage("user", ""),
      );

      try {
        const response = await authorizedFetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: requestMessages,
            model: settings.model,
            personality: settings.personality,
            instructions: settings.instructions,
            temperature: settings.temperature,
            voice: Boolean(options.voice),
            conversationId: threadId,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) {
          const result = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(
            result?.error ?? "Usta Personal AI could not start a response. Please try again.",
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const parser = new SSEPayloadParser();
        let completed = false;

        while (!completed) {
          const { done, value } = await reader.read();
          if (done) break;
          const payloads = parser.push(decoder.decode(value, { stream: true }));
          for (const payload of payloads) {
            const event = JSON.parse(payload) as ClientStreamEvent;
            if (event.type === "error") throw new Error(event.error);
            if (event.type === "done") {
              completed = true;
              break;
            }
            if (event.type !== "delta" || typeof event.text !== "string") continue;
            answer += event.text;
            options.handlers?.onDelta(event.text);
            setStatus("streaming");
            setDraft((current) =>
              current ? { ...current, parts: [{ type: "text", text: answer }] } : current,
            );
          }
        }

        if (!answer.trim()) throw new Error("OpenAI returned an empty response. Please try again.");
        options.handlers?.onDone(answer);
        await append({ data: { conversationId: threadId, role: "assistant", content: answer } });
        await refreshConversation();
        finishLocal();
        if (mountedRef.current) setStatus("idle");
        rememberFrom(lastUserText, answer);
      } catch (caught) {
        const wasStopped = caught instanceof DOMException && caught.name === "AbortError";
        if (answer.trim()) {
          try {
            await append({
              data: { conversationId: threadId, role: "assistant", content: answer },
            });
            await refreshConversation();
          } catch (saveError) {
            console.error("Could not preserve the partial response", saveError);
          }
        }
        finishLocal();
        const message = wasStopped
          ? null
          : caught instanceof Error
            ? caught.message
            : "Something interrupted the response. Please try again.";
        if (message) options.handlers?.onError(message);
        if (mountedRef.current) {
          setStatus(wasStopped ? "idle" : "error");
          setError(message);
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        void queryClient.invalidateQueries({ queryKey: ["usage"] });
      }
    },
    [append, queryClient, refreshConversation, rememberFrom, settings, threadId],
  );

  const send = async (
    text: string,
    attachments: ChatAttachment[] = [],
    options: ResponseOptions = {},
  ) => {
    if (!conversation || status === "submitted" || status === "streaming") return;
    const files: AttachmentMeta[] = attachments.map((file) => ({
      name: file.name,
      kind: file.kind,
      ...(file.kind === "image" && file.dataUrl ? { previewUrl: file.dataUrl } : {}),
    }));
    const optimistic = {
      ...createTextMessage("user", text),
      ...(files.length ? { attachments: files } : {}),
    };
    setLocalMessages((current) => [...current, optimistic]);
    setStatus("submitted");
    setError(null);
    try {
      const savedUser = await append({
        data: {
          conversationId: threadId,
          role: "user",
          content: encodeMessageContent(text, files),
        },
      });
      if (files.length) {
        setPreviews((current) => ({ ...current, [savedUser.id]: files }));
        lastFilesRef.current = { messageId: savedUser.id, attachments };
      }
      await completeResponse([...conversation.messages, savedUser], attachments, options);
    } catch (caught) {
      if (!mountedRef.current) return;
      const message =
        caught instanceof Error
          ? caught.message
          : "Your message could not be sent. Please try again.";
      options.handlers?.onError(message);
      setStatus("error");
      setError(message);
    }
  };

  // Voice mode keeps its callbacks across renders, so route it through the latest `send`.
  const sendRef = useRef(send);
  sendRef.current = send;
  const sendVoice = useCallback((text: string, handlers: VoiceReplyHandlers) => {
    void sendRef.current(text, [], { voice: true, handlers });
  }, []);

  const retry = () => {
    const available = [...(conversation?.messages ?? []), ...localMessages];
    let lastUser = -1;
    for (let index = available.length - 1; index >= 0; index -= 1) {
      if (available[index]?.role === "user") {
        lastUser = index;
        break;
      }
    }
    if (lastUser < 0) return;
    const lastFiles = lastFilesRef.current;
    const files =
      lastFiles && lastFiles.messageId === available[lastUser]?.id ? lastFiles.attachments : [];
    void completeResponse(available.slice(0, lastUser + 1), files);
  };

  const speak = (message: ChatMessage) => {
    readerRef.current?.dispose();
    readerRef.current = null;
    if (speakingId === message.id) {
      setSpeakingId(null);
      return;
    }
    unlockAudio(settings.voiceEngine);
    const player = new SpeechPlayer({
      engine: settings.voiceEngine,
      language: settings.voiceLanguage,
      rate: settings.speechRate,
      openaiVoice: settings.openaiVoice,
      getToken: getAccessToken,
      onError: (notice) => toast.message(notice),
      onDrained: () => {
        if (readerRef.current === player) setSpeakingId(null);
      },
    });
    readerRef.current = player;
    setSpeakingId(message.id);
    const chunker = new SentenceChunker();
    for (const sentence of [...chunker.push(textFromMessage(message)), ...chunker.flush()]) {
      player.enqueue(sentence);
    }
    player.finish();
  };

  const openVoice = () => {
    if (!voiceModeSupported()) {
      toast.error(
        "Voice conversation isn't supported in this browser. Try Chrome, Edge or Safari.",
      );
      return;
    }
    // Unlock audio inside the tap so replies can be spoken on mobile browsers.
    unlockAudio(settings.voiceEngine);
    readerRef.current?.dispose();
    setSpeakingId(null);
    setVoiceOpen(true);
  };

  if (!conversation) {
    return (
      <div className="flex flex-1 items-center justify-center px-6">
        <div className="max-w-sm text-center animate-fade-up">
          <AlertCircle className="mx-auto mb-4 size-7 text-muted-foreground" />
          <h1 className="text-xl font-semibold">Conversation not found</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            It may have been deleted or belong to another account.
          </p>
          <Button className="mt-5" asChild>
            <Link to="/chat">Back to conversations</Link>
          </Button>
        </div>
      </div>
    );
  }

  const messages = [...conversation.messages, ...localMessages].map((message): ChatMessage => {
    const sessionFiles = previews[message.id];
    return sessionFiles ? { ...message, attachments: sessionFiles } : message;
  });

  return (
    <section
      className="relative flex min-h-0 flex-1 flex-col bg-background"
      aria-label={conversation.title}
    >
      <div className="hidden h-14 shrink-0 items-center justify-between gap-4 border-b border-border/60 px-6 lg:flex">
        <span className="w-24" />
        <h1 className="max-w-xl truncate text-xs font-medium text-muted-foreground">
          {conversation.title}
        </h1>
        <div className="flex w-24 justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 rounded-full text-xs text-muted-foreground hover:text-foreground"
            onClick={openVoice}
          >
            <AudioLines className="size-3.5" /> Voice
          </Button>
        </div>
      </div>
      <BudgetBanner budget={budget} />
      <ChatMessages
        messages={messages}
        draft={draft}
        status={status}
        error={error}
        onRetry={retry}
        onSuggestion={(text) => void send(text)}
        onSpeak={speak}
        speakingId={speakingId}
      />
      <ChatComposer
        threadId={threadId}
        status={status}
        model={settings.model}
        personality={settings.personality}
        voiceLanguage={settings.voiceLanguage}
        onSend={(text, attachments) => void send(text, attachments)}
        onStop={() => abortRef.current?.abort()}
        onModelChange={(model) => void updateSettings({ ...settings, model })}
        onPersonalityChange={(personality) => {
          void updateSettings({ ...settings, personality });
          toast.success("Personality updated", {
            description: "Usta will use this style in every conversation.",
            action: { label: "Customize", onClick: () => void navigate({ to: "/settings" }) },
          });
        }}
        onVoiceLanguageChange={(voiceLanguage) =>
          void updateSettings({ ...settings, voiceLanguage })
        }
        onVoiceMode={openVoice}
      />
      {voiceOpen && (
        <VoiceMode
          settings={settings}
          onClose={() => setVoiceOpen(false)}
          onLanguageChange={(voiceLanguage) => void updateSettings({ ...settings, voiceLanguage })}
          onUtterance={sendVoice}
          onInterrupt={() => abortRef.current?.abort()}
        />
      )}
    </section>
  );
}
