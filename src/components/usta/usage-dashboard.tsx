import { useMemo, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  OctagonAlert,
  Table2,
  BarChart3,
  Gauge,
} from "lucide-react";

import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MODEL_OPTIONS } from "@/lib/chat-types";
import {
  budgetStatus,
  dailyUsage,
  estimateCost,
  eventsInRange,
  formatCount,
  sumUsage,
  trackingStart,
  USAGE_FEATURES,
  USAGE_RANGES,
  usageByConversation,
  usageByModel,
  usageByFeature,
  VERIFIED_MODEL_PRICES,
  type DailyUsage,
  type ModelPrice,
  type UsageRange,
  type UsageReport,
} from "@/lib/usage";
import { cn } from "@/lib/utils";
import { BillingSection, type BillingState } from "@/components/usta/billing-section";

const STATUS_COLOR = { warning: "#fbb315", critical: "#dc3c3d" } as const;

interface UsageDashboardProps {
  report: UsageReport;
  now: Date;
  budgetLimit: number | null;
  onBudgetChange: (limit: number | null) => Promise<void> | void;
  refreshing?: boolean;
  prices?: Readonly<Record<string, ModelPrice>>;
  /** Official OpenAI billing for the Usta project; shown separately from tracked estimates. */
  billing?: BillingState;
}

function modelName(id: string): string {
  return MODEL_OPTIONS.find((model) => model.id === id)?.name ?? id;
}

function dayLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function full(value: number): string {
  return value.toLocaleString("en-US");
}

function SourceBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
      <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
      Tracked by Usta · tokens reported by OpenAI
    </span>
  );
}

function Card({
  title,
  description,
  children,
  className,
  action,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <section className={cn("rounded-2xl border bg-card/45 p-5 sm:p-6", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>
          )}
        </div>
        {action}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function StatTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-2xl border bg-card/45 p-4 sm:p-5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-[-0.03em] sm:text-[1.7rem]">{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-4 text-muted-foreground">{detail}</p>}
    </div>
  );
}

function BudgetCard({
  used,
  limit,
  onChange,
}: {
  used: number;
  limit: number | null;
  onChange: (limit: number | null) => Promise<void> | void;
}) {
  const [draft, setDraft] = useState(limit ? String(limit) : "");
  const [saving, setSaving] = useState(false);
  const { state, ratio } = budgetStatus(used, limit);
  const percent = ratio === null ? 0 : Math.round(ratio * 100);
  const fill =
    state === "reached"
      ? STATUS_COLOR.critical
      : state === "warning"
        ? STATUS_COLOR.warning
        : "var(--primary)";

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number(draft.replace(/[\s,._]/g, ""));
    setSaving(true);
    try {
      await onChange(Number.isInteger(parsed) && parsed > 0 ? parsed : null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card
      title="Monthly token budget"
      description="A personal limit for warnings only. Usta never blocks messages or changes your model."
    >
      {limit ? (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm">
              <span className="text-2xl font-semibold tracking-[-0.03em]">{formatCount(used)}</span>
              <span className="text-muted-foreground"> of {formatCount(limit)} tokens</span>
            </p>
            <p className="flex items-center gap-1.5 text-xs font-medium">
              {state === "reached" ? (
                <OctagonAlert className="size-3.5" style={{ color: STATUS_COLOR.critical }} />
              ) : state === "warning" ? (
                <AlertTriangle className="size-3.5" style={{ color: STATUS_COLOR.warning }} />
              ) : (
                <CheckCircle2 className="size-3.5 text-primary" />
              )}
              {state === "reached"
                ? "Limit reached"
                : state === "warning"
                  ? "Approaching limit"
                  : "Within budget"}{" "}
              · {percent}%
            </p>
          </div>
          <div
            role="meter"
            aria-label="Monthly token budget used"
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-valuenow={Math.min(used, limit)}
            aria-valuetext={`${full(used)} of ${full(limit)} tokens (${percent}%)`}
            className="mt-3 h-2 overflow-hidden rounded-full bg-accent"
          >
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{ width: `${Math.min(100, percent)}%`, background: fill }}
            />
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Warning at 80%. Counts tokens tracked this calendar month (UTC).
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No limit set. {formatCount(used)} tokens tracked this month.
        </p>
      )}
      <form onSubmit={(event) => void save(event)} className="mt-4 flex flex-wrap gap-2">
        <Input
          inputMode="numeric"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="e.g. 2,000,000"
          aria-label="Monthly token limit"
          className="h-9 max-w-[12rem] bg-background"
        />
        <Button type="submit" size="sm" disabled={saving}>
          {limit ? "Update limit" : "Set limit"}
        </Button>
        {limit && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => {
              setDraft("");
              void onChange(null);
            }}
          >
            Remove limit
          </Button>
        )}
      </form>
    </Card>
  );
}

