import { createMiddleware } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAuthorizedUstaAccount } from "@/lib/private-access";

export const requireUstaOwner = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const {
      data: { user },
      error,
    } = await context.supabase.auth.getUser();

    if (error || !isAuthorizedUstaAccount(user, process.env["OWNER_EMAIL"])) {
      throw new Error("This private workspace is available only to its authorized owner.");
    }

    return next({ context });
  });
