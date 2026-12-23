/**
 * API usage tracking: parsing OpenAI's reported usage, aggregating it for the dashboard,
 * budget state and (optional) cost estimates. Pure functions, shared by server and browser.
 *
 * Field names follow OpenAI's Responses API `ResponseUsage` object (verified against the
 * official OpenAPI spec): input_tokens (includes cached and cache-write tokens),
 * input_tokens_details.cached_tokens, input_tokens_details.cache_write_tokens,
 * output_tokens, output_tokens_details.reasoning_tokens (part of output) and total_tokens.
 */

export const USAGE_FEATURES = [
  { id: "chat", name: "Chat & notes AI" },
  { id: "memory", name: "Memory" },
  { id: "speech", name: "Natural voice" },
] as const;

export type UsageFeature = (typeof USAGE_FEATURES)[number]["id"];

/**
 * completed / incomplete / failed: OpenAI ended the response and reported usage (if any).
 * cancelled: the reply was stopped before OpenAI reported usage.
 * unreported: the request finished but OpenAI did not include usage.
 */
export type UsageStatus = "completed" | "incomplete" | "failed" | "cancelled" | "unreported";

export interface TokenUsage {
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
}

export const EMPTY_TOKEN_USAGE: TokenUsage = {
  inputTokens: null,
  cachedInputTokens: null,
  cacheWriteTokens: null,
  outputTokens: null,
  reasoningTokens: null,
  totalTokens: null,
};

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Read OpenAI's usage object. Missing or malformed fields stay null; nothing is guessed. */
export function parseResponseUsage(raw: unknown): TokenUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const usage = raw as {
    input_tokens?: unknown;
    input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
    output_tokens?: unknown;
    output_tokens_details?: { reasoning_tokens?: unknown } | null;
    total_tokens?: unknown;
  };
  const parsed: TokenUsage = {
    inputTokens: count(usage.input_tokens),
    cachedInputTokens: count(usage.input_tokens_details?.cached_tokens),
    cacheWriteTokens: count(usage.input_tokens_details?.cache_write_tokens),
    outputTokens: count(usage.output_tokens),
    reasoningTokens: count(usage.output_tokens_details?.reasoning_tokens),
    totalTokens: count(usage.total_tokens),
  };
  return Object.values(parsed).some((value) => value !== null) ? parsed : null;
}

/** One stored usage record. It never contains message text or file contents. */
export interface UsageEvent {
  createdAt: string;
  feature: UsageFeature;
  model: string;
  status: UsageStatus;
  conversationId: string | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  cacheWriteTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  imageCount: number;
  highDetailImageCount: number;
  pdfCount: number;
  textFileCount: number;
  speechCharacters: number;
}

export interface UsageEventRow {
  created_at: string;
  feature: string;
  model: string;
  status: string;
  conversation_id: string | null;
  input_tokens: number | null;
  cached_input_tokens: number | null;
  cache_write_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  total_tokens: number | null;
  image_count: number | null;
  image_high_detail_count: number | null;
  pdf_count: number | null;
  text_file_count: number | null;
  speech_characters: number | null;
}

export const USAGE_COLUMNS =
  "created_at, feature, model, status, conversation_id, input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens, total_tokens, image_count, image_high_detail_count, pdf_count, text_file_count, speech_characters";

const STATUSES: UsageStatus[] = ["completed", "incomplete", "failed", "cancelled", "unreported"];

export function usageEventFromRow(row: UsageEventRow): UsageEvent {
  return {
    createdAt: row.created_at,
    feature: USAGE_FEATURES.some((feature) => feature.id === row.feature)
      ? (row.feature as UsageFeature)
      : "chat",
    model: row.model,
    status: STATUSES.includes(row.status as UsageStatus)
      ? (row.status as UsageStatus)
      : "unreported",
    conversationId: row.conversation_id,
    inputTokens: count(row.input_tokens),
    cachedInputTokens: count(row.cached_input_tokens),
    cacheWriteTokens: count(row.cache_write_tokens),
    outputTokens: count(row.output_tokens),
    reasoningTokens: count(row.reasoning_tokens),
    totalTokens: count(row.total_tokens),
    imageCount: count(row.image_count) ?? 0,
    highDetailImageCount: count(row.image_high_detail_count) ?? 0,
    pdfCount: count(row.pdf_count) ?? 0,
    textFileCount: count(row.text_file_count) ?? 0,
    speechCharacters: count(row.speech_characters) ?? 0,
  };
}

