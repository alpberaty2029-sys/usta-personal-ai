import type { SupabaseClient } from "@supabase/supabase-js";

import type { TokenUsage, UsageFeature, UsageStatus } from "@/lib/usage";

export interface UsageRecord {
  feature: UsageFeature;
  model: string;
  status: UsageStatus;
  conversationId?: string | null | undefined;
  usage?: TokenUsage | null | undefined;
  imageCount?: number | undefined;
  highDetailImageCount?: number | undefined;
  pdfCount?: number | undefined;
  textFileCount?: number | undefined;
  speechCharacters?: number | undefined;
}

/**
 * Save one usage record through the owner's own session (row-level security applies).
 * Usage tracking is best effort: it never throws and never delays a reply for long, so a
 * missing table, a network problem or a slow database cannot affect chat, memory or voice.
 */
export async function recordUsage(
  supabase: SupabaseClient,
  userId: string,
  record: UsageRecord,
  timeoutMs = 3_000,
): Promise<boolean> {
  try {
    const insert = supabase.from("api_usage_events").insert({
      user_id: userId,
      conversation_id: record.conversationId ?? null,
      feature: record.feature,
      model: record.model.slice(0, 100),
      status: record.status,
      input_tokens: record.usage?.inputTokens ?? null,
      cached_input_tokens: record.usage?.cachedInputTokens ?? null,
      cache_write_tokens: record.usage?.cacheWriteTokens ?? null,
      output_tokens: record.usage?.outputTokens ?? null,
      reasoning_tokens: record.usage?.reasoningTokens ?? null,
      total_tokens: record.usage?.totalTokens ?? null,
      image_count: record.imageCount ?? 0,
      image_high_detail_count: record.highDetailImageCount ?? 0,
      pdf_count: record.pdfCount ?? 0,
      text_file_count: record.textFileCount ?? 0,
      speech_characters: record.speechCharacters ?? 0,
    });
    const timeout = new Promise<{ error: unknown }>((resolve) =>
      setTimeout(() => resolve({ error: new Error("timeout") }), timeoutMs),
    );
    const { error } = await Promise.race([Promise.resolve(insert), timeout]);
    return !error;
  } catch {
    return false;
  }
}
