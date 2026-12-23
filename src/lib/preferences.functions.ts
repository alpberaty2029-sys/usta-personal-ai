import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { UstaSettings } from "@/lib/chat-types";
import { isMissingTableError } from "@/lib/memory";
import { requireUstaOwner } from "@/lib/owner-auth-middleware";
import { normalizeSettings } from "@/lib/settings";

function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

export interface CloudPreferences {
  available: boolean;
  settings: UstaSettings | null;
  updatedAt: string | null;
}

export const getPreferences = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .handler(async ({ context }): Promise<CloudPreferences> => {
    const { data, error } = await db(context.supabase)
      .from("user_preferences")
      .select("preferences, updated_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (isMissingTableError(error)) return { available: false, settings: null, updatedAt: null };
    if (error) throw new Error("Could not load your preferences.");
    const row = data as { preferences: unknown; updated_at: string } | null;
    return {
      available: true,
      settings: row ? normalizeSettings(row.preferences) : null,
      updatedAt: row?.updated_at ?? null,
    };
  });

export const savePreferences = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(z.record(z.string(), z.unknown()))
  .handler(async ({ data, context }): Promise<{ available: boolean }> => {
    const settings = normalizeSettings(data);
    const { error } = await db(context.supabase)
      .from("user_preferences")
      .upsert(
        { user_id: context.userId, preferences: settings, updated_at: new Date().toISOString() },
        { onConflict: "user_id" },
      );
    if (isMissingTableError(error)) return { available: false };
    if (error) throw new Error("Could not sync your preferences.");
    return { available: true };
  });
