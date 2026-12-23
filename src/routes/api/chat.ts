import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { buildInstructions, isPersonalityId, type PromptMemory } from "@/lib/assistant-prompt";
import { isReasoningModel, MODEL_OPTIONS } from "@/lib/chat-types";
import { selectRelevantMemories } from "@/lib/memory";
import {
  responseOutcome,
  SSEPayloadParser,
  translateOpenAIEvent,
  type ResponseOutcome,
} from "@/lib/openai-stream";
import type { UsageStatus } from "@/lib/usage";

const BASE64 = "[A-Za-z0-9+/]+={0,2}";
const imageDataUrlSchema = z
  .string()
  .max(5_600_000)
  .regex(new RegExp(`^data:image\\/(?:jpeg|png|webp|gif);base64,${BASE64}$`));
const pdfDataUrlSchema = z
  .string()
  .max(14_000_000)
  .regex(new RegExp(`^data:application\\/pdf;base64,${BASE64}$`));
const fileNameSchema = z.string().trim().min(1).max(160);

const attachmentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("image"),
    name: fileNameSchema,
    dataUrl: imageDataUrlSchema,
    detail: z.enum(["low", "high"]).optional(),
  }),
  z.object({ kind: z.literal("pdf"), name: fileNameSchema, dataUrl: pdfDataUrlSchema }),
  z.object({ kind: z.literal("text"), name: fileNameSchema, text: z.string().min(1).max(200_000) }),
]);

type Attachment = z.infer<typeof attachmentSchema>;

const MAX_ATTACHMENTS = 4;
const MAX_ATTACHMENT_CHARS = 20_000_000;

const requestSchema = z
  .object({
    messages: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string().min(1).max(32_000),
          // Earlier clients sent one image this way; still accepted.
          images: z
            .array(z.object({ dataUrl: imageDataUrlSchema }))
            .max(1)
            .optional(),
          attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).optional(),
        }),
      )
      .min(1)
      .max(80),
    model: z.enum(MODEL_OPTIONS.map((model) => model.id) as [string, ...string[]]),
    instructions: z.string().max(8_000),
    temperature: z.number().min(0).max(2),
    personality: z.string().optional(),
    voice: z.boolean().optional(),
    useMemory: z.boolean().optional(),
    // Used only to attribute token usage to a conversation on the dashboard.
    conversationId: z.string().uuid().optional(),
  })
  .superRefine((request, context) => {
    const fileMessageIndexes = request.messages.flatMap((message, index) =>
      message.images?.length || message.attachments?.length ? [index] : [],
    );
    if (
      fileMessageIndexes.length > 1 ||
      (fileMessageIndexes.length === 1 &&
        (fileMessageIndexes[0] !== request.messages.length - 1 ||
          request.messages.at(-1)?.role !== "user"))
    ) {
      context.addIssue({
        code: "custom",
        message: "Only the latest user message may have attachments.",
      });
    }
    const last = request.messages.at(-1);
    const files = [...(last?.attachments ?? []), ...(last?.images ?? [])];
    if (files.length > MAX_ATTACHMENTS) {
      context.addIssue({ code: "custom", message: "Too many attachments." });
    }
    const size = files.reduce(
      (total, file) =>
        total +
        ("dataUrl" in file ? file.dataUrl.length : 0) +
        ("text" in file ? file.text.length : 0),
      0,
    );
    if (size > MAX_ATTACHMENT_CHARS) {
      context.addIssue({ code: "custom", message: "Attachments are too large." });
    }
  });

type ChatRequest = z.infer<typeof requestSchema>;

function attachmentInput(file: Attachment) {
  if (file.kind === "image") {
    return { type: "input_image", image_url: file.dataUrl, detail: file.detail ?? "low" };
  }
  if (file.kind === "pdf") {
    return { type: "input_file", filename: file.name, file_data: file.dataUrl };
  }
  return {
    type: "input_text",
    text: `Contents of the attached file "${file.name}":\n\n${file.text}`,
  };
}

