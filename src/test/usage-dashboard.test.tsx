import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: React.ReactNode; className?: string }) => (
    <a className={props.className}>{children}</a>
  ),
}));

import { BudgetBanner } from "@/components/usta/budget-banner";
import { UsageDashboard } from "@/components/usta/usage-dashboard";
import { summarizeBudget } from "@/hooks/use-usage";
import type { UsageEvent, UsageReport } from "@/lib/usage";

// jsdom has no ResizeObserver; the chart container needs one to mount.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const NOW = new Date("2026-12-16T12:00:00Z");

function event(overrides: Partial<UsageEvent> = {}): UsageEvent {
  return {
    createdAt: "2026-12-16T09:00:00Z",
    feature: "chat",
    model: "gpt-6.2-sol",
    status: "completed",
    conversationId: "c1",
    inputTokens: 1200,
    cachedInputTokens: 200,
    cacheWriteTokens: 0,
    outputTokens: 300,
    reasoningTokens: 120,
    totalTokens: 1500,
    imageCount: 1,
    highDetailImageCount: 0,
    pdfCount: 1,
    textFileCount: 0,
    speechCharacters: 0,
    ...overrides,
  };
}

function report(events: UsageEvent[]): UsageReport {
  return {
    available: true,
    generatedAt: NOW.toISOString(),
    windowStart: "2026-11-17T00:00:00Z",
    events,
    truncated: false,
    conversations: [{ id: "c1", title: "Trip plan for Kapadokya" }],
    billing: { connected: false },
  };
}

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe("usage dashboard", () => {
  it("shows an honest empty state with no fake history", () => {
    render(
      <UsageDashboard report={report([])} now={NOW} budgetLimit={null} onBudgetChange={vi.fn()} />,
    );
    expect(screen.getByText("No usage recorded yet")).toBeVisible();
    expect(screen.queryByText("Tokens per day")).toBeNull();
    expect(screen.queryByText(/\$/)).toBeNull();
  });

  it("shows tracked totals, breakdowns and conversations, with no dollar amounts", () => {
    render(
      <UsageDashboard
        report={report([
          event(),
          event({
            createdAt: "2026-12-10T08:00:00Z",
            feature: "memory",
            model: "gpt-4o-mini",
            conversationId: null,
            totalTokens: 100,
            inputTokens: 90,
            outputTokens: 10,
            cachedInputTokens: 0,
            reasoningTokens: 0,
            imageCount: 0,
            pdfCount: 0,
          }),
          event({
            feature: "speech",
            model: "gpt-4o-mini-tts",
            conversationId: null,
            totalTokens: null,
            inputTokens: null,
            outputTokens: null,
            cachedInputTokens: null,
            reasoningTokens: null,
            speechCharacters: 420,
            imageCount: 0,
            pdfCount: 0,
          }),
        ])}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Total tokens").nextSibling).toHaveTextContent("1,600");
    expect(screen.getByText("Requests").nextSibling).toHaveTextContent("3");
    expect(screen.getByText("GPT-6.2 Sol")).toBeVisible();
    expect(screen.getByText("Trip plan for Kapadokya")).toBeVisible();
    expect(screen.getByText("420 characters")).toBeVisible();
    expect(screen.getByText(/Dollar amounts are not shown/)).toBeVisible();
    expect(screen.queryByText(/\$\d/)).toBeNull();
    expect(screen.getByText(/Tracking since Dec 10/)).toBeVisible();
  });

  it("re-scopes every figure when the range changes", () => {
    render(
      <UsageDashboard
        report={report([
          event(),
          event({
            createdAt: "2026-12-10T08:00:00Z",
            totalTokens: 500,
            inputTokens: 400,
            outputTokens: 100,
          }),
        ])}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Total tokens").nextSibling).toHaveTextContent("2,000");
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(screen.getByText("Total tokens").nextSibling).toHaveTextContent("1,500");
  });

  it("explains requests that have no reported tokens", () => {
    render(
      <UsageDashboard
        report={report([
          event({ status: "cancelled", totalTokens: null, inputTokens: null, outputTokens: null }),
        ])}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
      />,
    );
    expect(screen.getByText("1 without reported tokens")).toBeVisible();
  });

  it("shows an estimate only for a model with a verified price, labelled as an estimate", () => {
    render(
      <UsageDashboard
        report={report([event()])}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
        prices={{
          "gpt-6.2-sol": {
            inputPerMillion: 2,
            cachedInputPerMillion: 0.5,
            outputPerMillion: 8,
            source: "fixture",
            verifiedOn: "2026-12-16",
          },
        }}
      />,
    );
    expect(screen.getByText("≈ $0.00 estimate")).toBeVisible();
  });

  it("shows budget progress, warning and reached states, and saves a new limit", async () => {
    const onBudgetChange = vi.fn();
    const { rerender } = render(
      <UsageDashboard
        report={report([event()])}
        now={NOW}
        budgetLimit={10_000}
        onBudgetChange={onBudgetChange}
      />,
    );
    expect(screen.getByRole("meter")).toHaveAttribute(
      "aria-valuetext",
      "1,500 of 10,000 tokens (15%)",
    );
    expect(screen.getByText(/Within budget/)).toBeVisible();

    rerender(
      <UsageDashboard
        report={report([event()])}
        now={NOW}
        budgetLimit={1_800}
        onBudgetChange={onBudgetChange}
      />,
    );
    expect(screen.getByText(/Approaching limit/)).toBeVisible();

    rerender(
      <UsageDashboard
        report={report([event()])}
        now={NOW}
        budgetLimit={1_000}
        onBudgetChange={onBudgetChange}
      />,
    );
    expect(screen.getByText(/Limit reached/)).toBeVisible();

    fireEvent.change(screen.getByRole("textbox", { name: "Monthly token limit" }), {
      target: { value: "2,000,000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update limit" }));
    await waitFor(() => expect(onBudgetChange).toHaveBeenCalledWith(2_000_000));
    fireEvent.click(screen.getByRole("button", { name: "Remove limit" }));
    expect(onBudgetChange).toHaveBeenLastCalledWith(null);
  });

  it("offers the daily figures as a table", () => {
    render(
      <UsageDashboard
        report={report([event()])}
        now={NOW}
        budgetLimit={null}
        onBudgetChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    const table = screen.getByText("Day (UTC)").closest("table")!;
    expect(within(table).getByText("Dec 16")).toBeVisible();
    expect(within(table).getAllByText("1,500")[0]).toBeVisible();
  });
});

describe("budget banner", () => {
  it("stays hidden within budget and without a limit", () => {
    const { container } = render(
      <BudgetBanner budget={summarizeBudget(report([event()]), 100_000, NOW)} />,
    );
    expect(container).toBeEmptyDOMElement();
    render(<BudgetBanner budget={summarizeBudget(report([event()]), null, NOW)} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("warns and reports the limit without blocking chat, and can be dismissed", () => {
    const { rerender } = render(
      <BudgetBanner budget={summarizeBudget(report([event()]), 1_800, NOW)} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "You've used 83% of your monthly token budget",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Chat keeps working with your selected model.",
    );

    rerender(<BudgetBanner budget={summarizeBudget(report([event()]), 1_000, NOW)} />);
    expect(screen.getByRole("status")).toHaveTextContent("Monthly token budget reached");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss budget notice" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("counts only this month's tokens and ignores an unavailable report", () => {
    const budget = summarizeBudget(
      report([event(), event({ createdAt: "2026-11-28T09:00:00Z" })]),
      10_000,
      NOW,
    );
    expect(budget.used).toBe(1_500);
    expect(summarizeBudget({ ...report([event()]), available: false }, 10, NOW).state).toBe("none");
  });
});
