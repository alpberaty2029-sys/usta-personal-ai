import {
  billingFailure,
  isValidProjectId,
  parseCostPages,
  parseUsagePages,
  type BillingReport,
  type BillingStatus,
} from "@/lib/billing";
import { getOpenAIAdminKey, getOpenAIProjectId } from "@/lib/openai.server";
import { usageWindowStart } from "@/lib/usage";

const OPENAI_API = "https://api.openai.com/v1";
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_PAGES = 5;
const CACHE_OK_MS = 10 * 60_000;
const CACHE_ERROR_MS = 60_000;

type Failure = Exclude<BillingStatus, "connected">;

class BillingError extends Error {
  constructor(readonly status: Failure) {
    super(status);
  }
}

/** Map an OpenAI HTTP status to a safe outcome. Upstream bodies are never read or passed on. */
function failureFor(httpStatus: number): Failure {
  if (httpStatus === 401 || httpStatus === 403) return "permission_denied";
  if (httpStatus === 404) return "project_not_found";
  if (httpStatus === 429) return "rate_limited";
  return "unavailable";
}

async function adminGet(
  adminKey: string,
  path: string,
  params: [string, string][] = [],
): Promise<unknown> {
  const url = new URL(`${OPENAI_API}${path}`);
  for (const [name, value] of params) url.searchParams.append(name, value);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${adminKey}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new BillingError("unavailable");
  }
  if (!response.ok) {
    // Discard the body without reading it into anything that could reach a log or the browser.
    void response.body?.cancel().catch(() => undefined);
    throw new BillingError(failureFor(response.status));
  }
  try {
    return await response.json();
  } catch {
    throw new BillingError("unavailable");
  }
}

/** Fetch every page of a time-bucketed admin endpoint, always filtered to one project. */
async function fetchPages(
  adminKey: string,
  path: string,
  projectId: string,
  params: [string, string][],
): Promise<unknown[]> {
  const pages: unknown[] = [];
  let cursor: string | null = null;
  for (let index = 0; index < MAX_PAGES; index += 1) {
    const page = await adminGet(adminKey, path, [
      ["project_ids", projectId],
      ...params,
      ...(cursor ? ([["page", cursor]] as [string, string][]) : []),
    ]);
    pages.push(page);
    const { has_more: hasMore, next_page: nextPage } = (page ?? {}) as {
      has_more?: unknown;
      next_page?: unknown;
    };
    if (hasMore !== true) return pages;
    if (typeof nextPage !== "string" || !nextPage) throw new BillingError("unavailable");
    cursor = nextPage;
  }
  // More pages than expected for at most 31 daily buckets: refuse rather than show a partial total.
  throw new BillingError("unavailable");
}

/**
 * Confirm the configured project exists in the Admin key's organization and is active.
 * The Admin API only returns projects in the key's own organization, so success proves both.
 */
async function verifyProject(adminKey: string, projectId: string): Promise<string> {
  const project = (await adminGet(
    adminKey,
    `/organization/projects/${encodeURIComponent(projectId)}`,
  )) as { object?: unknown; id?: unknown; name?: unknown; status?: unknown } | null;
  if (!project || project.object !== "organization.project" || project.id !== projectId) {
    throw new BillingError("scope_unverified");
  }
  if (project.status === "archived") throw new BillingError("project_archived");
  return typeof project.name === "string" && project.name.trim()
    ? project.name.trim().slice(0, 80)
    : "OpenAI project";
}

async function fetchBilling(now: Date): Promise<BillingReport> {
  const windowStart = usageWindowStart(now);
  const adminKey = getOpenAIAdminKey();
  const projectId = getOpenAIProjectId();
  // Without both, no request is made at all, so organization-wide data can never be fetched.
  if (!adminKey || !isValidProjectId(projectId)) {
    return billingFailure("not_configured", now, windowStart);
  }

  const startTime = String(Math.floor(windowStart.getTime() / 1000));
  const endTime = String(
    Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) / 1000),
  );
  const timeParams: [string, string][] = [
    ["start_time", startTime],
    ["end_time", endTime],
    ["bucket_width", "1d"],
    ["limit", "31"],
  ];

  try {
    const projectName = await verifyProject(adminKey, projectId);

    const costs = parseCostPages(
      await fetchPages(adminKey, "/organization/costs", projectId, [
        ...timeParams,
        ["group_by", "project_id"],
        ["group_by", "line_item"],
      ]),
      projectId,
    );
    if (!costs.ok) {
      throw new BillingError(costs.reason === "scope" ? "scope_unverified" : "unavailable");
    }

    // Official token usage is secondary: if it fails, costs still show. A scope problem,
    // however, means the response cannot be trusted, so everything is hidden.
    let usage: BillingReport["usage"] = null;
    try {
      const parsed = parseUsagePages(
        await fetchPages(adminKey, "/organization/usage/completions", projectId, [
          ...timeParams,
          ["group_by", "project_id"],
          ["group_by", "model"],
        ]),
        projectId,
      );
      if (!parsed.ok && parsed.reason === "scope") throw new BillingError("scope_unverified");
      usage = parsed.ok ? parsed.value : null;
    } catch (error) {
      if (error instanceof BillingError && error.status === "scope_unverified") throw error;
      usage = null;
    }

    return {
      status: "connected",
      message: null,
      projectName,
      currency: costs.value.currency,
      fetchedAt: now.toISOString(),
      windowStart: windowStart.toISOString(),
      costs: costs.value.lines,
      usage,
    };
  } catch (error) {
    return billingFailure(
      error instanceof BillingError ? error.status : "unavailable",
      now,
      windowStart,
    );
  }
}

let cache: { key: string; expires: number; report: BillingReport } | null = null;

/**
 * Billing for the configured project, cached briefly (OpenAI updates costs slowly and rate-limits
 * these endpoints). The cache key is the project ID only; no secret is stored with it.
 */
export async function loadBilling(now = new Date()): Promise<BillingReport> {
  const key = `${getOpenAIProjectId() ?? ""}|${getOpenAIAdminKey() ? "key" : "nokey"}`;
  if (cache && cache.key === key && cache.expires > now.getTime()) return cache.report;
  const report = await fetchBilling(now);
  cache = {
    key,
    expires: now.getTime() + (report.status === "connected" ? CACHE_OK_MS : CACHE_ERROR_MS),
    report,
  };
  return report;
}

/** For tests. */
export function clearBillingCache() {
  cache = null;
}
