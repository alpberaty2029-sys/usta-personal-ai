import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { BarChart3, Clock, KeyRound, Loader2, ShieldAlert, Table2, WifiOff } from "lucide-react";

import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import {
  costTotal,
  costsByLineItem,
  dailyCosts,
  formatMoney,
  officialUsageByModel,
  type BillingReport,
  type BillingStatus,
} from "@/lib/billing";
import { formatCount, USAGE_RANGES, type UsageRange } from "@/lib/usage";

export interface BillingState {
  report: BillingReport | undefined;
  loading: boolean;
  error: string | null;
}

interface BillingSectionProps {
  billing: BillingState;
  range: UsageRange;
  now: Date;
  /** Usta's tracked tokens per model for the same range, for side-by-side comparison. */
  trackedTokensByModel: Map<string, number>;
}

function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

const STATUS_ICON: Record<Exclude<BillingStatus, "connected">, typeof KeyRound> = {
  not_configured: KeyRound,
  permission_denied: ShieldAlert,
  project_not_found: ShieldAlert,
  project_archived: ShieldAlert,
  scope_unverified: ShieldAlert,
  rate_limited: Clock,
  unavailable: WifiOff,
};

const chartConfig = { amount: { label: "Cost", color: "var(--primary)" } } satisfies ChartConfig;

function Header({ projectName }: { projectName?: string | null }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold">Actual costs</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Billed amounts from OpenAI for the Usta project only. Separate from Usta's own tracked
          estimates.
        </p>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-accent/40 px-2.5 py-1 text-[11px] font-medium">
        <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
        Actual · OpenAI billing{projectName ? ` · ${projectName}` : ""}
      </span>
    </div>
  );
}

