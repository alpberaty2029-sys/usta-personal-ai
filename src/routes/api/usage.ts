import { createFileRoute } from "@tanstack/react-router";

import { isMissingTableError } from "@/lib/memory";
import {
  USAGE_COLUMNS,
  usageEventFromRow,
  usageWindowStart,
  type UsageEventRow,
  type UsageReport,
} from "@/lib/usage";

/** Records needed for the longest dashboard range; more than this is flagged as truncated. */
const MAX_EVENTS = 10_000;

export const Route = createFileRoute("/api/usage")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { requireOwner, jsonError } = await import("@/lib/owner-access.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;
        const { supabase } = result.access;

        const now = new Date();
        const windowStart = usageWindowStart(now);
        const reply = (report: UsageReport) =>
          Response.json(report, { headers: { "Cache-Control": "no-store" } });
        const empty: UsageReport = {
          available: false,
          generatedAt: now.toISOString(),
          windowStart: windowStart.toISOString(),
          events: [],
          truncated: false,
          conversations: [],
          billing: { connected: false },
        };

        const { data, error } = await supabase
          .from("api_usage_events")
          .select(USAGE_COLUMNS)
          .gte("created_at", windowStart.toISOString())
          .order("created_at", { ascending: false })
          .limit(MAX_EVENTS + 1);
        if (isMissingTableError(error)) return reply(empty);
        if (error) return jsonError("Usage data could not be loaded. Please try again.", 502);

        const rows = (data ?? []) as UsageEventRow[];
        // Newest first from the database, so truncation keeps the most recent records.
        const events = rows.slice(0, MAX_EVENTS).reverse().map(usageEventFromRow);

        const ids = [
          ...new Set(
            events.flatMap((event) => (event.conversationId ? [event.conversationId] : [])),
          ),
        ];
        let conversations: { id: string; title: string }[] = [];
        if (ids.length) {
          const { data: titles, error: titleError } = await supabase
            .from("conversations")
            .select("id, title")
            .in("id", ids.slice(0, 500));
          // Titles are a convenience; usage still loads if they cannot be read.
          if (!titleError) conversations = (titles ?? []) as { id: string; title: string }[];
        }

        return reply({
          ...empty,
          available: true,
          events,
          truncated: rows.length > MAX_EVENTS,
          conversations,
        });
      },
    },
  },
});
