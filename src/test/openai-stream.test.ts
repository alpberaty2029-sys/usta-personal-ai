import { describe, expect, it } from "vitest";

import { SSEPayloadParser, translateOpenAIEvent } from "@/lib/openai-stream";

describe("OpenAI streaming", () => {
  it("extracts streamed output text without changing it", () => {
    expect(
      translateOpenAIEvent(
        JSON.stringify({ type: "response.output_text.delta", delta: "Hello **world**\n" }),
      ),
    ).toEqual({ type: "delta", text: "Hello **world**\n" });
  });

  it("recognizes completion and provider failures", () => {
    expect(translateOpenAIEvent(JSON.stringify({ type: "response.completed" }))).toEqual({
      type: "done",
    });
    expect(
      translateOpenAIEvent(
        JSON.stringify({
          type: "response.failed",
          response: { error: { message: "Failed safely" } },
        }),
      ),
    ).toEqual({ type: "error", message: "Failed safely" });
  });

  it("handles SSE events split across network chunks", () => {
    const parser = new SSEPayloadParser();
    expect(parser.push('data: {"type":"response.output_text.')).toEqual([]);
    expect(parser.push('delta","delta":"Hi"}\n\n')).toEqual([
      '{"type":"response.output_text.delta","delta":"Hi"}',
    ]);
  });
});