const chartConfig = {
  totalTokens: { label: "Tokens", color: "var(--primary)" },
} satisfies ChartConfig;

function DailyTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: DailyUsage }[];
}) {
  const day = active ? payload?.[0]?.payload : undefined;
  if (!day) return null;
  return (
    <div className="rounded-lg border bg-popover px-3 py-2 text-xs shadow-xl">
      <p className="text-sm font-semibold">{full(day.totalTokens)} tokens</p>
      <p className="mt-0.5 text-muted-foreground">{dayLabel(day.date)} (UTC)</p>
      <p className="mt-1.5 text-muted-foreground">
        {full(day.inputTokens)} input · {full(day.outputTokens)} output · {day.requests}{" "}
        {day.requests === 1 ? "request" : "requests"}
      </p>
    </div>
  );
}

function DailyChart({ days }: { days: DailyUsage[] }) {
  const [asTable, setAsTable] = useState(false);
  const hasTokens = days.some((day) => day.totalTokens > 0);
  return (
    <Card
      title="Tokens per day"
      description="Reported tokens per UTC day, from when tracking started."
      action={
        days.length > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-xs text-muted-foreground"
            onClick={() => setAsTable((value) => !value)}
            aria-pressed={asTable}
          >
            {asTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
            {asTable ? "Chart" : "Table"}
          </Button>
        ) : undefined
      }
    >
      {days.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No usage recorded in this period.
        </p>
      ) : asTable ? (
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="pb-2 font-medium">Day (UTC)</th>
                <th className="pb-2 text-right font-medium">Tokens</th>
                <th className="pb-2 text-right font-medium">Input</th>
                <th className="pb-2 text-right font-medium">Output</th>
                <th className="pb-2 text-right font-medium">Requests</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {days.map((day) => (
                <tr key={day.date} className="border-t border-border/60">
                  <td className="py-2">{dayLabel(day.date)}</td>
                  <td className="py-2 text-right">{full(day.totalTokens)}</td>
                  <td className="py-2 text-right">{full(day.inputTokens)}</td>
                  <td className="py-2 text-right">{full(day.outputTokens)}</td>
                  <td className="py-2 text-right">{day.requests}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !hasTokens ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          No tokens reported in this period.
        </p>
      ) : (
        <ChartContainer config={chartConfig} className="aspect-auto h-64 w-full">
          <BarChart data={days} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="" />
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
              width={44}
              tickFormatter={(value: number) => formatCount(value)}
            />
            <ChartTooltip
              cursor={{ fill: "var(--muted)", opacity: 0.5 }}
              content={<DailyTooltip />}
            />
            <Bar
              dataKey="totalTokens"
              name="Tokens"
              fill="var(--color-totalTokens)"
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
            />
          </BarChart>
        </ChartContainer>
      )}
    </Card>
  );
}

function RankedBars({
  rows,
}: {
  rows: { key: string; label: string; value: number; detail: string; href?: string }[];
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-4">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {row.href ? (
              <Link
                to="/chat/$threadId"
                params={{ threadId: row.href }}
                className="min-w-0 truncate hover:text-primary"
              >
                {row.label}
              </Link>
            ) : (
              <span className="min-w-0 truncate">{row.label}</span>
            )}
            <span className="shrink-0 font-medium tabular-nums">{formatCount(row.value)}</span>
          </div>
          <div className="mt-1.5 h-2 rounded-full bg-accent/50" aria-hidden="true">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.max(1.5, (row.value / max) * 100)}%` }}
            />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">{row.detail}</p>
        </li>
      ))}
    </ul>
  );
}

export function UsageDashboard({
  report,
  now,
  budgetLimit,
  onBudgetChange,
  refreshing = false,
  prices = VERIFIED_MODEL_PRICES,
  billing,
}: UsageDashboardProps) {
  const [range, setRange] = useState<UsageRange>("month");
  const since = useMemo(() => trackingStart(report.events), [report.events]);
  const events = useMemo(
    () => eventsInRange(report.events, range, now),
    [report.events, range, now],
  );
  const totals = useMemo(() => sumUsage(events), [events]);
  const monthTokens = useMemo(
    () => sumUsage(eventsInRange(report.events, "month", now)).totalTokens,
    [report.events, now],
  );
  const days = useMemo(
    () => dailyUsage(report.events, range, now, since),
    [report.events, range, now, since],
  );
  const models = useMemo(() => usageByModel(events), [events]);
  const features = useMemo(() => usageByFeature(events), [events]);
  const conversations = useMemo(() => usageByConversation(events).slice(0, 8), [events]);
  const titles = useMemo(
    () =>
      new Map(report.conversations.map((conversation) => [conversation.id, conversation.title])),
    [report.conversations],
  );
  const modelCosts = models.map((model) => ({
    model: model.key,
    cost: estimateCost(model, prices[model.key]),
  }));
  const anyEstimate = modelCosts.some((item) => item.cost !== null);
  const trackedTokensByModel = useMemo(
    () => new Map(models.map((model) => [model.key, model.totalTokens])),
    [models],
  );
  const billingSection = billing ? (
    <BillingSection
      billing={billing}
      range={since ? range : "month"}
      now={now}
      trackedTokensByModel={trackedTokensByModel}
    />
  ) : null;
  const tokenModels = models.filter(
    (model) => model.reportedRequests > 0 || model.unreportedRequests > 0,
  );

  if (!since) {
    return (
      <div className="space-y-6">
        {billingSection}
        <BudgetCard used={0} limit={budgetLimit} onChange={onBudgetChange} />
        <section className="rounded-2xl border bg-card/45 px-6 py-14 text-center">
          <Gauge className="mx-auto size-6 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">No usage recorded yet</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
            Token usage appears here after your next message. Earlier activity isn't shown because
            it wasn't tracked.
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className={cn("space-y-6 transition-opacity", refreshing && "opacity-60")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap gap-1 rounded-xl border bg-card/45 p-1"
          role="group"
          aria-label="Time range"
        >
          {USAGE_RANGES.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={range === option.id}
              onClick={() => setRange(option.id)}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                range === option.id
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.name}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Tracking since {dayLabel(since)} · times in UTC
        </p>
      </div>

      {billingSection}

      <div className="flex items-center gap-2 pt-2">
        <h2 className="text-sm font-semibold">Tracked by Usta</h2>
        <span className="text-[11px] text-muted-foreground">
          Tokens OpenAI reported with each response, recorded by Usta · estimates
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Total tokens"
          value={formatCount(totals.totalTokens)}
          detail={`${full(totals.reportedRequests)} reported ${totals.reportedRequests === 1 ? "response" : "responses"}`}
        />
        <StatTile
          label="Input tokens"
          value={formatCount(totals.inputTokens)}
          detail={`${formatCount(totals.cachedInputTokens)} from cache`}
        />
        <StatTile
          label="Output tokens"
          value={formatCount(totals.outputTokens)}
          detail={`${formatCount(totals.reasoningTokens)} reasoning`}
        />
        <StatTile
          label="Requests"
          value={formatCount(totals.requests)}
          detail={
            totals.unreportedRequests
              ? `${totals.unreportedRequests} without reported tokens`
              : "All with reported usage"
          }
        />
      </div>

      <BudgetCard used={monthTokens} limit={budgetLimit} onChange={onBudgetChange} />

      <DailyChart days={days} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="By model" description="Reported tokens for each model in this period.">
          {tokenModels.length ? (
            <RankedBars
              rows={tokenModels.map((model) => ({
                key: model.key,
                label: modelName(model.key),
                value: model.totalTokens,
                detail: `${full(model.requests)} requests · ${formatCount(model.inputTokens)} input · ${formatCount(model.outputTokens)} output${model.reasoningTokens ? ` (${formatCount(model.reasoningTokens)} reasoning)` : ""}`,
              }))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No token usage in this period.</p>
          )}
        </Card>

        <Card title="By feature" description="Where your requests come from.">
          <table className="w-full text-sm">
            <tbody className="tabular-nums">
              {USAGE_FEATURES.map((feature) => {
                const row = features.find((item) => item.key === feature.id);
                return (
                  <tr key={feature.id} className="border-t border-border/60 first:border-t-0">
                    <td className="py-2.5">{feature.name}</td>
                    <td className="py-2.5 text-right text-muted-foreground">
                      {full(row?.requests ?? 0)} {row?.requests === 1 ? "request" : "requests"}
                    </td>
                    <td className="py-2.5 text-right font-medium">
                      {feature.id === "speech"
                        ? `${formatCount(row?.speechCharacters ?? 0)} characters`
                        : `${formatCount(row?.totalTokens ?? 0)} tokens`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="mt-5 grid grid-cols-3 gap-2 text-center">
            {[
              {
                label: "Images",
                value: totals.images,
                detail: `${totals.highDetailImages} HD`,
              },
              { label: "PDFs", value: totals.pdfs, detail: "documents" },
              { label: "Text files", value: totals.textFiles, detail: "documents" },
            ].map((item) => (
              <div key={item.label} className="rounded-xl bg-background/60 px-2 py-3">
                <p className="text-lg font-semibold">{full(item.value)}</p>
                <p className="text-[11px] text-muted-foreground">
                  {item.label} · {item.detail}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-4 text-muted-foreground">
            Image and PDF tokens are included in input tokens; OpenAI does not report them
            separately.
          </p>
        </Card>
      </div>

      <Card
        title="By conversation"
        description="Reported tokens for each conversation in this period, highest first."
      >
        {conversations.length ? (
          <RankedBars
            rows={conversations.map((conversation) => ({
              key: conversation.key,
              label: titles.get(conversation.key) ?? "Deleted conversation",
              value: conversation.totalTokens,
              detail: `${full(conversation.requests)} requests`,
              ...(titles.has(conversation.key) ? { href: conversation.key } : {}),
            }))}
          />
        ) : (
          <p className="text-sm text-muted-foreground">No conversation usage in this period.</p>
        )}
      </Card>

      <Card title="Estimated cost · tracked by Usta">
        {anyEstimate ? (
          <ul className="space-y-2 text-sm">
            {modelCosts.map((item) => (
              <li key={item.model} className="flex justify-between gap-3">
                <span>{modelName(item.model)}</span>
                <span className="font-medium tabular-nums">
                  {item.cost === null
                    ? "Price not verified"
                    : `≈ $${item.cost.toFixed(2)} estimate`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex gap-3 text-sm leading-6">
            <Info className="mt-1 size-4 shrink-0 text-muted-foreground" />
            <p className="text-muted-foreground">
              Dollar amounts are not shown. No model price has been verified for this project, and
              Usta doesn't guess prices. Token counts above are as reported by OpenAI. Official
              billing for this app's OpenAI project can be connected later.
            </p>
          </div>
        )}
      </Card>

      <div className="rounded-2xl border border-dashed px-5 py-4 text-[11px] leading-5 text-muted-foreground">
        <p className="font-medium text-foreground/80">About these numbers</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          <li>
            Tokens come from the usage OpenAI reports with each response, recorded by Usta. They are
            not your OpenAI invoice.
          </li>
          <li>
            Replies stopped before OpenAI reported usage are counted as requests without tokens.
          </li>
          <li>Natural voice is measured in characters, as OpenAI reports for speech.</li>
          {report.truncated && (
            <li>Only the most recent 10,000 records in this window are shown.</li>
          )}
        </ul>
      </div>
    </div>
  );
}