function toOpenAIInput(messages: ChatRequest["messages"]) {
  return messages.map((message) => {
    const files: Attachment[] = [
      ...(message.attachments ?? []),
      ...(message.images ?? []).map((image): Attachment => ({
        kind: "image",
        name: "image",
        dataUrl: image.dataUrl,
      })),
    ];
    return {
      role: message.role,
      content: files.length
        ? [{ type: "input_text", text: message.content }, ...files.map(attachmentInput)]
        : message.content,
    };
  });
}

/** Load the owner's memories through their own session; memory is optional, so errors are ignored. */
async function loadRelevantMemories(
  supabase: SupabaseClient,
  messages: ChatRequest["messages"],
): Promise<PromptMemory[]> {
  try {
    const { data, error } = await supabase
      .from("memories")
      .select("content, category, updated_at")
      .order("updated_at", { ascending: false })
      .limit(300);
    if (error || !data?.length) return [];
    const recentUserText = messages
      .filter((message) => message.role === "user")
      .slice(-2)
      .map((message) => message.content)
      .join("\n");
    const rows = data as { content: string; category: string; updated_at: string }[];
    return selectRelevantMemories(
      rows.map((row) => ({
        content: row.content,
        category: row.category,
        updatedAt: row.updated_at,
      })),
      recentUserText,
    );
  } catch {
    return [];
  }
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { requireOwner } = await import("@/lib/owner-access.server");
        const { getOpenAIKey } = await import("@/lib/openai.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;

        return Response.json(
          { configured: Boolean(getOpenAIKey()) },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
      POST: async ({ request }) => {
        const { requireOwner, jsonError } = await import("@/lib/owner-access.server");
        const { getOpenAIKey, openAIErrorResponse, openAIUnavailable, openAIUnreachable } =
          await import("@/lib/openai.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;

        const apiKey = getOpenAIKey();
        if (!apiKey) return openAIUnavailable();

        let input: ChatRequest;
        try {
          input = requestSchema.parse(await request.json());
        } catch {
          return jsonError("The chat request was invalid. Please try again.", 400);
        }

        const memories =
          input.useMemory === false
            ? []
            : await loadRelevantMemories(result.access.supabase, input.messages);
        const instructions = buildInstructions({
          personality: isPersonalityId(input.personality) ? input.personality : undefined,
          customInstructions: input.instructions,
          memories,
          voice: input.voice,
        });

        let upstream: Response;
        try {
          upstream = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: input.model,
              instructions,
              input: toOpenAIInput(input.messages),
              ...(isReasoningModel(input.model)
                ? { reasoning: { effort: "medium" } }
                : { temperature: input.temperature }),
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

        // Usage tracking: record this response exactly once, without affecting the reply.
        const { recordUsage } = await import("@/lib/usage-recorder.server");
        const files = [
          ...(input.messages.at(-1)?.attachments ?? []),
          ...(input.messages.at(-1)?.images ?? []).map(() => ({ kind: "image" as const })),
        ];
        let outcome: ResponseOutcome | null = null;
        let recorded = false;
        let cancelled = false;
        const recordOnce = async (fallback: UsageStatus) => {
          if (recorded) return;
          recorded = true;
          if (cancelled && !outcome) fallback = "cancelled";
          await recordUsage(result.access.supabase, result.access.userId, {
            feature: "chat",
            model: input.model,
            status: outcome?.usage ? outcome.status : outcome ? "unreported" : fallback,
            conversationId: input.conversationId,
            usage: outcome?.usage,
            imageCount: files.filter((file) => file.kind === "image").length,
            highDetailImageCount: files.filter(
              (file) => file.kind === "image" && "detail" in file && file.detail === "high",
            ).length,
            pdfCount: files.filter((file) => file.kind === "pdf").length,
            textFileCount: files.filter((file) => file.kind === "text").length,
          });
        };

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const send = (event: unknown) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
            };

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
                send({
                  type: "error",
                  error: "The response stream was interrupted. Please try again.",
                });
                controller.close();
              } catch {
                // The browser may already have cancelled the stream.
              }
            }
          },
          async cancel() {
            cancelled = true;
            await reader.cancel();
            // Stopped before OpenAI reported usage: count the request, tokens unknown.
            await recordOnce("cancelled");
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache, no-store",
            Connection: "keep-alive",
            "X-Usta-Memories": String(memories.length),
          },
        });
      },
    },
  },
});
