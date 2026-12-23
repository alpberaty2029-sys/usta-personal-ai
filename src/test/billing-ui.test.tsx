import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

import { BillingSection } from "@/components/usta/billing-section";
import { UsageDashboard } from "@/components/usta/usage-dashboard";
import { BILLING_MESSAGES, type BillingReport, type BillingStatus } from "@/lib/billing";
import type { UsageEvent, UsageReport } from "@/lib/usage";

const NOW = new Date("2026-12-16T12:00:00Z");

const connected: BillingReport = {
  status: "connected",
  message: null,
  projectName: "Usta AI",
  currency: "usd",
  fetchedAt: "2026-12-16T11:55:00.000Z",
  windowStart: "2026-11-17T00:00:00.000Z",
  costs: [
    { date: "2026-12-10", lineItem: "gpt-6.2-sol, input", amount: 2 },
    { date: "2026-12-16", lineItem: "gpt-6.2-sol, output", amount: 1.25 },
    { date: "2026-11-20", lineItem: "gpt-6.2-sol, input", amount: 4 },
  ],
  usage: [
    {
      date: "2026-12-16",
      model: "gpt-6.2-sol",
      inputTokens: 1400,
      cachedInputTokens: 200,
      outputTokens: 300,
      requests: 2,
    },
  ],
};

const event: UsageEvent = {
  createdAt: "2026-12-16T09:00:00Z",
  feature: "chat",
  model: "gpt-6.2-sol",
  status: "completed",
  conversationId: null,
  inputTokens: 1200,
  cachedInputTokens: 200,
  cacheWriteTokens: 0,
  outputTokens: 300,
  reasoningTokens: 100,
  totalTokens: 1500,
  imageCount: 0,
  highDetailImageCount: 0,
  pdfCount: 0,
  textFileCount: 0,
  speechCharacters: 0,
};

const usageReport: UsageReport = {
  available: true,
  generatedAt: NOW.toISOString(),
  windowStart: "2026-11-17T00:00:00Z",
  events: [event],
  truncated: false,
  conversations: [],
  billing: { connected: false },
};

afterEach(cleanup);

function section(
  report: BillingReport | undefined,
  extra: { loading?: boolean; error?: string | null } = {},
) {
  return render(
    <BillingSection
      billing={{ report, loading: extra.loading ?? false, error: extra.error ?? null }}
      range="month"
      now={NOW}
      trackedTokensByModel={new Map([["gpt-6.2-sol", 1500]])}
    />,
  );
}

describe("actual costs", () => {
  it("shows OpenAI-billed amounts for the project, labelled as actual", () => {
    section(connected);
    const region = screen.getByRole("region", { name: "Actual costs from OpenAI billing" });
    expect(within(region).getByText("Actual · OpenAI billing · Usta AI")).toBeVisible();
    expect(within(region).getByText("Spent · This month").nextSibling).toHaveTextContent("$3.25");
    expect(within(region).getByText("This month").nextSibling).toHaveTextContent("$3.25");
    expect(within(region).getByText("11:55 UTC")).toBeVisible();
    expect(within(region).getByText("gpt-6.2-sol, input")).toBeVisible();
  });

  it("compares OpenAI's official tokens with Usta's tracked tokens", () => {
    section(connected);
    const row = screen.getByRole("cell", { name: "gpt-6.2-sol" }).closest("tr")!;
    expect(row).toHaveTextContent("1,700");
    expect(row).toHaveTextContent("1,500");
  });

  it("offers daily costs as a table", () => {
    section(connected);
    fireEvent.click(screen.getByRole("button", { name: "Show cost table" }));
    const table = screen.getByText("Day (UTC)").closest("table")!;
    expect(within(table).getByText("Dec 16")).toBeVisible();
    expect(within(table).getAllByText("$1.25")[0]).toBeVisible();
  });

  it("reports zero charges honestly", () => {
    section({ ...connected, costs: [], usage: [] });
    expect(
      screen.getByText("OpenAI reports no charges for this project in this period."),
    ).toBeVisible();
    expect(screen.getByText("Spent · This month").nextSibling).toHaveTextContent("$0.00");
  });

  it.each(Object.keys(BILLING_MESSAGES) as Exclude<BillingStatus, "connected">[])(
    "explains the %s state and shows no dollar amounts",
    (status) => {
      section({
        ...connected,
        status,
        message: BILLING_MESSAGES[status],
        costs: [],
        usage: null,
        projectName: null,
      });
      expect(screen.getByRole("status")).toHaveTextContent(BILLING_MESSAGES[status]);
      expect(screen.getByRole("status")).toHaveTextContent("No dollar amounts are shown.");
      expect(screen.queryByText(/\$\d/)).toBeNull();
    },
  );

  it("handles loading and request errors without affecting tracked usage", () => {
    section(undefined, { loading: true });
    expect(screen.getByText("Loading OpenAI billing…")).toBeVisible();
    cleanup();
    section(undefined, { error: "Network error" });
    expect(screen.getByRole("alert")).toHaveTextContent("Network error");
    expect(screen.getByRole("alert")).toHaveTextContent("Tracked usage below is unaffected.");
  });
});

describe("dashboard separation", () => {
  it("keeps actual costs and Usta's tracked estimates in separate, labelled sections", () => {
    render(
      <UsageDashboard
        report={usageReport}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
        billing={{ report: connected, loading: false, error: null }}
      />,
    );
    expect(screen.getByRole("region", { name: "Actual costs from OpenAI billing" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Tracked by Usta" })).toBeVisible();
    expect(screen.getByText("Estimated cost · tracked by Usta")).toBeVisible();
    // Usta still never invents prices for its own estimates.
    expect(screen.getByText(/Dollar amounts are not shown/)).toBeVisible();
  });

  it("shows the billing section even before any usage is tracked", () => {
    render(
      <UsageDashboard
        report={{ ...usageReport, events: [] }}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
        billing={{ report: connected, loading: false, error: null }}
      />,
    );
    expect(screen.getByText("No usage recorded yet")).toBeVisible();
    expect(screen.getByRole("region", { name: "Actual costs from OpenAI billing" })).toBeVisible();
  });
});
