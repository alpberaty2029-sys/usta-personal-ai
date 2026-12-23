import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import {
  isMissingTableError,
  MEMORY_COLUMNS,
  MEMORY_LIMITS,
  memoryFromRow,
  parseExtractedMemories,
  shouldExtractMemory,
  type Memory,
  type MemoryRow,
} from "@/lib/memory";
import { parseResponseUsage } from "@/lib/usage";

/** A small, inexpensive model is enough to pick out durable facts. */
const MEMORY_MODEL = "gpt-4o-mini";

const requestSchema = z.object({
  userMessage: z.string().trim().min(1).max(8_000),
  assistantMessage: z.string().max(8_000).default(""),
  conversationId: z.string().uuid().optional(),
});

const EXTRACTION_INSTRUCTIONS = `You maintain the long-term memory of a personal AI assistant.
From the latest exchange, extract durable facts about the USER that will help in future conversations: who they are (name, city, work, studies, languages), lasting preferences, ongoing projects and goals, names of important people, and routines.
Rules:
- Only save what the user stated or clearly confirmed about themselves. Never save general knowledge, facts about the assistant, or one-off requests.
- Skip temporary details (today's plans, a single task, moods) unless the user explicitly asks you to remember them.
- If the user explicitly asks you to remember something, save it.
- Never save passwords, keys, codes, card, bank or ID numbers, or exact home addresses.
- Do not save health, religion, sexuality, political views or other sensitive personal data unless the user explicitly asks you to remember that specific fact.
- Write each memory as one short, self-contained sentence about the user, in the language the user wrote in.
- Do not repeat anything already listed in the existing memories.
- Return at most 3 memories. Most exchanges contain nothing worth saving; then return an empty list.`;

const RESPONSE_FORMAT = {
  type: "json_schema",
  name: "memories",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["memories"],
    properties: {
      memories: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["content", "category"],
          properties: {
            content: { type: "string" },
            category: { type: "string", enum: ["profile", "preference", "project", "other"] },
          },
        },
      },
    },
  },
} as const;

function outputText(response: unknown): string {
  const output = (response as { output?: { content?: { type?: string; text?: string }[] }[] })
    .output;
  return (output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((part) => part.type === "output_text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}

export const Route = createFileRoute("/api/memory")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { requireOwner, jsonError } = await import("@/lib/owner-access.server");
        const { getOpenAIKey, openAIErrorResponse, openAIUnavailable, openAIUnreachable } =
          await import("@/lib/openai.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;
        const { supabase, userId } = result.access;

        let input: z.infer<typeof requestSchema>;
        try {
          input = requestSchema.parse(await request.json());
        } catch {
          return jsonError("The memory request was invalid.", 400);
        }

        const reply = (body: { available: boolean; saved: Memory[] }) =>
          Response.json(body, { headers: { "Cache-Control": "no-store" } });

        // Skip the model call entirely when the message cannot contain personal facts.
        if (!shouldExtractMemory(input.userMessage)) return reply({ available: true, saved: [] });

        const { data: existingRows, error: listError } = await supabase
          .from("memories")
          .select("content")
          .order("updated_at", { ascending: false })
          .limit(MEMORY_LIMITS.maxStored);
        if (isMissingTableError(listError)) return reply({ available: false, saved: [] });
        if (listError) return jsonError("Could not read your memories.", 502);
        const existing = existingRows as { content: string }[];
        if (existing.length >= MEMORY_LIMITS.maxStored)
          return reply({ available: true, saved: [] });

        const apiKey = getOpenAIKey();
        if (!apiKey) return openAIUnavailable();

        let upstream: Response;
        try {
          upstream = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: MEMORY_MODEL,
              instructions: EXTRACTION_INSTRUCTIONS,
              input: [
                {
                  role: "user",
                  content: [
                    "Existing memories:",
                    existing.length
                      ? existing.map((memory) => `- ${memory.content}`).join("\n")
                      : "(none)",
                    "",
                    "Latest exchange:",
                    `USER: ${input.userMessage}`,
                    `ASSISTANT: ${input.assistantMessage.slice(0, 2_000)}`,
                  ].join("\n"),
                },
              ],
              text: { format: RESPONSE_FORMAT },
              temperature: 0,
              max_output_tokens: 300,
              store: false,
            }),
          });
        } catch {
          return openAIUnreachable();
        }
        if (!upstream.ok) return openAIErrorResponse(upstream.status);

        const answer: unknown = await upstream.json().catch(() => null);
        const usage = parseResponseUsage((answer as { usage?: unknown } | null)?.usage);
        const { recordUsage } = await import("@/lib/usage-recorder.server");
        await recordUsage(supabase, userId, {
          feature: "memory",
          model: MEMORY_MODEL,
          status: usage ? "completed" : "unreported",
          conversationId: input.conversationId,
          usage,
        });
        const memories = parseExtractedMemories(outputText(answer), existing);
        if (!memories.length) return reply({ available: true, saved: [] });

        const { data: saved, error: insertError } = await supabase
          .from("memories")
          .insert(memories.map((memory) => ({ ...memory, user_id: userId, source: "auto" })))
          .select(MEMORY_COLUMNS);
        if (insertError) return jsonError("Could not save new memories.", 502);
        return reply({ available: true, saved: (saved as MemoryRow[]).map(memoryFromRow) });
      },
    },
  },
});
