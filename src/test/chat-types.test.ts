import { describe, expect, it } from "vitest";

import { conversationTitle, DEFAULT_SETTINGS, isModelId, textFromMessage } from "@/lib/chat-types";

describe("chat rules", () => {
  it("uses GPT-6.2 Sol as the default OpenAI model", () => {
    expect(DEFAULT_SETTINGS.model).toBe("gpt-6.2-sol");
    expect(isModelId(DEFAULT_SETTINGS.model)).toBe(true);
    expect(isModelId("gpt-4.1")).toBe(false);
    expect(isModelId("gpt-4.1-mini")).toBe(false);
  });

  it("creates concise conversation titles from the first message", () => {
    expect(conversationTitle("  Explain\nquantum computing simply  ")).toBe(
      "Explain quantum computing simply",
    );
    expect(conversationTitle("x".repeat(50))).toHaveLength(43);
  });

  it("reads message content through text parts", () => {
    expect(
      textFromMessage({
        id: "1",
        role: "assistant",
        parts: [{ type: "text", text: "Hello **Usta**" }],
        createdAt: new Date(0).toISOString(),
      }),
    ).toBe("Hello **Usta**");
  });
});
