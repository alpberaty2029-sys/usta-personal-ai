/**
 * Official OpenAI billing for the Usta project only: shared types, response validation and
 * aggregation. Pure functions, used by the server route and the dashboard.
 *
 * Verified against OpenAI's OpenAPI spec (openai/openai-openapi ec0d6ee, 2026-12-16):
 * GET /v1/organization/costs and /v1/organization/usage/completions return pages of daily
 * buckets `{ start_time, end_time, results[] }`. With `group_by=project_id`, every result
 * carries its `project_id`; cost results carry `amount: { value, currency }`.
 */
import { rangeStart, type UsageRange } from "@/lib/usage";

export type BillingStatus =
  | "connected"
  | "not_configured"
  | "permission_denied"
  | "project_not_found"
  | "project_archived"
  | "scope_unverified"
  | "rate_limited"
  | "unavailable";

export const BILLING_MESSAGES: Record<Exclude<BillingStatus, "connected">, string> = {
  not_configured:
    "Official billing isn't connected. Add OPENAI_ADMIN_KEY and OPENAI_PROJECT_ID to the project's secrets.",
  permission_denied:
    "OpenAI refused the Admin key. Check that it is active and allowed to read usage and costs.",
  project_not_found:
    "OPENAI_PROJECT_ID was not found in the Admin key's OpenAI organization, so no billing data is shown.",
  project_archived: "The configured OpenAI project is archived, so no billing data is shown.",
  scope_unverified:
    "Billing is hidden because OpenAI's response could not be confirmed to cover only the Usta project.",
  rate_limited: "OpenAI is limiting billing requests right now. Try again in a few minutes.",
  unavailable: "OpenAI billing data is unavailable right now. Try again later.",
};

export interface DailyCostLine {
  /** UTC day, YYYY-MM-DD. */
  date: string;
  /** OpenAI's line item, e.g. "gpt-6.2-sol, input"; "Other" when OpenAI gives none. */
  lineItem: string;
  amount: number;
}

export interface DailyModelUsage {
  date: string;
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  requests: number;
}

/** What `/api/billing` returns. Never contains keys, the project ID or raw OpenAI data. */
export interface BillingReport {
  status: BillingStatus;
  message: string | null;
  projectName: string | null;
  currency: string | null;
  fetchedAt: string;
  windowStart: string;
  costs: DailyCostLine[];
  /** OpenAI-reported token usage for the project; null when it could not be loaded. */
  usage: DailyModelUsage[] | null;
}

export function billingFailure(
  status: Exclude<BillingStatus, "connected">,
  now: Date,
  windowStart: Date,
): BillingReport {
  return {
    status,
    message: BILLING_MESSAGES[status],
    projectName: null,
    currency: null,
    fetchedAt: now.toISOString(),
    windowStart: windowStart.toISOString(),
    costs: [],
    usage: null,
  };
}

/** OpenAI project IDs look like `proj_` followed by letters and digits. */
export function isValidProjectId(value: string | null | undefined): value is string {
  return typeof value === "string" && /^proj_[A-Za-z0-9]{4,64}$/.test(value);
}

interface Bucket {
  start_time?: unknown;
  results?: unknown;
}

function bucketsOf(pages: unknown[]): Bucket[] | null {
  const buckets: Bucket[] = [];
  for (const page of pages) {
    const data = (page as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) return null;
    buckets.push(...(data as Bucket[]));
  }
  return buckets;
}

function bucketDay(bucket: Bucket): string | null {
  return typeof bucket.start_time === "number" && Number.isFinite(bucket.start_time)
    ? new Date(bucket.start_time * 1000).toISOString().slice(0, 10)
    : null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; reason: "scope" | "shape" };

/**
 * Validate Costs API pages. Fails closed: any result not tagged with the configured project
 * (missing or different `project_id`) rejects the whole response.
 */
export function parseCostPages(
  pages: unknown[],
  projectId: string,
): ParseResult<{ lines: DailyCostLine[]; currency: string | null }> {
  const buckets = bucketsOf(pages);
  if (!buckets) return { ok: false, reason: "shape" };
  const totals = new Map<string, DailyCostLine>();
  const currencies = new Set<string>();
  for (const bucket of buckets) {
    const date = bucketDay(bucket);
    if (!date || !Array.isArray(bucket.results)) return { ok: false, reason: "shape" };
    for (const raw of bucket.results as unknown[]) {
      const result = raw as {
        project_id?: unknown;
        line_item?: unknown;
        amount?: { value?: unknown; currency?: unknown } | null;
      } | null;
      if (!result || result.project_id !== projectId) return { ok: false, reason: "scope" };
      const value = result.amount?.value;
      const currency = result.amount?.currency;
      if (typeof value !== "number" || !Number.isFinite(value) || typeof currency !== "string") {
        return { ok: false, reason: "shape" };
      }
      currencies.add(currency.toLowerCase());
      const lineItem =
        typeof result.line_item === "string" && result.line_item.trim()
          ? result.line_item.trim().slice(0, 120)
          : "Other";
      const key = `${date}\u0000${lineItem}`;
      const existing = totals.get(key);
      if (existing) existing.amount += value;
      else totals.set(key, { date, lineItem, amount: value });
    }
  }
  // Mixed currencies cannot be summed honestly.
  if (currencies.size > 1) return { ok: false, reason: "shape" };
  return {
    ok: true,
    value: {
      lines: [...totals.values()].sort(
        (a, b) => a.date.localeCompare(b.date) || a.lineItem.localeCompare(b.lineItem),
      ),
      currency: [...currencies][0] ?? null,
    },
  };
}

