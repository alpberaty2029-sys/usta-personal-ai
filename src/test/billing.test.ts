import { describe, expect, it } from "vitest";

import {
  costTotal,
  costsByLineItem,
  dailyCosts,
  formatMoney,
  isValidProjectId,
  officialUsageByModel,
  parseCostPages,
  parseUsagePages,
} from "@/lib/billing";

const PROJECT = "proj_AlpTest123";
const day = (iso: string) => Date.parse(iso) / 1000;
const NOW = new Date("2026-12-16T12:00:00Z");

function costPage(
  buckets: { start: string; results: Record<string, unknown>[] }[],
  extra: Record<string, unknown> = {},
) {
  return {
    object: "page",
    data: buckets.map((bucket) => ({
      object: "bucket",
      start_time: day(bucket.start),
      end_time: day(bucket.start) + 86_400,
      results: bucket.results,
    })),
    has_more: false,
    next_page: null,
    ...extra,
  };
}

const cost = (
  value: number,
  lineItem: string | null = "gpt-6.2-sol, input",
  project = PROJECT,
) => ({
  object: "organization.costs.result",
  amount: { value, currency: "usd" },
  line_item: lineItem,
  project_id: project,
});

describe("project id", () => {
  it("accepts only OpenAI-style project ids", () => {
    expect(isValidProjectId("proj_abc123XYZ")).toBe(true);
    expect(isValidProjectId("")).toBe(false);
    expect(isValidProjectId(null)).toBe(false);
    expect(isValidProjectId("org_abc123")).toBe(false);
    expect(isValidProjectId("proj_abc/../../x")).toBe(false);
  });
});

describe("cost responses", () => {
  it("sums daily costs per line item for the configured project", () => {
    const parsed = parseCostPages(
      [
        costPage([
          {
            start: "2026-12-15T00:00:00Z",
            results: [cost(1.25), cost(0.5, "gpt-6.2-sol, output")],
          },
          { start: "2026-12-16T00:00:00Z", results: [cost(0.75), cost(0.25)] },
        ]),
      ],
      PROJECT,
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        currency: "usd",
        lines: [
          { date: "2026-12-15", lineItem: "gpt-6.2-sol, input", amount: 1.25 },
          { date: "2026-12-15", lineItem: "gpt-6.2-sol, output", amount: 0.5 },
          { date: "2026-12-16", lineItem: "gpt-6.2-sol, input", amount: 1 },
        ],
      },
    });
  });

  it("fails closed when any result belongs to another project or has no project", () => {
    expect(
      parseCostPages(
        [
          costPage([
            { start: "2026-12-16T00:00:00Z", results: [cost(1), cost(9, null, "proj_Other999")] },
          ]),
        ],
        PROJECT,
      ),
    ).toEqual({ ok: false, reason: "scope" });
    expect(
      parseCostPages(
        [
          costPage([
            {
              start: "2026-12-16T00:00:00Z",
              results: [
                { object: "organization.costs.result", amount: { value: 5, currency: "usd" } },
              ],
            },
          ]),
        ],
        PROJECT,
      ),
    ).toEqual({ ok: false, reason: "scope" });
  });

  it("rejects malformed responses and mixed currencies instead of guessing", () => {
    expect(parseCostPages([{ object: "page" }], PROJECT)).toEqual({ ok: false, reason: "shape" });
    expect(
      parseCostPages(
        [
          costPage([
            { start: "2026-12-16T00:00:00Z", results: [{ ...cost(1), amount: { value: "1" } }] },
          ]),
        ],
        PROJECT,
      ),
    ).toEqual({ ok: false, reason: "shape" });
    expect(
      parseCostPages(
        [
          costPage([
            {
              start: "2026-12-16T00:00:00Z",
              results: [cost(1), { ...cost(1), amount: { value: 1, currency: "eur" } }],
            },
          ]),
        ],
        PROJECT,
      ),
    ).toEqual({ ok: false, reason: "shape" });
  });

  it("treats days with no results as real zero-cost days", () => {
    const parsed = parseCostPages(
      [costPage([{ start: "2026-12-16T00:00:00Z", results: [] }])],
      PROJECT,
    );
    expect(parsed).toEqual({ ok: true, value: { lines: [], currency: null } });
  });
});

