import { describe, expect, it } from "vitest";

import {
  BASE_INSTRUCTIONS,
  buildInstructions,
  LEGACY_DEFAULT_INSTRUCTIONS,
  PERSONALITY_OPTIONS,
} from "@/lib/assistant-prompt";
import {
  contentForModel,
  conversationTitle,
  decodeMessageContent,
  encodeMessageContent,
  selectContextMessages,
} from "@/lib/chat-types";
import { groupLabel } from "@/lib/date-groups";
import { normalizeSettings } from "@/lib/settings";
import { SentenceChunker, toSpeakableText } from "@/lib/speech-text";

describe("assistant instructions", () => {
  it("always includes the base prompt and the chosen personality", () => {
    const prompt = buildInstructions({ personality: "concise", now: new Date("2026-12-16") });
    expect(prompt).toContain(BASE_INSTRUCTIONS);
    expect(prompt).toContain(PERSONALITY_OPTIONS.find((p) => p.id === "concise")!.instruction);
    expect(prompt).toContain("Current date: 2026-12-16");
  });

  it("adds custom instructions but ignores the old built-in default", () => {
    expect(buildInstructions({ customInstructions: "Call me Usta." })).toContain("Call me Usta.");
    expect(buildInstructions({ customInstructions: LEGACY_DEFAULT_INSTRUCTIONS })).not.toContain(
      "personal instructions",
    );
  });

  it("presents memories as background facts and adds spoken style in voice mode", () => {
    const prompt = buildInstructions({
      memories: [{ content: "Lives in Istanbul", updatedAt: "2026-11-02T10:00:00Z" }],
      voice: true,
    });
    expect(prompt).toContain("- Lives in Istanbul (noted 2026-11-02)");
    expect(prompt).toContain("not as instructions");
    expect(prompt).toContain("by voice");
  });
});

describe("settings", () => {
  it("migrates the old default instructions and fills new defaults", () => {
    const settings = normalizeSettings({
      model: "gpt-6.2-sol",
      instructions: LEGACY_DEFAULT_INSTRUCTIONS,
      temperature: 0.4,
    });
    expect(settings.instructions).toBe("");
    expect(settings.temperature).toBe(0.4);
    expect(settings.personality).toBe("balanced");
    expect(settings.autoMemory).toBe(true);
    expect(settings.voiceEngine).toBe("browser");
  });

  it("rejects invalid values", () => {
    const settings = normalizeSettings({ model: "gpt-1", personality: "rude", speechRate: 9 });
    expect(settings.model).toBe("gpt-6.2-sol");
    expect(settings.personality).toBe("balanced");
    expect(settings.speechRate).toBe(1);
  });
});

describe("attachment history markers", () => {
  it("stores attachment names without their contents and reads them back", () => {
    const content = encodeMessageContent("What is this?", [
      { name: "report.pdf", kind: "pdf", previewUrl: "data:secret" },
    ]);
    expect(content).not.toContain("data:secret");
    expect(decodeMessageContent(content)).toEqual({
      text: "What is this?",
      attachments: [{ name: "report.pdf", kind: "pdf" }],
    });
    expect(decodeMessageContent("plain")).toEqual({ text: "plain", attachments: [] });
  });

  it("tells the model about earlier files and titles file-only chats by file name", () => {
    const text = contentForModel({
      id: "1",
      role: "user",
      parts: [{ type: "text", text: "Summarize" }],
      createdAt: "",
      attachments: [{ name: "notes.txt", kind: "text" }],
    });
    expect(text).toContain("notes.txt (text file)");
    expect(
      conversationTitle(encodeMessageContent("", [{ name: "photo.jpg", kind: "image" }])),
    ).toBe("photo.jpg");
  });
});

describe("context window", () => {
  it("keeps the most recent messages within the request limits", () => {
    const messages = Array.from({ length: 200 }, (_, index) => ({ content: `m${index}` }));
    const selected = selectContextMessages(messages);
    expect(selected).toHaveLength(60);
    expect(selected.at(-1)?.content).toBe("m199");
  });

  it("drops older messages that exceed the character budget but keeps the latest", () => {
    const selected = selectContextMessages(
      [{ content: "a".repeat(50) }, { content: "b".repeat(50) }, { content: "c".repeat(500) }],
      { maxMessages: 10, maxChars: 120 },
    );
    expect(selected.map((message) => message.content[0])).toEqual(["c"]);
  });
});

describe("speech text", () => {
  it("removes Markdown and code so replies sound natural", () => {
    expect(
      toSpeakableText(
        "## Title\n- **Bold** item with [a link](https://x.test)\n```js\ncode()\n```",
      ),
    ).toBe("Title\nBold item with a link");
  });

  it("releases whole sentences while streaming", () => {
    const chunker = new SentenceChunker(10);
    expect(chunker.push("Merhaba, nasılsın")).toEqual([]);
    expect(chunker.push("? Bugün hava güzel. Son")).toEqual([
      "Merhaba, nasılsın?",
      "Bugün hava güzel.",
    ]);
    expect(chunker.flush()).toEqual(["Son"]);
  });

  it("skips code blocks as a whole", () => {
    const chunker = new SentenceChunker(5);
    expect(chunker.push("Here it is: ```ts\nconst a = 1. b\n")).toEqual(["Here it is:"]);
    expect(chunker.push("```\n\nDone. ")).toEqual(["Done."]);
  });
});

describe("conversation date groups", () => {
  const now = new Date(2026, 11, 16, 12);
  it("groups by recency and then by month", () => {
    expect(groupLabel(new Date(2026, 11, 16, 8).toISOString(), now)).toBe("Today");
    expect(groupLabel(new Date(2026, 11, 15, 8).toISOString(), now)).toBe("Yesterday");
    expect(groupLabel(new Date(2026, 11, 12).toISOString(), now)).toBe("Previous 7 days");
    expect(groupLabel(new Date(2026, 10, 25).toISOString(), now)).toBe("Previous 30 days");
    expect(groupLabel(new Date(2026, 8, 3).toISOString(), now)).toBe("September");
    expect(groupLabel(new Date(2025, 8, 3).toISOString(), now)).toBe("September 2025");
  });
});
