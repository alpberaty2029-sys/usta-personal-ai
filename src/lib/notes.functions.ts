import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { isMissingTableError } from "@/lib/memory";
import {
  DEFAULT_FOLDER,
  isBuiltInFolder,
  likePattern,
  NOTE_COLUMNS,
  NOTE_LIMITS,
  noteFromRow,
  normalizeFolderName,
  sortNotes,
  summaryFromRow,
  type Note,
  type NoteRow,
  type NoteSummary,
} from "@/lib/notes";
import { requireUstaOwner } from "@/lib/owner-auth-middleware";

export const NOTES_SETUP_MESSAGE =
  "Notes storage isn't set up yet. Run supabase/setup.sql in Supabase.";

// The notes tables are newer than the generated database types. Row-level security still limits
// every query to the signed-in owner's own rows; the owner middleware runs first on every call.
function db(client: unknown): SupabaseClient {
  return client as SupabaseClient;
}

const idSchema = z.string().uuid();
const folderSchema = z
  .string()
  .max(80)
  .transform((value, context) => {
    const name = normalizeFolderName(value);
    if (!name) {
      context.addIssue({ code: "custom", message: "Folder names must be 1–40 characters." });
      return z.NEVER;
    }
    return name;
  });

export interface NotesList {
  available: boolean;
  notes: NoteSummary[];
  customFolders: string[];
}