/** Validate Usage API (completions) pages, failing closed on any out-of-scope result. */
export function parseUsagePages(
  pages: unknown[],
  projectId: string,
): ParseResult<DailyModelUsage[]> {
  const buckets = bucketsOf(pages);
  if (!buckets) return { ok: false, reason: "shape" };
  const totals = new Map<string, DailyModelUsage>();
  for (const bucket of buckets) {
    const date = bucketDay(bucket);
    if (!date || !Array.isArray(bucket.results)) return { ok: false, reason: "shape" };
    for (const raw of bucket.results as unknown[]) {
      const result = raw as {
        project_id?: unknown;
        model?: unknown;
        input_tokens?: unknown;
        input_cached_tokens?: unknown;
        output_tokens?: unknown;
        num_model_requests?: unknown;
      } | null;
      if (!result || result.project_id !== projectId) return { ok: false, reason: "scope" };
      const model =
        typeof result.model === "string" && result.model ? result.model.slice(0, 100) : "Other";
      const key = `${date}\u0000${model}`;
      const row = totals.get(key) ?? {
        date,
        model,
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        requests: 0,
      };
      row.inputTokens += count(result.input_tokens);
      row.cachedInputTokens += count(result.input_cached_tokens);
      row.outputTokens += count(result.output_tokens);
      row.requests += count(result.num_model_requests);
      totals.set(key, row);
    }
  }
  return {
    ok: true,
    value: [...totals.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.model.localeCompare(b.model),
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Aggregation for the dashboard
// ---------------------------------------------------------------------------------------------

function inRange(date: string, range: UsageRange, now: Date): boolean {
  return (
    date >= rangeStart(range, now).toISOString().slice(0, 10) &&
    date <= now.toISOString().slice(0, 10)
  );
}

export function costTotal(lines: DailyCostLine[], range: UsageRange, now: Date): number {
  return lines
    .filter((line) => inRange(line.date, range, now))
    .reduce((sum, line) => sum + line.amount, 0);
}

/** One entry per UTC day of the range that OpenAI reported (days with no charges show 0). */
export function dailyCosts(
  lines: DailyCostLine[],
  range: UsageRange,
  now: Date,
  windowStart: string,
): { date: string; amount: number }[] {
  const first = Math.max(rangeStart(range, now).getTime(), Date.parse(windowStart));
  const last = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = new Map<string, number>();
  for (let time = first; time <= last; time += 86_400_000) {
    days.set(new Date(time).toISOString().slice(0, 10), 0);
  }
  for (const line of lines) {
    if (days.has(line.date)) days.set(line.date, (days.get(line.date) ?? 0) + line.amount);
  }
  return [...days.entries()].map(([date, amount]) => ({ date, amount }));
}

export function costsByLineItem(
  lines: DailyCostLine[],
  range: UsageRange,
  now: Date,
): { lineItem: string; amount: number }[] {
  const totals = new Map<string, number>();
  for (const line of lines) {
    if (!inRange(line.date, range, now)) continue;
    totals.set(line.lineItem, (totals.get(line.lineItem) ?? 0) + line.amount);
  }
  return [...totals.entries()]
    .map(([lineItem, amount]) => ({ lineItem, amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function officialUsageByModel(
  usage: DailyModelUsage[],
  range: UsageRange,
  now: Date,
): Omit<DailyModelUsage, "date">[] {
  const totals = new Map<string, Omit<DailyModelUsage, "date">>();
  for (const row of usage) {
    if (!inRange(row.date, range, now)) continue;
    const total = totals.get(row.model) ?? {
      model: row.model,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      requests: 0,
    };
    total.inputTokens += row.inputTokens;
    total.cachedInputTokens += row.cachedInputTokens;
    total.outputTokens += row.outputTokens;
    total.requests += row.requests;
    totals.set(row.model, total);
  }
  return [...totals.values()].sort(
    (a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens),
  );
}

/** Money as reported by OpenAI, e.g. "$12.34"; tiny non-zero amounts show as "< $0.01". */
export function formatMoney(amount: number, currency: string | null): string {
  const code = (currency ?? "usd").toUpperCase();
  const format = (value: number) => {
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
        minimumFractionDigits: 2,
      }).format(value);
    } catch {
      return `${value.toFixed(2)} ${code}`;
    }
  };
  if (amount > 0 && amount < 0.01) return `< ${format(0.01)}`;
  return format(amount);
}
