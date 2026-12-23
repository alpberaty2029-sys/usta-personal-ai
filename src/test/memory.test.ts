import { describe, expect, it } from "vitest";

import {
  isDuplicateMemory,
  isMissingTableError,
  looksSensitive,
  parseExtractedMemories,
  selectRelevantMemories,
  shouldExtractMemory,
} from "@/lib/memory";

const memory = (content: string, category = "other", updatedAt = "2026-01-01") => ({
  content,
  category,
  updatedAt,
});

describe("memory retrieval", () => {
  it("always includes profile facts and ranks related memories first", () => {
    const memories = [
      memory("Usta's name is Usta", "profile"),
      memory("Enjoys hiking in the mountains"),
      memory("Is learning the Rust programming language", "project"),
      memory("Prefers tea over coffee", "preference"),
    ];
    const selected = selectRelevantMemories(memories, "Can you help me with Rust lifetimes?", {
      max: 2,
      maxChars: 1000,
    });
    expect(selected.map((item) => item.content)).toEqual([
      "Usta's name is Usta",
      "Is learning the Rust programming language",
    ]);
  });

  it("matches Turkish words despite suffixes and dotted letters", () => {
    const selected = selectRelevantMemories(
      [memory("Kedisinin adı Pamuk"), memory("İstanbul'da yaşıyor"), memory("Spor yapıyor")],
      "istanbuldaki etkinlikler neler?",
      { max: 1, maxChars: 1000 },
    );
    expect(selected[0]?.content).toBe("İstanbul'da yaşıyor");
  });

  it("respects the size budget", () => {
    const selected = selectRelevantMemories(
      [memory("a".repeat(400)), memory("b".repeat(400)), memory("short")],
      "",
      { max: 10, maxChars: 500 },
    );
    expect(selected.map((item) => item.content.length)).toEqual([400, 5]);
  });
});

describe("memory safety", () => {
  it("flags secrets and identity or payment numbers", () => {
    expect(looksSensitive("My password is hunter2")).toBe(true);
    expect(looksSensitive("Şifrem 1234")).toBe(true);
    expect(looksSensitive("card 4111 1111 1111 1111")).toBe(true);
    expect(looksSensitive("TR33 0006 1005 1978 6457 8413 26")).toBe(true);
    expect(looksSensitive("TC kimlik 12345678901")).toBe(true);
    expect(looksSensitive("key sk-abcdefghijklmnopqrstuvwx")).toBe(true);
    expect(looksSensitive("Works as a product designer in Izmir")).toBe(false);
  });

  it("detects duplicates and near-duplicates", () => {
    expect(isDuplicateMemory("Lives in Istanbul.", [{ content: "lives in istanbul" }])).toBe(true);
    expect(isDuplicateMemory("Has a cat named Pamuk", [{ content: "Lives in Istanbul" }])).toBe(
      false,
    );
  });

  it("only asks the model when a message may contain personal facts", () => {
    expect(shouldExtractMemory("My name is Usta and I work in Izmir")).toBe(true);
    expect(shouldExtractMemory("Ben İzmir'de yaşıyorum")).toBe(true);
    expect(shouldExtractMemory("Remember that I prefer short answers")).toBe(true);
    expect(shouldExtractMemory("What is the capital of France?")).toBe(false);
    expect(shouldExtractMemory("hi")).toBe(false);
  });

  it("filters model output for safety, length and duplicates", () => {
    const parsed = parseExtractedMemories(
      JSON.stringify({
        memories: [
          { content: "Lives in Izmir", category: "profile" },
          { content: "Password is hunter2", category: "other" },
          { content: "lives in izmir", category: "profile" },
          { content: "Likes jazz", category: "weird" },
        ],
      }),
      [],
    );
    expect(parsed).toEqual([
      { content: "Lives in Izmir", category: "profile" },
      { content: "Likes jazz", category: "other" },
    ]);
    expect(parseExtractedMemories("not json", [])).toEqual([]);
  });

  it("recognises a database without the memory tables", () => {
    expect(isMissingTableError({ code: "PGRST205" })).toBe(true);
    expect(isMissingTableError({ message: 'relation "memories" does not exist' })).toBe(true);
    expect(isMissingTableError({ code: "23505", message: "duplicate" })).toBe(false);
    expect(isMissingTableError(null)).toBe(false);
  });
});
