import { createFileRoute } from "@tanstack/react-router";

/**
 * Official OpenAI costs for the Usta project only. Owner-only on every request (the cache sits
 * behind the owner check). The Admin key and project ID never leave the server.
 */
export const Route = createFileRoute("/api/billing")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { requireOwner } = await import("@/lib/owner-access.server");
        const result = await requireOwner(request);
        if ("error" in result) return result.error;

        const { loadBilling } = await import("@/lib/openai-billing.server");
        const report = await loadBilling();
        return Response.json(report, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
