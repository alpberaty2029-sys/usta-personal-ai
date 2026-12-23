import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { DatabaseZap, Gauge, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { UsageDashboard } from "@/components/usta/usage-dashboard";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { updateSettings, useSettings } from "@/hooks/use-settings";
import { billingQueryOptions, usageQueryOptions } from "@/hooks/use-usage";

export const Route = createFileRoute("/_authenticated/_workspace/usage")({
  head: () => ({
    meta: [
      { title: "Usage — Usta Personal AI" },
      { name: "description", content: "Your OpenAI token usage and monthly budget." },
      { property: "og:title", content: "Usage — Usta Personal AI" },
      { property: "og:description", content: "API usage for your personal AI assistant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: UsagePage,
});

function UsagePage() {
  const settings = useSettings();
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery(usageQueryOptions);
  const billingQuery = useQuery(billingQueryOptions);
  const billing = {
    report: billingQuery.data,
    loading: billingQuery.isLoading,
    error: billingQuery.isError
      ? billingQuery.error instanceof Error
        ? billingQuery.error.message
        : "OpenAI billing could not be loaded."
      : null,
  };
  const billingConnected = billingQuery.data?.status === "connected";
  // Recompute periods when new data arrives, not on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => new Date(), [data]);

  const setBudget = async (monthlyTokenBudget: number | null) => {
    const where = await updateSettings({ ...settings, monthlyTokenBudget });
    toast.success(monthlyTokenBudget ? "Monthly token budget saved" : "Monthly budget removed", {
      description: where === "cloud" ? "Synced to all your devices." : "Saved on this device.",
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-4xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="flex flex-wrap items-end justify-between gap-4 animate-fade-up">
          <div>
            <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <Gauge className="size-5" />
            </div>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.035em]">Usage</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
              Tokens your OpenAI requests used, as reported by OpenAI and recorded by Usta Personal
              AI.
            </p>
          </div>
          <span className="mb-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            {billingConnected
              ? "OpenAI billing connected"
              : "Tracked usage · OpenAI billing not connected"}
          </span>
        </div>

        <div className="mt-8 animate-fade-up" style={{ animationDelay: "60ms" }}>
          {isLoading ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((index) => (
                  <Skeleton key={index} className="h-24 rounded-2xl" />
                ))}
              </div>
              <Skeleton className="h-72 rounded-2xl" />
            </div>
          ) : isError || !data ? (
            <div
              role="alert"
              className="rounded-2xl border border-destructive/35 bg-destructive/10 p-5 text-sm"
            >
              <p className="font-medium">Usage couldn't be loaded</p>
              <p className="mt-1 text-muted-foreground">
                {error instanceof Error ? error.message : "Please try again."} Chat is not affected.
              </p>
              <Button variant="outline" size="sm" className="mt-3" onClick={() => void refetch()}>
                <RotateCcw className="size-3.5" /> Try again
              </Button>
            </div>
          ) : !data.available ? (
            <div className="flex gap-3 rounded-2xl border border-primary/25 bg-accent/40 p-5">
              <DatabaseZap className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="text-sm leading-6">
                <p className="font-medium">Usage tracking needs a one-time database update</p>
                <p className="mt-1 text-muted-foreground">
                  Run <code>supabase/setup.sql</code> in Supabase. Until then nothing is recorded,
                  and chat, voice and attachments work normally.
                </p>
              </div>
            </div>
          ) : (
            <UsageDashboard
              report={data}
              now={now}
              budgetLimit={settings.monthlyTokenBudget}
              onBudgetChange={setBudget}
              refreshing={isFetching}
              billing={billing}
            />
          )}
        </div>
      </div>
    </div>
  );
}