export interface UsageTotals {
  requests: number;
  /** Requests where OpenAI reported token usage. */
  reportedRequests: number;
  /** Token-billed requests (chat, memory) with no reported usage, e.g. stopped replies. */
  unreportedRequests: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  images: number;
  highDetailImages: number;
  pdfs: number;
  textFiles: number;
  speechRequests: number;
  speechCharacters: number;
}

export function emptyTotals(): UsageTotals {
  return {
    requests: 0,
    reportedRequests: 0,
    unreportedRequests: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    images: 0,
    highDetailImages: 0,
    pdfs: 0,
    textFiles: 0,
    speechRequests: 0,
    speechCharacters: 0,
  };
}

function add(totals: UsageTotals, event: UsageEvent) {
  totals.requests += 1;
  totals.images += event.imageCount;
  totals.highDetailImages += event.highDetailImageCount;
  totals.pdfs += event.pdfCount;
  totals.textFiles += event.textFileCount;
  if (event.feature === "speech") {
    // Speech is measured in characters; OpenAI does not report tokens for this request format.
    totals.speechRequests += 1;
    totals.speechCharacters += event.speechCharacters;
    return;
  }
  const total =
    event.totalTokens ??
    (event.inputTokens !== null && event.outputTokens !== null
      ? event.inputTokens + event.outputTokens
      : null);
  if (total === null) {
    totals.unreportedRequests += 1;
    return;
  }
  totals.reportedRequests += 1;
  totals.totalTokens += total;
  totals.inputTokens += event.inputTokens ?? 0;
  totals.cachedInputTokens += event.cachedInputTokens ?? 0;
  totals.cacheWriteTokens += event.cacheWriteTokens ?? 0;
  totals.outputTokens += event.outputTokens ?? 0;
  totals.reasoningTokens += event.reasoningTokens ?? 0;
}

export function sumUsage(events: UsageEvent[]): UsageTotals {
  const totals = emptyTotals();
  for (const event of events) add(totals, event);
  return totals;
}

const DAY = 86_400_000;

/** The UTC calendar day of a timestamp, as YYYY-MM-DD (OpenAI also reports usage in UTC). */
export function utcDay(value: string | Date): string {
  return new Date(value).toISOString().slice(0, 10);
}