export const listNotes = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .inputValidator(z.object({ query: z.string().trim().max(100).optional() }).optional())
  .handler(async ({ data, context }): Promise<NotesList> => {
    const client = db(context.supabase);
    const query = data?.query?.trim() ?? "";

    const folders = await client.from("note_folders").select("name").order("name");
    if (isMissingTableError(folders.error))
      return { available: false, notes: [], customFolders: [] };
    if (folders.error) throw new Error("Could not load your notes.");

    const select = () =>
      client
        .from("notes")
        .select(NOTE_COLUMNS)
        .order("pinned", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(NOTE_LIMITS.maxNotes);

    let rows: NoteRow[];
    if (query.length >= 1) {
      // Two simple filters instead of one combined `or` filter, so no user text is parsed
      // as PostgREST syntax.
      const pattern = likePattern(query);
      const [byTitle, byContent] = await Promise.all([
        select().ilike("title", pattern),
        select().ilike("content", pattern),
      ]);
      if (isMissingTableError(byTitle.error))
        return { available: false, notes: [], customFolders: [] };
      if (byTitle.error || byContent.error) throw new Error("Could not search your notes.");
      const merged = new Map<string, NoteRow>();
      for (const row of [...(byTitle.data ?? []), ...(byContent.data ?? [])] as NoteRow[]) {
        merged.set(row.id, row);
      }
      rows = [...merged.values()];
    } else {
      const { data: all, error } = await select();
      if (isMissingTableError(error)) return { available: false, notes: [], customFolders: [] };
      if (error) throw new Error("Could not load your notes.");
      rows = (all ?? []) as NoteRow[];
    }

    return {
      available: true,
      notes: sortNotes(rows.map(summaryFromRow)),
      customFolders: ((folders.data ?? []) as { name: string }[]).map((folder) => folder.name),
    };
  });

export const getNote = createServerFn({ method: "GET" })
  .middleware([requireUstaOwner])
  .inputValidator(idSchema)
  .handler(async ({ data: id, context }): Promise<Note | null> => {
    const { data, error } = await db(context.supabase)
      .from("notes")
      .select(NOTE_COLUMNS)
      .eq("id", id)
      .maybeSingle();
    if (isMissingTableError(error)) throw new Error(NOTES_SETUP_MESSAGE);
    if (error) throw new Error("Could not load this note.");
    return data ? noteFromRow(data as NoteRow) : null;
  });

export const createNote = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(
    z
      .object({
        folder: folderSchema.optional(),
        title: z.string().max(NOTE_LIMITS.title).optional(),
        content: z.string().max(NOTE_LIMITS.content).optional(),
      })
      .optional(),
  )
  .handler(async ({ data, context }): Promise<Note> => {
    const { data: saved, error } = await db(context.supabase)
      .from("notes")
      .insert({
        user_id: context.userId,
        folder: data?.folder ?? DEFAULT_FOLDER,
        title: data?.title ?? "",
        content: data?.content ?? "",
      })
      .select(NOTE_COLUMNS)
      .single();
    if (isMissingTableError(error)) throw new Error(NOTES_SETUP_MESSAGE);
    if (error) throw new Error("Could not create a note.");
    return noteFromRow(saved as NoteRow);
  });

export type SaveNoteResult =
  { status: "saved"; note: Note } | { status: "conflict"; note: Note } | { status: "missing" };

/**
 * Save changes to a note. When `expectedUpdatedAt` is given, the save only applies if nobody
 * changed the note since (for example on another device); otherwise the current version is
 * returned as a conflict so nothing is silently overwritten.
 */
export const updateNote = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(
    z.object({
      id: idSchema,
      title: z.string().max(NOTE_LIMITS.title).optional(),
      content: z.string().max(NOTE_LIMITS.content).optional(),
      folder: folderSchema.optional(),
      pinned: z.boolean().optional(),
      expectedUpdatedAt: z.string().max(64).optional(),
    }),
  )
  .handler(async ({ data, context }): Promise<SaveNoteResult> => {
    const client = db(context.supabase);
    const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (data.title !== undefined) changes["title"] = data.title;
    if (data.content !== undefined) changes["content"] = data.content;
    if (data.folder !== undefined) changes["folder"] = data.folder;
    if (data.pinned !== undefined) changes["pinned"] = data.pinned;

    let update = client.from("notes").update(changes).eq("id", data.id);
    if (data.expectedUpdatedAt) update = update.eq("updated_at", data.expectedUpdatedAt);
    const { data: rows, error } = await update.select(NOTE_COLUMNS);
    if (error) throw new Error("Could not save this note.");
    if (rows && rows.length) return { status: "saved", note: noteFromRow(rows[0] as NoteRow) };

    const { data: current, error: readError } = await client
      .from("notes")
      .select(NOTE_COLUMNS)
      .eq("id", data.id)
      .maybeSingle();
    if (readError) throw new Error("Could not save this note.");
    return current
      ? { status: "conflict", note: noteFromRow(current as NoteRow) }
      : { status: "missing" };
  });

export const deleteNote = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(idSchema)
  .handler(async ({ data: id, context }) => {
    const { error } = await db(context.supabase).from("notes").delete().eq("id", id);
    if (error) throw new Error("Could not delete this note.");
    return { ok: true };
  });

export const createFolder = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(folderSchema)
  .handler(async ({ data: name, context }) => {
    if (isBuiltInFolder(name)) throw new Error(`“${name}” is already a folder.`);
    const { error } = await db(context.supabase)
      .from("note_folders")
      .insert({ user_id: context.userId, name });
    if (isMissingTableError(error)) throw new Error(NOTES_SETUP_MESSAGE);
    if (error?.code === "23505") throw new Error(`“${name}” is already a folder.`);
    if (error) throw new Error("Could not create this folder.");
    return { name };
  });

export const renameFolder = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(z.object({ from: folderSchema, to: folderSchema }))
  .handler(async ({ data, context }) => {
    if (isBuiltInFolder(data.from)) throw new Error("Built-in folders can't be renamed.");
    if (isBuiltInFolder(data.to)) throw new Error(`“${data.to}” is already a folder.`);
    const client = db(context.supabase);
    const { error } = await client
      .from("note_folders")
      .update({ name: data.to })
      .eq("name", data.from);
    if (error?.code === "23505") throw new Error(`“${data.to}” is already a folder.`);
    if (error) throw new Error("Could not rename this folder.");
    const { error: moveError } = await client
      .from("notes")
      .update({ folder: data.to })
      .eq("folder", data.from);
    if (moveError) throw new Error("The folder was renamed, but some notes could not be moved.");
    return { name: data.to };
  });

/** Delete a custom folder. Its notes are kept and moved to Personal. */
export const deleteFolder = createServerFn({ method: "POST" })
  .middleware([requireUstaOwner])
  .inputValidator(folderSchema)
  .handler(async ({ data: name, context }) => {
    if (isBuiltInFolder(name)) throw new Error("Built-in folders can't be deleted.");
    const client = db(context.supabase);
    const { error: moveError } = await client
      .from("notes")
      .update({ folder: DEFAULT_FOLDER })
      .eq("folder", name);
    if (moveError) throw new Error("Could not move this folder's notes.");
    const { error } = await client.from("note_folders").delete().eq("name", name);
    if (error) throw new Error("Could not delete this folder.");
    return { ok: true, movedTo: DEFAULT_FOLDER };
  });
