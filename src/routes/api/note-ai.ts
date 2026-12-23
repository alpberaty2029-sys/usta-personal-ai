import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { isReasoningModel, MODEL_OPTIONS } from "@/lib/chat-types";
import {
  NOTE_AI_ACTIONS,
  NOTE_LIMITS,
  noteAiInput,
  noteAiInstructions,
  type NoteAiAction,
} from "@/lib/notes";
import {
  responseOutcome,
  SSEPayloadParser,
  translateOpenAIEvent,
  type ResponseOutcome,
} from "@/lib/openai-stream";
import type { UsageStatus } from "@/lib/usage";

const requestSchema = z.object({
  action: z.enum(NOTE_AI_ACTIONS.map((action) => action.id) as [NoteAiAction, ...NoteAiAction[]]),
  title: z.string().max(NOTE_LIMITS.title).default(""),
  content: z.string().trim().min(1).max(NOTE_LIMITS.content),
  // The owner's selected model, exactly as in chat.
  model: z.enum(MODEL_OPTIONS.map((model) => model.id) as [string, ...string[]]),
});

/**
 * AI actions on a note (summarize, improve, extract tasks, explain). Owner-only, streamed with
 * the same browser contract as chat, using the selected model and its settings.
 */
export const Route = createFileRoute("/api/note-ai")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { requireOwner, jsonError } = await import("@/lib/owner-access.server");
        const { getOpenAIKey, openAIErrorResponse, openAIUnavailable, openAIUnreachable } =
          await import("@/lib/openai.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;

        const apiKey = getOpenAIKey();
        if (!apiKey) return openAIUnavailable();

        let input: z.infer<typeof requestSchema>;
        try {
          input = requestSchema.parse(await request.json());
        } catch {
          return jsonError("This note can't be sent to AI. Add some text and try again.", 400);
        }

        let upstream: Response;
        try {
          upstream = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: input.model,
              instructions: noteAiInstructions(input.action),
              input: [{ role: "user", content: noteAiInput(input.title, input.content) }],
              ...(isReasoningModel(input.model)
                ? { reasoning: { effort: "medium" } }
                : { temperature: input.action === "improve" ? 0.4 : 0.3 }),
              store: false,
              stream: true,
            }),
          });
        } catch {
          return openAIUnreachable();
        }
        if (!upstream.ok || !upstream.body) return openAIErrorResponse(upstream.status);

        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const reader = upstream.body.getReader();
        const parser = new SSEPayloadParser();

        // Usage tracking, exactly once per request; it can never affect the reply.
        const { recordUsage } = await import("@/lib/usage-recorder.server");
        let outcome: ResponseOutcome | null = null;
        let recorded = false;
        let cancelled = false;
        const recordOnce = async (fallback: UsageStatus) => {
          if (recorded) return;
          recorded = true;
          await recordUsage(result.access.supabase, result.access.userId, {
            feature: "chat",
            model: input.model,
            status: outcome?.usage
              ? outcome.status
              : outcome
                ? "unreported"
                : cancelled
                  ? "cancelled"
                  : fallback,
            usage: outcome?.usage,
          });
        };

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (event: unknown) =>
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            try {
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                for (const payload of parser.push(decoder.decode(value, { stream: true }))) {
                  outcome = responseOutcome(payload) ?? outcome;
                  const event = translateOpenAIEvent(payload);
                  if (!event) continue;
                  if (event.type === "error") {
                    send({
                      type: "error",
                      error: "OpenAI stopped this response. Please try again.",
                    });
                    await recordOnce("failed");
                    controller.close();
                    return;
                  }
                  send(event);
                  if (event.type === "done") {
                    await recordOnce("unreported");
                    controller.close();
                    return;
                  }
                }
              }
              send({ type: "done" });
              await recordOnce("unreported");
              controller.close();
            } catch {
              await recordOnce("unreported");
              try {
                send({ type: "error", error: "The response was interrupted. Please try again." });
                controller.close();
              } catch {
                // The browser may already have cancelled the stream.
              }
            }
          },
          async cancel() {
            cancelled = true;
            await reader.cancel();
            await recordOnce("cancelled");
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            Connection: "keep-alive",
          },
        });
      },
    },
  },
});
