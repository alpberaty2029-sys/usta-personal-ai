import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { isAuthorizedUstaAccount, isSameOrigin } from "@/lib/private-access";

/**
 * The single-owner check shared by every server route that reaches private data or OpenAI.
 * Load it with a dynamic import inside server handlers so it never ships to the browser.
 */
export type OwnerAccess =
  | { status: "authorized"; userId: string; supabase: SupabaseClient }
  | { status: "unauthenticated" | "forbidden" | "misconfigured" };

export function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}

function supabaseFetch(key: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

export async function authenticateOwner(request: Request): Promise<OwnerAccess> {
  const ownerEmail = process.env["OWNER_EMAIL"];
  if (!ownerEmail?.trim()) return { status: "misconfigured" };

  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token || token.split(".").length !== 3) return { status: "unauthenticated" };

  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return { status: "misconfigured" };

  // Requests carry the user's own token, so database row-level security still applies.
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: supabaseFetch(key), headers: { Authorization: `Bearer ${token}` } },
  });

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return { status: "unauthenticated" };
  if (!isAuthorizedUstaAccount(data.user, ownerEmail)) return { status: "forbidden" };
  return { status: "authorized", userId: data.user.id, supabase };
}

/** Same-origin and owner checks; returns an error response, or the authorized access. */
export async function requireOwner(
  request: Request,
): Promise<{ error: Response } | { access: Extract<OwnerAccess, { status: "authorized" }> }> {
  if (!isSameOrigin(request.headers.get("origin"), request.url)) {
    return { error: jsonError("Cross-origin requests are not allowed.", 403) };
  }
  const access = await authenticateOwner(request);
  if (access.status === "authorized") return { access };
  if (access.status === "forbidden") {
    return { error: jsonError("This account is not authorized to use Usta Personal AI.", 403) };
  }
  if (access.status === "misconfigured") {
    return { error: jsonError("Private access is not configured.", 503) };
  }
  return { error: jsonError("Your session has expired. Please sign in again.", 401) };
}
