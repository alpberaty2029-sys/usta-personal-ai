import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { requireUstaOwner } from "@/lib/owner-auth-middleware";
import {
  isDuplicateMemory,
  isMissingTableError,
  looksSensitive,
  MEMORY_COLUMNS,
  MEMORY_LIMITS,
  memoryFromRow,
  type Memory,
  type MemoryRow,
} from "@/lib/memory";

const idSchema = z.string().uuid();
const contentSchema = z.string().trim().min(1).max(MEMORY_LIMITS.maxLength);
const categorySchema = z.enum(["profile", "preference", "project", "other"]);

export const MEMORY_SETUP_MESSAGE =
  "Memory storage isn't set up yet. Run supabase/setup.sql in Supabase.";

// The memory tables are newer than the generated database types, so use an untyped client.
// Row-level security still limits every query to the signed-in owner's rows.
function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

function sensitiveError(): Error {
  return new Error(
    "That looks like sensitive information (a password, key, card or ID number), so it wasn't saved.",
  );
}

export const listMemories = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .handler(async ({ context }): Promise<{ available: boolean; memories: Memory[] }> => {
    const { data, error } = await db(context.supabase)
      .from("memories")
      .select(MEMORY_COLUMNS)
      .order("updated_at", { ascending: false })
      .limit(MEMORY_LIMITS.maxStored);
    if (isMissingTableError(error)) return { available: false, memories: [] };
    if (error) throw new Error("Could not load your memories.");
    return { available: true, memories: (data as MemoryRow[]).map(memoryFromRow) };
  });

export const createMemory = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(z.object({ content: contentSchema, category: categorySchema }))
  .handler(async ({ data, context }): Promise<Memory> => {
    if (looksSensitive(data.content)) throw sensitiveError();
    const client = db(context.supabase);
    const { data: existing, error: listError } = await client
      .from("memories")
      .select("content")
      .limit(MEMORY_LIMITS.maxStored);
    if (isMissingTableError(listError)) throw new Error(MEMORY_SETUP_MESSAGE);
    if (listError) throw new Error("Could not save this memory.");
    if (existing.length >= MEMORY_LIMITS.maxStored) {
      throw new Error("Memory is full. Delete some memories to add new ones.");
    }
    if (isDuplicateMemory(data.content, existing as { content: string }[])) {
      throw new Error("Usta Personal AI already remembers this.");
    }
    const { data: saved, error } = await client
      .from("memories")
      .insert({
        user_id: context.userId,
        content: data.content,
        category: data.category,
        source: "manual",
      })
      .select(MEMORY_COLUMNS)
      .single();
    if (error) throw new Error("Could not save this memory.");
    return memoryFromRow(saved as MemoryRow);
  });

export const updateMemory = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(z.object({ id: idSchema, content: contentSchema, category: categorySchema }))
  .handler(async ({ data, context }): Promise<Memory> => {
    if (looksSensitive(data.content)) throw sensitiveError();
    const { data: saved, error } = await db(context.supabase)
      .from("memories")
      .update({
        content: data.content,
        category: data.category,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .select(MEMORY_COLUMNS)
      .single();
    if (error) throw new Error("Could not update this memory.");
    return memoryFromRow(saved as MemoryRow);
  });

export const deleteMemory = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(idSchema)
  .handler(async ({ data: id, context }) => {
    const { error } = await db(context.supabase).from("memories").delete().eq("id", id);
    if (error) throw new Error("Could not delete this memory.");
    return { ok: true };
  });

export const clearMemories = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .handler(async ({ context }) => {
    // Row-level security limits this to the owner's own memories.
    const { error } = await db(context.supabase)
      .from("memories")
      .delete()
      .eq("user_id", context.userId);
    if (error) throw new Error("Could not clear your memories.");
    return { ok: true };
  });