describe("usage responses", () => {
  it("reads OpenAI's official tokens per model for the project", () => {
    const parsed = parseUsagePages(
      [
        costPage([
          {
            start: "2026-12-16T00:00:00Z",
            results: [
              {
                object: "organization.usage.completions.result",
                project_id: PROJECT,
                model: "gpt-6.2-sol",
                input_tokens: 1000,
                input_cached_tokens: 200,
                output_tokens: 300,
                num_model_requests: 4,
              },
            ],
          },
        ]),
      ],
      PROJECT,
    );
    expect(parsed).toEqual({
      ok: true,
      value: [
        {
          date: "2026-12-16",
          model: "gpt-6.2-sol",
          inputTokens: 1000,
          cachedInputTokens: 200,
          outputTokens: 300,
          requests: 4,
        },
      ],
    });
  });

  it("fails closed on out-of-scope usage", () => {
    expect(
      parseUsagePages(
        [
          costPage([
            { start: "2026-12-16T00:00:00Z", results: [{ project_id: null, model: "x" }] },
          ]),
        ],
        PROJECT,
      ),
    ).toEqual({ ok: false, reason: "scope" });
  });
});

describe("dashboard calculations", () => {
  const lines = [
    { date: "2026-11-28", lineItem: "gpt-6.2-sol, input", amount: 3 },
    { date: "2026-12-10", lineItem: "gpt-6.2-sol, input", amount: 2 },
    { date: "2026-12-16", lineItem: "gpt-6.2-sol, output", amount: 1.5 },
    { date: "2026-12-16", lineItem: "gpt-4o-mini-tts, characters", amount: 0.004 },
  ];

  it("totals costs per UTC range", () => {
    expect(costTotal(lines, "today", NOW)).toBeCloseTo(1.504);
    expect(costTotal(lines, "7d", NOW)).toBeCloseTo(3.504);
    expect(costTotal(lines, "month", NOW)).toBeCloseTo(3.504);
    expect(costTotal(lines, "30d", NOW)).toBeCloseTo(6.504);
  });

  it("lists every day of the range within the fetched window, including zero days", () => {
    const days = dailyCosts(lines, "7d", NOW, "2026-11-17T00:00:00.000Z");
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ date: "2026-12-10", amount: 2 });
    expect(days[1]).toEqual({ date: "2026-12-11", amount: 0 });
    expect(days.at(-1)?.amount).toBeCloseTo(1.504);
  });

  it("ranks line items by amount", () => {
    expect(costsByLineItem(lines, "month", NOW).map((item) => item.lineItem)).toEqual([
      "gpt-6.2-sol, input",
      "gpt-6.2-sol, output",
      "gpt-4o-mini-tts, characters",
    ]);
  });

  it("totals official usage per model", () => {
    const usage = [
      {
        date: "2026-12-15",
        model: "a",
        inputTokens: 10,
        cachedInputTokens: 0,
        outputTokens: 5,
        requests: 1,
      },
      {
        date: "2026-12-16",
        model: "a",
        inputTokens: 20,
        cachedInputTokens: 5,
        outputTokens: 5,
        requests: 2,
      },
      {
        date: "2026-12-16",
        model: "b",
        inputTokens: 100,
        cachedInputTokens: 0,
        outputTokens: 50,
        requests: 1,
      },
    ];
    expect(officialUsageByModel(usage, "month", NOW)).toEqual([
      { model: "b", inputTokens: 100, cachedInputTokens: 0, outputTokens: 50, requests: 1 },
      { model: "a", inputTokens: 30, cachedInputTokens: 5, outputTokens: 10, requests: 3 },
    ]);
  });

  it("formats money as reported, without hiding tiny amounts", () => {
    expect(formatMoney(12.345, "usd")).toBe("$12.35");
    expect(formatMoney(0, "usd")).toBe("$0.00");
    expect(formatMoney(0.004, "usd")).toBe("< $0.01");
    expect(formatMoney(3, "eur")).toBe("€3.00");
    expect(formatMoney(3, "not-a-code")).toBe("3.00 NOT-A-CODE");
  });
});
