import { queryOptions, useQuery } from "@tanstack/react-query";

import { authorizedFetch } from "@/lib/api-client";
import type { BillingReport } from "@/lib/billing";
import {
  budgetStatus,
  eventsInRange,
  sumUsage,
  type BudgetState,
  type UsageReport,
} from "@/lib/usage";
import { useSettings } from "@/hooks/use-settings";

export async function fetchUsageReport(): Promise<UsageReport> {
  const response = await authorizedFetch("/api/usage");
  const body = (await response.json().catch(() => null)) as
    (UsageReport & { error?: string }) | null;
  if (!response.ok || !body) {
    throw new Error(body?.error ?? "Usage data could not be loaded. Please try again.");
  }
  return body;
}

export const usageQueryOptions = queryOptions({
  queryKey: ["usage"],
  queryFn: fetchUsageReport,
  staleTime: 30_000,
  retry: 1,
});

export interface BudgetSummary {
  state: BudgetState;
  used: number;
  limit: number | null;
  ratio: number | null;
}

/** Month-to-date tracked tokens against the owner's monthly budget (UTC month). */
export function summarizeBudget(
  report: UsageReport | undefined,
  limit: number | null,
  now = new Date(),
): BudgetSummary {
  const used = report?.available
    ? sumUsage(eventsInRange(report.events, "month", now)).totalTokens
    : 0;
  const status = report?.available ? budgetStatus(used, limit) : budgetStatus(0, null);
  return { ...status, used, limit };
}

/** Budget state for banners. Never blocks or changes anything; it only informs. */
export function useBudget(): BudgetSummary {
  const settings = useSettings();
  const { data } = useQuery({
    ...usageQueryOptions,
    enabled: settings.monthlyTokenBudget !== null,
  });
  return summarizeBudget(data, settings.monthlyTokenBudget);
}

export async function fetchBillingReport(): Promise<BillingReport> {
  const response = await authorizedFetch("/api/billing");
  const body = (await response.json().catch(() => null)) as
    (BillingReport & { error?: string }) | null;
  if (!response.ok || !body) {
    throw new Error(body?.error ?? "OpenAI billing could not be loaded. Please try again.");
  }
  return body;
}

/** Official OpenAI costs for the Usta project; the server caches for about 10 minutes. */
export const billingQueryOptions = queryOptions({
  queryKey: ["billing"],
  queryFn: fetchBillingReport,
  staleTime: 5 * 60_000,
  retry: false,
});
