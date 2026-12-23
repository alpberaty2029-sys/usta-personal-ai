import { describe, expect, it } from "vitest";

import { responseOutcome } from "@/lib/openai-stream";
import { normalizeSettings } from "@/lib/settings";
import {
  budgetStatus,
  dailyUsage,
  estimateCost,
  eventsInRange,
  formatCount,
  parseResponseUsage,
  rangeStart,
  sumUsage,
  trackingStart,
  usageByConversation,
  usageByModel,
  usageEventFromRow,
  usageWindowStart,
  VERIFIED_MODEL_PRICES,
  type UsageEvent,
} from "@/lib/usage";

const OPENAI_USAGE = {
  input_tokens: 1200,
  input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
  output_tokens: 300,
  output_tokens_details: { reasoning_tokens: 120 },
  total_tokens: 1500,
};

function event(overrides: Partial<UsageEvent> = {}): UsageEvent {
  return {
    createdAt: "2026-12-16T10:00:00Z",
    feature: "chat",
    model: "gpt-6.2-sol",
    status: "completed",
    conversationId: "c1",
    inputTokens: 1000,
    cachedInputTokens: 100,
    cacheWriteTokens: 0,
    outputTokens: 200,
    reasoningTokens: 50,
    totalTokens: 1200,
    imageCount: 0,
    highDetailImageCount: 0,
    pdfCount: 0,
    textFileCount: 0,
    speechCharacters: 0,
    ...overrides,
  };
}

const NOW = new Date("2026-12-16T12:00:00Z");

describe("reading OpenAI usage", () => {
  it("reads every documented ResponseUsage field", () => {
    expect(parseResponseUsage(OPENAI_USAGE)).toEqual({
      inputTokens: 1200,
      cachedInputTokens: 200,
      cacheWriteTokens: 0,
      outputTokens: 300,
      reasoningTokens: 120,
      totalTokens: 1500,
    });
  });

  it("keeps missing or malformed values as null instead of guessing", () => {
    expect(parseResponseUsage(null)).toBeNull();
    expect(parseResponseUsage({})).toBeNull();
    expect(parseResponseUsage({ input_tokens: 10, output_tokens: -1, total_tokens: "x" })).toEqual({
      inputTokens: 10,
      cachedInputTokens: null,
      cacheWriteTokens: null,
      outputTokens: null,
      reasoningTokens: null,
      totalTokens: null,
    });
  });

  it("reads the outcome and usage from the final stream events", () => {
    const completed = JSON.stringify({
      type: "response.completed",
      response: { usage: OPENAI_USAGE },
    });
    expect(responseOutcome(completed)?.status).toBe("completed");
    expect(responseOutcome(completed)?.usage?.totalTokens).toBe(1500);
    expect(
      responseOutcome(JSON.stringify({ type: "response.incomplete", response: { usage: null } })),
    ).toEqual({ status: "incomplete", usage: null });
    expect(responseOutcome(JSON.stringify({ type: "response.failed", response: {} }))?.status).toBe(
      "failed",
    );
    expect(
      responseOutcome(JSON.stringify({ type: "response.output_text.delta", delta: "x" })),
    ).toBeNull();
    expect(responseOutcome("not json")).toBeNull();
  });

  it("normalizes stored rows defensively", () => {
    const parsed = usageEventFromRow({
      created_at: "2026-12-16T00:00:00Z",
      feature: "unknown",
      model: "gpt-6.2-sol",
      status: "weird",
      conversation_id: null,
      input_tokens: null,
      cached_input_tokens: null,
      cache_write_tokens: null,
      output_tokens: null,
      reasoning_tokens: null,
      total_tokens: null,
      image_count: null,
      image_high_detail_count: null,
      pdf_count: null,
      text_file_count: null,
      speech_characters: null,
    });
    expect(parsed.feature).toBe("chat");
    expect(parsed.status).toBe("unreported");
    expect(parsed.imageCount).toBe(0);
  });
});

describe("totals", () => {
  it("adds reported tokens without double counting cached or reasoning tokens", () => {
    const totals = sumUsage([
      event(),
      event({
        totalTokens: 300,
        inputTokens: 250,
        outputTokens: 50,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      }),
    ]);
    expect(totals.totalTokens).toBe(1500);
    expect(totals.inputTokens).toBe(1250);
    expect(totals.cachedInputTokens).toBe(100);
    expect(totals.outputTokens).toBe(250);
    expect(totals.reasoningTokens).toBe(50);
    expect(totals.reportedRequests).toBe(2);
  });

  it("counts requests without reported usage separately, with no invented tokens", () => {
    const totals = sumUsage([
      event({
        status: "cancelled",
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        cachedInputTokens: null,
        reasoningTokens: null,
      }),
      event(),
    ]);
    expect(totals.requests).toBe(2);
    expect(totals.unreportedRequests).toBe(1);
    expect(totals.totalTokens).toBe(1200);
  });

  it("measures speech in characters and attachments by count", () => {
    const totals = sumUsage([
      event({
        feature: "speech",
        model: "gpt-4o-mini-tts",
        totalTokens: null,
        inputTokens: null,
        outputTokens: null,
        speechCharacters: 340,
      }),
      event({ imageCount: 2, highDetailImageCount: 1, pdfCount: 1, textFileCount: 1 }),
    ]);
    expect(totals.speechCharacters).toBe(340);
    expect(totals.speechRequests).toBe(1);
    expect(totals.unreportedRequests).toBe(0);
    expect(totals).toMatchObject({ images: 2, highDetailImages: 1, pdfs: 1, textFiles: 1 });
  });

  it("groups by model and conversation, largest first", () => {
    const events = [
      event({ model: "gpt-4o-mini", totalTokens: 100, conversationId: "c2" }),
      event({ totalTokens: 900 }),
      event({ feature: "memory", model: "gpt-4o-mini", totalTokens: 50, conversationId: null }),
    ];
    expect(usageByModel(events).map((group) => [group.key, group.totalTokens])).toEqual([
      ["gpt-6.2-sol", 900],
      ["gpt-4o-mini", 150],
    ]);
    expect(usageByConversation(events).map((group) => group.key)).toEqual(["c1", "c2"]);
  });
});

