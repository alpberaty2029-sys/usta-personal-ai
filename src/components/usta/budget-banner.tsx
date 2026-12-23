import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, OctagonAlert, X } from "lucide-react";

import type { BudgetSummary } from "@/hooks/use-usage";
import { formatCount } from "@/lib/usage";

const dismissKey = (state: string) => {
  const now = new Date();
  return `usta.budget-dismissed.${now.getUTCFullYear()}-${now.getUTCMonth() + 1}.${state}`;
};

function isDismissed(state: string): boolean {
  try {
    return window.sessionStorage.getItem(dismissKey(state)) === "1";
  } catch {
    return false;
  }
}

/**
 * Tells the owner when tracked usage nears or passes the monthly budget. It is informational:
 * it never blocks sending and never changes the selected model.
 */
export function BudgetBanner({ budget }: { budget: BudgetSummary }) {
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (budget.state !== "warning" && budget.state !== "reached") return null;
  if (dismissed === budget.state || isDismissed(budget.state)) return null;

  const reached = budget.state === "reached";
  const percent = Math.round((budget.ratio ?? 0) * 100);
  const Icon = reached ? OctagonAlert : AlertTriangle;

  return (
    <div
      role="status"
      className="mx-auto mt-3 flex w-[calc(100%-1.5rem)] max-w-3xl items-start gap-3 rounded-xl border bg-card/80 px-4 py-3 text-sm animate-fade-up sm:w-[calc(100%-3rem)]"
      style={{ borderColor: reached ? "#dc3c3d66" : "#fbb31566" }}
    >
      <Icon
        className="mt-0.5 size-4 shrink-0"
        style={{ color: reached ? "#dc3c3d" : "#fbb315" }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 leading-5">
        <p className="font-medium">
          {reached
            ? "Monthly token budget reached"
            : `You've used ${percent}% of your monthly token budget`}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {formatCount(budget.used)} of {formatCount(budget.limit ?? 0)} tokens this month (UTC).
          Chat keeps working with your selected model.{" "}
          <Link to="/usage" className="text-primary underline-offset-4 hover:underline">
            View usage
          </Link>
        </p>
      </div>
      <button
        type="button"
        aria-label="Dismiss budget notice"
        onClick={() => {
          try {
            window.sessionStorage.setItem(dismissKey(budget.state), "1");
          } catch {
            // Dismissal still applies for this view.
          }
          setDismissed(budget.state);
        }}
        className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
