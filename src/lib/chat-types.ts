import { DEFAULT_PERSONALITY, type PersonalityId } from "./assistant-prompt";

export const MODEL_OPTIONS = [
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    description: "Fast and capable for everyday conversations",
  },
  {
    id: "gpt-4o-mini",
    name: "GPT-4o mini",
    description: "A compact general-purpose alternative",
  },
] as const;

export type ModelId = (typeof MODEL_OPTIONS)[number]["id"];

/** Models that reason before answering: they take a reasoning effort and no temperature. */
export const REASONING_MODELS: readonly string[] = ["gpt-6.2-sol"];

export function isReasoningModel(model: string): boolean {
  return REASONING_MODELS.includes(model);
}

export const VOICE_LANGUAGES = [
  { id: "tr-TR", short: "TR", name: "Türkçe" },
  { id: "en-US", short: "EN", name: "English" },
] as const;

export type VoiceLanguage = (typeof VOICE_LANGUAGES)[number]["id"];

export const OPENAI_VOICES = ["alloy", "ash", "coral", "nova", "sage", "shimmer", "verse"] as const;
export type OpenAIVoice = (typeof OPENAI_VOICES)[number];

export type VoiceEngine = "browser" | "openai";

export interface UstaSettings {
  model: ModelId;
  personality: PersonalityId;
  /** The user's own custom instructions; the base assistant prompt is added by the server. */
  instructions: string;
  temperature: number;
  autoMemory: boolean;
  voiceLanguage: VoiceLanguage;
  voiceEngine: VoiceEngine;
  openaiVoice: OpenAIVoice;
  speechRate: number;
  /** Monthly token budget for warnings only; null means no limit. Never blocks requests. */
  monthlyTokenBudget: number | null;
}

export const DEFAULT_SETTINGS: UstaSettings = {
  model: "gpt-6.2-sol",
  personality: DEFAULT_PERSONALITY,
  instructions: "",
  temperature: 0.7,
  autoMemory: true,
  voiceLanguage: "tr-TR",
  voiceEngine: "browser",
  openaiVoice: "nova",
  speechRate: 1,
  monthlyTokenBudget: null,
};

export type TextPart = { type: "text"; text: string };
export type ChatRole = "user" | "assistant";

export interface ChatImageAttachment {
  dataUrl: string;
}

export type AttachmentKind = "image" | "pdf" | "text";

/** A file prepared for one request. Its contents are never saved. */
export interface ChatAttachment {
  kind: AttachmentKind;
  name: string;
  /** Data URL for images and PDFs. */
  dataUrl?: string;
  /** Extracted text for plain-text documents. */
  text?: string;
  /** Image detail level; "low" is the cheapest. */
  detail?: "low" | "high";
}

/** What history keeps about an attachment: only its name and kind. */
export interface AttachmentMeta {
  name: string;
  kind: AttachmentKind;
  /** In-memory preview for this browser session only (never persisted). */
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  parts: TextPart[];
  createdAt: string;
  attachments?: AttachmentMeta[];
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export type ChatStatus = "idle" | "submitted" | "streaming" | "error";

export function textFromMessage(message: ChatMessage): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
}

export function createTextMessage(role: ChatRole, text: string): ChatMessage {
  return {
    id: crypto.randomUUID(),
    role,
    parts: [{ type: "text", text }],
    createdAt: new Date().toISOString(),
  };
}

export function conversationTitle(content: string): string {
  const { text, attachments } = decodeMessageContent(content);
  const singleLine = (text.trim() || attachments[0]?.name || "").replace(/\s+/g, " ").trim();
  if (!singleLine) return "New conversation";
  return singleLine.length > 42 ? `${singleLine.slice(0, 42).trimEnd()}…` : singleLine;
}

export function isModelId(value: string): value is ModelId {
  return MODEL_OPTIONS.some((model) => model.id === value);
}

const ATTACHMENT_MARKER = /^<!--usta:files (\[.*?\])-->\n?/s;

/** Store attachment names (never contents) with a message so history can show them. */
export function encodeMessageContent(text: string, attachments: AttachmentMeta[] = []): string {
  if (!attachments.length) return text;
  const meta = attachments.map(({ name, kind }) => ({ name: name.slice(0, 120), kind }));
  return `<!--usta:files ${JSON.stringify(meta)}-->\n${text}`;
}

export function decodeMessageContent(content: string): {
  text: string;
  attachments: AttachmentMeta[];
} {
  const match = ATTACHMENT_MARKER.exec(content);
  if (!match) return { text: content, attachments: [] };
  try {
    const parsed = JSON.parse(match[1] ?? "[]") as unknown;
    const attachments = Array.isArray(parsed)
      ? parsed.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const { name, kind } = item as { name?: unknown; kind?: unknown };
          return typeof name === "string" && (kind === "image" || kind === "pdf" || kind === "text")
            ? [{ name, kind } as AttachmentMeta]
            : [];
        })
      : [];
    return { text: content.slice(match[0].length), attachments };
  } catch {
    return { text: content.slice(match[0].length), attachments: [] };
  }
}

const KIND_LABEL: Record<AttachmentKind, string> = {
  image: "image",
  pdf: "PDF",
  text: "text file",
};

/** The text the model sees for a past message, noting files that are no longer available. */
export function contentForModel(message: ChatMessage): string {
  const text = textFromMessage(message);
  if (!message.attachments?.length) return text;
  const files = message.attachments
    .map((file) => `${file.name} (${KIND_LABEL[file.kind]})`)
    .join(", ");
  return `${text}\n\n[The user attached: ${files}. The file contents are not retained after the reply.]`;
}

export const CONTEXT_LIMITS = { maxMessages: 60, maxChars: 120_000 } as const;

/**
 * Keep the most recent messages that fit the request limits, so long conversations keep working.
 * The latest message is always kept.
 */
export function selectContextMessages<T extends { content: string }>(
  messages: T[],
  limits: { maxMessages: number; maxChars: number } = CONTEXT_LIMITS,
): T[] {
  const selected: T[] = [];
  let chars = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (selected.length >= limits.maxMessages) break;
    if (selected.length > 0 && chars + message.content.length > limits.maxChars) break;
    chars += message.content.length;
    selected.unshift(message);
  }
  return selected;
}
