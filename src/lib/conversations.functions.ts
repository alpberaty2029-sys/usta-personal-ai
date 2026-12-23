import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireUstaOwner } from "@/lib/owner-auth-middleware";
import {
  conversationTitle,
  decodeMessageContent,
  type ChatMessage,
  type Conversation,
} from "@/lib/chat-types";

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

const idSchema = z.string().uuid();

function toMessage(row: {
  id: string;
  role: string;
  content: string;
  created_at: string;
}): ChatMessage {
  const { text, attachments } = decodeMessageContent(row.content);
  return {
    id: row.id,
    role: row.role === "assistant" ? "assistant" : "user",
    parts: [{ type: "text", text }],
    createdAt: row.created_at,
    ...(attachments.length ? { attachments } : {}),
  };
}

export interface ConversationSearchResult {
  id: string;
  title: string;
  snippet: string;
  updatedAt: string;
}

/** A short excerpt around the first match, for search results. */
export function searchSnippet(content: string, query: string, radius = 60): string {
  const text = decodeMessageContent(content).text.replace(/\s+/g, " ").trim();
  const index = text.toLocaleLowerCase("tr").indexOf(query.toLocaleLowerCase("tr"));
  if (index === -1) return text.slice(0, radius * 2);
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + query.length + radius);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

export const listConversations = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .handler(async ({ context }): Promise<ConversationSummary[]> => {
    const { data, error } = await context.supabase
      .from("conversations")
      .select("id, title, created_at, updated_at")
      .order("updated_at", { ascending: false })
      .limit(200);
    if (error) throw new Error("Could not load your conversations.");
    return data.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  });

export const getConversation = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .inputValidator(idSchema)
  .handler(async ({ data: id, context }): Promise<Conversation | null> => {
    const [
      { data: conversation, error: conversationError },
      { data: messages, error: messagesError },
    ] = await Promise.all([
      context.supabase
        .from("conversations")
        .select("id, title, created_at, updated_at")
        .eq("id", id)
        .maybeSingle(),
      context.supabase
        .from("messages")
        .select("id, role, content, created_at")
        .eq("conversation_id", id)
        .order("created_at", { ascending: true })
        .range(0, 999),
    ]);

    if (conversationError || messagesError) throw new Error("Could not load this conversation.");
    if (!conversation) return null;
    return {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.created_at,
      updatedAt: conversation.updated_at,
      messages: messages.map(toMessage),
    };
  });

export const createConversation = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .handler(async ({ context }): Promise<ConversationSummary> => {
    const { data, error } = await context.supabase
      .from("conversations")
      .insert({ user_id: context.userId })
      .select("id, title, created_at, updated_at")
      .single();
    if (error) throw new Error("Could not create a conversation.");
    return {
      id: data.id,
      title: data.title,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  });

export const renameConversation = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(z.object({ id: idSchema, title: z.string().trim().min(1).max(80) }))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase
      .from("conversations")
      .update({ title: data.title, updated_at: new Date().toISOString() })
      .eq("id", data.id);
    if (error) throw new Error("Could not rename this conversation.");
    return { ok: true };
  });

export const deleteConversation = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(idSchema)
  .handler(async ({ data: id, context }) => {
    const { error } = await context.supabase.from("conversations").delete().eq("id", id);
    if (error) throw new Error("Could not delete this conversation.");
    return { ok: true };
  });

export const appendMessage = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(
    z.object({
      conversationId: idSchema,
      role: z.enum(["user", "assistant"]),
      content: z.string().min(1).max(32_000),
    }),
  )
  .handler(async ({ data, context }): Promise<ChatMessage> => {
    const { data: saved, error } = await context.supabase
      .from("messages")
      .insert({
        conversation_id: data.conversationId,
        user_id: context.userId,
        role: data.role,
        content: data.content,
      })
      .select("id, role, content, created_at")
      .single();
    if (error) throw new Error("Could not save this message. Please try again.");

    const update =
      data.role === "user"
        ? context.supabase
            .from("conversations")
            .update({
              title: conversationTitle(data.content),
              updated_at: new Date().toISOString(),
            })
            .eq("id", data.conversationId)
            .eq("title", "New conversation")
        : context.supabase
            .from("conversations")
            .update({ updated_at: new Date().toISOString() })
            .eq("id", data.conversationId);

    const { error: touchError } = await update;
    if (touchError)
      console.error("Message saved, but conversation metadata was not updated", touchError);
    return toMessage(saved);
  });

export const searchConversations = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .inputValidator(z.string().trim().min(2).max(100))
  .handler(async ({ data: query, context }): Promise<ConversationSearchResult[]> => {
    const pattern = `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    const { data: matches, error } = await context.supabase
      .from("messages")
      .select("conversation_id, content, created_at")
      .ilike("content", pattern)
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) throw new Error("Search is unavailable right now.");

    const firstMatch = new Map<string, string>();
    for (const match of matches) {
      if (!firstMatch.has(match.conversation_id)) {
        firstMatch.set(match.conversation_id, match.content);
      }
    }
    if (!firstMatch.size) return [];

    const { data: conversations, error: conversationError } = await context.supabase
      .from("conversations")
      .select("id, title, updated_at")
      .in("id", [...firstMatch.keys()].slice(0, 20));
    if (conversationError) throw new Error("Search is unavailable right now.");

    return conversations
      .map((conversation) => ({
        id: conversation.id,
        title: conversation.title,
        snippet: searchSnippet(firstMatch.get(conversation.id) ?? "", query),
        updatedAt: conversation.updated_at,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
