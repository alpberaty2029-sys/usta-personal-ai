import { parseResponseUsage, type TokenUsage } from "@/lib/usage";

export type OpenAIStreamEvent =
  { type: "delta"; text: string } | { type: "done" } | { type: "error"; message: string };

/** Translate OpenAI Responses API SSE events into the app's small public stream contract. */
export function translateOpenAIEvent(payload: string): OpenAIStreamEvent | null {
  if (payload === "[DONE]") return { type: "done" };

  let event: unknown;
  try {
    event = JSON.parse(payload);
  } catch {
    return null;
  }

  if (!event || typeof event !== "object") return null;
  const candidate = event as {
    type?: string;
    delta?: unknown;
    response?: { error?: { message?: unknown } };
    error?: { message?: unknown };
  };

  if (candidate.type === "response.output_text.delta" && typeof candidate.delta === "string") {
    return { type: "delta", text: candidate.delta };
  }

  if (candidate.type === "response.completed") return { type: "done" };

  if (candidate.type === "response.failed" || candidate.type === "error") {
    const message = candidate.response?.error?.message ?? candidate.error?.message;
    return {
      type: "error",
      message: typeof message === "string" ? message : "OpenAI could not complete this response.",
    };
  }

  return null;
}

/** Incrementally split an SSE byte stream into complete data payloads. */
export class SSEPayloadParser {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    const payloads: string[] = [];
    let boundary = this.buffer.indexOf("\n\n");

    while (boundary !== -1) {
      const block = this.buffer.slice(0, boundary);
      this.buffer = this.buffer.slice(boundary + 2);
      const data = block
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trimStart())
        .join("\n");
      if (data) payloads.push(data);
      boundary = this.buffer.indexOf("\n\n");
    }

    return payloads;
  }
}

export interface ResponseOutcome {
  status: "completed" | "incomplete" | "failed";
  usage: TokenUsage | null;
}

/**
 * Read how a streamed response ended and the usage OpenAI reported with it. Server-only use:
 * the browser stream contract above is unchanged. `response.completed`, `response.incomplete`
 * and `response.failed` each carry the final `response` object, whose `usage` may be null.
 */
export function responseOutcome(payload: string): ResponseOutcome | null {
  let event: unknown;
  try {
    event = JSON.parse(payload);
  } catch {
    return null;
  }
  const candidate = event as { type?: unknown; response?: { usage?: unknown } } | null;
  const type = candidate?.type;
  if (
    type !== "response.completed" &&
    type !== "response.incomplete" &&
    type !== "response.failed"
  ) {
    return null;
  }
  return {
    status:
      type === "response.completed"
        ? "completed"
        : type === "response.incomplete"
          ? "incomplete"
          : "failed",
    usage: parseResponseUsage(candidate?.response?.usage),
  };
}
