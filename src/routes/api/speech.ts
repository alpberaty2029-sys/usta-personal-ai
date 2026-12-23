import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { OPENAI_VOICES } from "@/lib/chat-types";

/**
 * Optional natural-sounding voice replies through OpenAI text-to-speech. Only used when the owner
 * turns on "Natural voice" in Settings; the default voice mode uses the free browser voice.
 */
const SPEECH_MODEL = "gpt-4o-mini-tts";

const requestSchema = z.object({
  text: z.string().trim().min(1).max(1_200),
  voice: z.enum(OPENAI_VOICES),
  language: z.enum(["tr-TR", "en-US"]),
  speed: z.number().min(0.7).max(1.4).default(1),
});

export const Route = createFileRoute("/api/speech")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { requireOwner, jsonError } = await import("@/lib/owner-access.server");
        const { getOpenAIKey, openAIErrorResponse, openAIUnavailable, openAIUnreachable } =
          await import("@/lib/openai.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;

        let input: z.infer<typeof requestSchema>;
        try {
          input = requestSchema.parse(await request.json());
        } catch {
          return jsonError("The speech request was invalid.", 400);
        }

        const apiKey = getOpenAIKey();
        if (!apiKey) return openAIUnavailable();

        let upstream: Response;
        try {
          upstream = await fetch("https://api.openai.com/v1/audio/speech", {
            method: "POST",
            headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: SPEECH_MODEL,
              voice: input.voice,
              input: input.text,
              speed: input.speed,
              instructions:
                input.language === "tr-TR"
                  ? "Speak natural, fluent Turkish with a warm, friendly tone."
                  : "Speak natural, fluent English with a warm, friendly tone.",
              response_format: "mp3",
            }),
            signal: request.signal,
          });
        } catch {
          return openAIUnreachable();
        }
        if (!upstream.ok || !upstream.body) return openAIErrorResponse(upstream.status);

        // OpenAI reports speech usage in characters for this audio format (no token counts).
        const { recordUsage } = await import("@/lib/usage-recorder.server");
        await recordUsage(result.access.supabase, result.access.userId, {
          feature: "speech",
          model: SPEECH_MODEL,
          status: "completed",
          speechCharacters: input.text.length,
        });

        return new Response(upstream.body, {
          headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
        });
      },
    },
  },
});