export function BillingSection({ billing, range, now, trackedTokensByModel }: BillingSectionProps) {
  const [asTable, setAsTable] = useState(false);
  const report = billing.report;
  const connected = report?.status === "connected";
  const currency = report?.currency ?? null;
  const rangeName = USAGE_RANGES.find((option) => option.id === range)?.name ?? "";

  const days = useMemo(
    () => (connected && report ? dailyCosts(report.costs, range, now, report.windowStart) : []),
    [connected, report, range, now],
  );
  const lineItems = useMemo(
    () => (connected && report ? costsByLineItem(report.costs, range, now) : []),
    [connected, report, range, now],
  );
  const official = useMemo(
    () => (connected && report?.usage ? officialUsageByModel(report.usage, range, now) : []),
    [connected, report, range, now],
  );

  let body: React.ReactNode;
  if (billing.loading) {
    body = (
      <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading OpenAI billing…
      </p>
    );
  } else if (billing.error || !report) {
    body = (
      <div role="alert" className="flex gap-3 rounded-xl border bg-background/60 p-4 text-sm">
        <WifiOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="text-muted-foreground">
          {billing.error ?? "OpenAI billing could not be loaded."} Tracked usage below is
          unaffected.
        </p>
      </div>
    );
  } else if (report.status !== "connected") {
    const Icon = STATUS_ICON[report.status];
    body = (
      <div
        role="status"
        data-billing-status={report.status}
        className="flex gap-3 rounded-xl border bg-background/60 p-4 text-sm"
      >
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="font-medium">
            {report.status === "not_configured" ? "Billing not connected" : "Billing unavailable"}
          </p>
          <p className="mt-1 leading-6 text-muted-foreground">{report.message}</p>
          <p className="mt-1 text-xs text-muted-foreground">No dollar amounts are shown.</p>
        </div>
      </div>
    );
  } else {
    const total = costTotal(report.costs, range, now);
    const month = costTotal(report.costs, "month", now);
    const max = Math.max(...lineItems.map((item) => item.amount), 0);
    const hasCosts = days.some((day) => day.amount !== 0);
    body = (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-background/60 p-4">
            <p className="text-xs font-medium text-muted-foreground">Spent · {rangeName}</p>
            <p className="mt-2 text-2xl font-semibold tracking-[-0.03em]">
              {formatMoney(total, currency)}
            </p>
          </div>
          <div className="rounded-xl bg-background/60 p-4">
            <p className="text-xs font-medium text-muted-foreground">This month</p>
            <p className="mt-2 text-2xl font-semibold tracking-[-0.03em]">
              {formatMoney(month, currency)}
            </p>
          </div>
          <div className="col-span-2 rounded-xl bg-background/60 p-4 sm:col-span-1">
            <p className="text-xs font-medium text-muted-foreground">Updated</p>
            <p className="mt-2 text-sm font-medium">
              {new Date(report.fetchedAt).toLocaleTimeString("en-US", {
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
                timeZone: "UTC",
              })}{" "}
              UTC
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              OpenAI can take a few hours to report costs.
            </p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-muted-foreground">Cost per day (UTC)</h3>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-xs text-muted-foreground"
              aria-pressed={asTable}
              aria-label={asTable ? "Show cost chart" : "Show cost table"}
              onClick={() => setAsTable((value) => !value)}
            >
              {asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
              {asTable ? "Chart" : "Table"}
            </Button>
          </div>
          {!hasCosts ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              OpenAI reports no charges for this project in this period.
            </p>
          ) : asTable ? (
            <table className="mt-2 w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">Day (UTC)</th>
                  <th className="pb-2 text-right font-medium">Cost</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {days.map((day) => (
                  <tr key={day.date} className="border-t border-border/60">
                    <td className="py-2">{dayLabel(day.date)}</td>
                    <td className="py-2 text-right">{formatMoney(day.amount, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <ChartContainer config={chartConfig} className="mt-2 aspect-auto h-52 w-full">
              <BarChart data={days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
                  tickFormatter={dayLabel}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={52}
                  tickFormatter={(value: number) => formatMoney(value, currency)}
                />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                  content={({ active, payload }) => {
                    const day = active
                      ? (payload?.[0]?.payload as { date: string; amount: number } | undefined)
                      : undefined;
                    if (!day) return null;
                    return (
                      <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl">
                        <p className="text-sm font-semibold">{formatMoney(day.amount, currency)}</p>
                        <p className="mt-0.5 text-muted-foreground">{dayLabel(day.date)} (UTC)</p>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="amount"
                  fill="var(--color-amount)"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                />
              </BarChart>
            </ChartContainer>
          )}
        </div>

        {lineItems.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold text-muted-foreground">By line item</h3>
            <ul className="mt-3 space-y-3">
              {lineItems.slice(0, 8).map((item) => (
                <li key={item.lineItem}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{item.lineItem}</span>
                    <span className="shrink-0 font-medium tabular-nums">
                      {formatMoney(item.amount, currency)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-2 rounded-full bg-accent/50" aria-hidden="true">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{
                        width: `${max > 0 ? Math.max(1.5, (Math.max(item.amount, 0) / max) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
            {lineItems.length > 8 && (
              <p className="mt-2 text-[11px] text-muted-foreground">
                {lineItems.length - 8} smaller line items not listed; they are included in the
                totals.
              </p>
            )}
          </div>
        )}

        <div>
          <h3 className="text-xs font-semibold text-muted-foreground">Tokens by model</h3>
          {report.usage === null ? (
            <p className="mt-2 text-sm text-muted-foreground">
              OpenAI's official token usage is unavailable right now. Costs above are unaffected.
            </p>
          ) : official.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              OpenAI reports no token usage for this project in this period.
            </p>
          ) : (
            <table className="mt-2 w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="pb-2 font-medium">Model</th>
                  <th className="pb-2 text-right font-medium">OpenAI (official)</th>
                  <th className="pb-2 text-right font-medium">Tracked by Usta</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {official.map((row) => (
                  <tr key={row.model} className="border-t border-border/60">
                    <td className="py-2">{row.model}</td>
                    <td className="py-2 text-right">
                      {formatCount(row.inputTokens + row.outputTokens)}
                    </td>
                    <td className="py-2 text-right text-muted-foreground">
                      {trackedTokensByModel.has(row.model)
                        ? formatCount(trackedTokensByModel.get(row.model) ?? 0)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Actual costs from OpenAI billing"
      className="rounded-2xl border border-primary/20 bg-card/45 p-5 sm:p-6"
    >
      <Header projectName={connected ? report?.projectName : null} />
      <div className="mt-5">{body}</div>
    </section>
  );
}