function startOfUtcDay(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export type UsageRange = "today" | "7d" | "30d" | "month";

export const USAGE_RANGES: { id: UsageRange; name: string }[] = [
  { id: "today", name: "Today" },
  { id: "7d", name: "Last 7 days" },
  { id: "30d", name: "Last 30 days" },
  { id: "month", name: "This month" },
];

/** The first instant of a range, in UTC. "Last 7 days" includes today. */
export function rangeStart(range: UsageRange, now: Date): Date {
  const today = startOfUtcDay(now);
  if (range === "today") return new Date(today);
  if (range === "7d") return new Date(today - 6 * DAY);
  if (range === "30d") return new Date(today - 29 * DAY);
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** How far back the dashboard needs records: whichever of 30 days or this month is longer. */
export function usageWindowStart(now: Date): Date {
  const thirty = rangeStart("30d", now).getTime();
  const month = rangeStart("month", now).getTime();
  return new Date(Math.min(thirty, month));
}

export function eventsInRange(events: UsageEvent[], range: UsageRange, now: Date): UsageEvent[] {
  const start = rangeStart(range, now).getTime();
  const end = now.getTime();
  return events.filter((event) => {
    const time = new Date(event.createdAt).getTime();
    return time >= start && time <= end;
  });
}

export interface DailyUsage {
  date: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  requests: number;
}

/**
 * Tokens per UTC day across a range. Days before tracking started are left out rather than
 * shown as zero, so the chart never implies history that was not recorded.
 */
export function dailyUsage(
  events: UsageEvent[],
  range: UsageRange,
  now: Date,
  trackingSince: string | null,
): DailyUsage[] {
  if (!trackingSince) return [];
  const first = Math.max(
    rangeStart(range, now).getTime(),
    Date.parse(`${trackingSince}T00:00:00Z`),
  );
  const last = startOfUtcDay(now);
  const days = new Map<string, DailyUsage>();
  for (let time = first; time <= last; time += DAY) {
    const date = utcDay(new Date(time));
    days.set(date, { date, totalTokens: 0, inputTokens: 0, outputTokens: 0, requests: 0 });
  }
  for (const event of eventsInRange(events, range, now)) {
    const day = days.get(utcDay(event.createdAt));
    if (!day) continue;
    const totals = sumUsage([event]);
    day.totalTokens += totals.totalTokens;
    day.inputTokens += totals.inputTokens;
    day.outputTokens += totals.outputTokens;
    day.requests += 1;
  }
  return [...days.values()];
}

export interface GroupedUsage extends UsageTotals {
  key: string;
}

function groupBy(events: UsageEvent[], key: (event: UsageEvent) => string | null): GroupedUsage[] {
  const groups = new Map<string, UsageEvent[]>();
  for (const event of events) {
    const id = key(event);
    if (id === null) continue;
    groups.set(id, [...(groups.get(id) ?? []), event]);
  }
  return [...groups.entries()]
    .map(([id, items]) => ({ key: id, ...sumUsage(items) }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.requests - a.requests);
}

export const usageByModel = (events: UsageEvent[]) => groupBy(events, (event) => event.model);
export const usageByFeature = (events: UsageEvent[]) => groupBy(events, (event) => event.feature);
export const usageByConversation = (events: UsageEvent[]) =>
  groupBy(events, (event) => event.conversationId);

/** The earliest recorded day, or null when nothing has been recorded. */
export function trackingStart(events: UsageEvent[]): string | null {
  let earliest: string | null = null;
  for (const event of events) {
    const day = utcDay(event.createdAt);
    if (!earliest || day < earliest) earliest = day;
  }
  return earliest;
}

/** What `/api/usage` returns: the owner's tracked records for the dashboard window. */
export interface UsageReport {
  available: boolean;
  generatedAt: string;
  windowStart: string;
  events: UsageEvent[];
  truncated: boolean;
  conversations: { id: string; title: string }[];
  /**
   * Official OpenAI billing (Costs API) is not connected in this version. When added, it will
   * read only this app's OpenAI project (project_ids filter), never organization-wide totals.
   */
  billing: { connected: false };
}

// ---------------------------------------------------------------------------------------------
// Prices: dollar estimates are shown only for models with a verified price.
// ---------------------------------------------------------------------------------------------

/** USD per 1M tokens, copied from OpenAI's pricing page, with where and when it was checked. */
export interface ModelPrice {
  inputPerMillion: number;
  cachedInputPerMillion: number;
  outputPerMillion: number;
  /** Required only when cache-write tokens occur; otherwise no estimate is made. */
  cacheWritePerMillion?: number;
  source: string;
  verifiedOn: string;
}

/**
 * Intentionally empty: no model price has been verified for this project yet, so the
 * dashboard shows token counts only. Add an entry only from OpenAI's official pricing page.
 */
export const VERIFIED_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {};

/**
 * Estimated USD cost of reported tokens for one model, or null when the price is not verified
 * or a needed rate is missing. Cached and cache-write tokens are part of input tokens and are
 * priced separately, never twice. Reasoning tokens are part of output tokens.
 */
export function estimateCost(
  totals: Pick<
    UsageTotals,
    "inputTokens" | "cachedInputTokens" | "cacheWriteTokens" | "outputTokens"
  >,
  price: ModelPrice | undefined,
): number | null {
  if (!price) return null;
  if (totals.cacheWriteTokens > 0 && price.cacheWritePerMillion === undefined) return null;
  const uncached = Math.max(
    0,
    totals.inputTokens - totals.cachedInputTokens - totals.cacheWriteTokens,
  );
  const dollars =
    uncached * price.inputPerMillion +
    totals.cachedInputTokens * price.cachedInputPerMillion +
    totals.cacheWriteTokens * (price.cacheWritePerMillion ?? 0) +
    totals.outputTokens * price.outputPerMillion;
  return dollars / 1_000_000;
}

// ---------------------------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------------------------

export const BUDGET_WARNING_RATIO = 0.8;

export type BudgetState = "none" | "ok" | "warning" | "reached";

/** Compare month-to-date usage with the owner's monthly limit. Informational only. */
export function budgetStatus(
  used: number,
  limit: number | null,
): { state: BudgetState; ratio: number | null } {
  if (!limit || limit <= 0) return { state: "none", ratio: null };
  const ratio = used / limit;
  return {
    state: ratio >= 1 ? "reached" : ratio >= BUDGET_WARNING_RATIO ? "warning" : "ok",
    ratio,
  };
}

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

export function formatCount(value: number): string {
  if (value < 10_000) return value.toLocaleString("en-US");
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(
    value,
  );
}
