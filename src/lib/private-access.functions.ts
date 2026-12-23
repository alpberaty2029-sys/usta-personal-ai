import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAuthorizedUstaAccount } from "@/lib/private-access";

export const getUstaAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ allowed: boolean }> => {
    const {
      data: { user },
      error,
    } = await context.supabase.auth.getUser();

    return {
      allowed: !error && isAuthorizedUstaAccount(user, process.env["OWNER_EMAIL"]),
    };
  });
