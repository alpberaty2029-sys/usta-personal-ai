import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { isSameOrigin, normalizeOwnerEmail } from "@/lib/private-access";

const setupSchema = z.object({ email: z.string().trim().email().max(254) });

function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

export const Route = createFileRoute("/api/public/bootstrap")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!isSameOrigin(request.headers.get("origin"), request.url)) {
          return jsonError("Cross-origin requests are not allowed.", 403);
        }

        const configuredOwnerEmail = process.env["OWNER_EMAIL"];
        if (!configuredOwnerEmail?.trim()) {
          return jsonError("Private account setup is not configured.", 503);
        }

        let input: z.infer<typeof setupSchema>;
        try {
          input = setupSchema.parse(await request.json());
        } catch {
          return jsonError("Enter a valid email address.", 400);
        }

        const ownerEmail = normalizeOwnerEmail(configuredOwnerEmail);
        if (normalizeOwnerEmail(input.email) !== ownerEmail) {
          return jsonError("This email is not authorized to set up Usta Personal AI.", 403);
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: existing, error: lookupError } = await supabaseAdmin.auth.admin.listUsers({
          page: 1,
          perPage: 1,
        });
        if (lookupError) {
          return jsonError("Account setup is unavailable right now. Please try again.", 503);
        }
        if (existing.users.length > 0) {
          return jsonError("Account setup is complete. Please sign in instead.", 409);
        }

        const { error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(
          ownerEmail,
          {
            redirectTo: `${new URL(request.url).origin}/reset-password`,
          },
        );
        if (inviteError) {
          return jsonError("Could not send the secure setup link. Please try again.", 502);
        }

        return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
      },
    },
  },
});