describe("time ranges (UTC)", () => {
  it("defines today, 7 days, 30 days and this month in UTC", () => {
    expect(rangeStart("today", NOW).toISOString()).toBe("2026-12-16T00:00:00.000Z");
    expect(rangeStart("7d", NOW).toISOString()).toBe("2026-12-10T00:00:00.000Z");
    expect(rangeStart("30d", NOW).toISOString()).toBe("2026-11-17T00:00:00.000Z");
    expect(rangeStart("month", NOW).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(usageWindowStart(NOW).toISOString()).toBe("2026-11-17T00:00:00.000Z");
    expect(usageWindowStart(new Date("2026-12-31T12:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });

  it("filters events by range boundaries", () => {
    const events = [
      event({ createdAt: "2026-12-15T23:59:59Z" }),
      event({ createdAt: "2026-12-16T00:00:00Z" }),
      event({ createdAt: "2026-11-30T23:00:00Z" }),
    ];
    expect(eventsInRange(events, "today", NOW)).toHaveLength(1);
    expect(eventsInRange(events, "month", NOW)).toHaveLength(2);
    expect(eventsInRange(events, "30d", NOW)).toHaveLength(3);
  });

  it("starts the daily series when tracking started, never inventing earlier history", () => {
    const events = [
      event({
        createdAt: "2026-12-14T08:00:00Z",
        totalTokens: 100,
        inputTokens: 80,
        outputTokens: 20,
      }),
      event({
        createdAt: "2026-12-16T09:00:00Z",
        totalTokens: 50,
        inputTokens: 40,
        outputTokens: 10,
      }),
    ];
    const since = trackingStart(events);
    expect(since).toBe("2026-12-14");
    const days = dailyUsage(events, "30d", NOW, since);
    expect(days.map((day) => [day.date, day.totalTokens])).toEqual([
      ["2026-12-14", 100],
      ["2026-12-15", 0],
      ["2026-12-16", 50],
    ]);
    expect(dailyUsage([], "30d", NOW, null)).toEqual([]);
  });
});

describe("cost estimates", () => {
  const price = {
    inputPerMillion: 2,
    cachedInputPerMillion: 0.5,
    outputPerMillion: 8,
    source: "test fixture",
    verifiedOn: "2026-12-16",
  };

  it("ships with no prices, so no dollar figure is ever invented", () => {
    expect(Object.keys(VERIFIED_MODEL_PRICES)).toHaveLength(0);
    expect(estimateCost(sumUsage([event()]), VERIFIED_MODEL_PRICES["gpt-6.2-sol"])).toBeNull();
  });

  it("prices cached input once and reasoning as output when a verified price exists", () => {
    // 900 uncached × $2 + 100 cached × $0.5 + 200 output × $8, per million tokens
    expect(estimateCost(sumUsage([event()]), price)).toBeCloseTo(0.00345, 8);
  });

  it("refuses to estimate cache writes without a verified cache-write rate", () => {
    expect(estimateCost(sumUsage([event({ cacheWriteTokens: 100 })]), price)).toBeNull();
    expect(
      estimateCost(sumUsage([event({ cacheWriteTokens: 100 })]), {
        ...price,
        cacheWritePerMillion: 2.5,
      }),
    ).toBeCloseTo((800 * 2 + 100 * 0.5 + 100 * 2.5 + 200 * 8) / 1_000_000, 10);
  });
});

describe("budget", () => {
  it("warns at 80% and reports the limit at 100%", () => {
    expect(budgetStatus(500, null)).toEqual({ state: "none", ratio: null });
    expect(budgetStatus(799, 1000).state).toBe("ok");
    expect(budgetStatus(800, 1000).state).toBe("warning");
    expect(budgetStatus(1000, 1000).state).toBe("reached");
    expect(budgetStatus(2500, 1000)).toEqual({ state: "reached", ratio: 2.5 });
  });

  it("stores only a positive whole-number budget", () => {
    expect(normalizeSettings({ monthlyTokenBudget: 2_000_000 }).monthlyTokenBudget).toBe(2_000_000);
    expect(normalizeSettings({ monthlyTokenBudget: -5 }).monthlyTokenBudget).toBeNull();
    expect(normalizeSettings({ monthlyTokenBudget: 1.5 }).monthlyTokenBudget).toBeNull();
    expect(normalizeSettings({}).monthlyTokenBudget).toBeNull();
  });

  it("formats counts in full below 10,000 and compactly above", () => {
    expect(formatCount(9_999)).toBe("9,999");
    expect(formatCount(12_900)).toBe("12.9K");
    expect(formatCount(2_000_000)).toBe("2M");
  });
});
