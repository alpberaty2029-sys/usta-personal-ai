import { supabase } from "@/integrations/supabase/client";
import type { Memory } from "@/lib/memory";
import { SSEPayloadParser } from "@/lib/openai-stream";

/** The signed-in user's access token, sent to the private server routes. */
export async function getAccessToken(): Promise<string | null> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

export async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await getAccessToken();
  if (!token) throw new Error("Your session has expired. Please sign in again.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(path, { ...init, headers });
}

/** Ask the server to remember durable facts from the latest exchange. */
export async function extractMemories(
  userMessage: string,
  assistantMessage: string,
  conversationId?: string,
): Promise<Memory[]> {
  const response = await authorizedFetch("/api/memory", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userMessage: userMessage.slice(0, 8_000),
      assistantMessage: assistantMessage.slice(0, 8_000),
      ...(conversationId ? { conversationId } : {}),
    }),
  });
  if (!response.ok) return [];
  const result = (await response.json()) as { saved?: Memory[] };
  return result.saved ?? [];
}

type StreamEvent =
  { type: "delta"; text: string } | { type: "done" } | { type: "error"; error: string };

/** POST to a streaming server route and collect the text, reporting each piece as it arrives. */
export async function streamText(
  path: string,
  body: unknown,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const response = await authorizedFetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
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
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const payload of parser.push(decoder.decode(value, { stream: true }))) {
      const event = JSON.parse(payload) as StreamEvent;
      if (event.type === "error") throw new Error(event.error);
      if (event.type === "done") return text;
      if (event.type === "delta" && typeof event.text === "string") {
        text += event.text;
        onDelta(event.text);
      }
    }
  }
  return text;
}
