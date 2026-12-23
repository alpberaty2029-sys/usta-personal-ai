-- Usta Personal AI: the complete database, for a NEW, empty Supabase project.
-- Paste everything into Supabase > SQL Editor and press Run once.
-- All-or-nothing: if anything fails (or it is run twice), nothing is changed.
BEGIN;

-- 1) Conversations and messages ------------------------------------------------
CREATE TABLE public.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  title TEXT NOT NULL DEFAULT 'New conversation',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversations TO authenticated;
GRANT ALL ON public.conversations TO service_role;

ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;

CREATE INDEX conversations_user_updated_idx ON public.conversations (user_id, updated_at DESC);

CREATE POLICY "Users can view their own conversations"
ON public.conversations FOR SELECT TO authenticated
USING (user_id = (select auth.uid()));

CREATE POLICY "Users can create their own conversations"
ON public.conversations FOR INSERT TO authenticated
WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users can update their own conversations"
ON public.conversations FOR UPDATE TO authenticated
USING (user_id = (select auth.uid()))
WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users can delete their own conversations"
ON public.conversations FOR DELETE TO authenticated
USING (user_id = (select auth.uid()));

CREATE TABLE public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;

ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

CREATE INDEX messages_conversation_created_idx ON public.messages (conversation_id, created_at ASC);
CREATE INDEX messages_user_idx ON public.messages (user_id);

CREATE POLICY "Users can view messages in their conversations"
ON public.messages FOR SELECT TO authenticated
USING (
  user_id = (select auth.uid())
  AND conversation_id IN (
    SELECT id FROM public.conversations WHERE user_id = (select auth.uid())
  )
);

CREATE POLICY "Users can add messages to their conversations"
ON public.messages FOR INSERT TO authenticated
WITH CHECK (
  user_id = (select auth.uid())
  AND conversation_id IN (
    SELECT id FROM public.conversations WHERE user_id = (select auth.uid())
  )
);

CREATE POLICY "Users can delete messages in their conversations"
ON public.messages FOR DELETE TO authenticated
USING (
  user_id = (select auth.uid())
  AND conversation_id IN (
    SELECT id FROM public.conversations WHERE user_id = (select auth.uid())
  )
);

-- 2) Memory and synced preferences ----------------------------------------------
-- Long-term memories about the single owner.
CREATE TABLE public.memories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  content TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 500),
  category TEXT NOT NULL DEFAULT 'other'
    CHECK (category IN ('profile', 'preference', 'project', 'other')),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.memories TO authenticated;
GRANT ALL ON public.memories TO service_role;
ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;
CREATE INDEX memories_user_updated_idx ON public.memories (user_id, updated_at DESC);

CREATE POLICY "Users can view their own memories"
ON public.memories FOR SELECT TO authenticated
USING (user_id = (select auth.uid()));

CREATE POLICY "Users can create their own memories"
ON public.memories FOR INSERT TO authenticated
WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users can update their own memories"
ON public.memories FOR UPDATE TO authenticated
USING (user_id = (select auth.uid()))
WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users can delete their own memories"
ON public.memories FOR DELETE TO authenticated
USING (user_id = (select auth.uid()));

-- Personality, model and voice preferences, synced across devices.
CREATE TABLE public.user_preferences (
  user_id UUID PRIMARY KEY,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.user_preferences TO authenticated;
GRANT ALL ON public.user_preferences TO service_role;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own preferences"
ON public.user_preferences FOR SELECT TO authenticated
USING (user_id = (select auth.uid()));

CREATE POLICY "Users can create their own preferences"
ON public.user_preferences FOR INSERT TO authenticated
WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY "Users can update their own preferences"
ON public.user_preferences FOR UPDATE TO authenticated
USING (user_id = (select auth.uid()))
WITH CHECK (user_id = (select auth.uid()));

-- 3) Usage tracking (token counts only, never message text) ----------------------
-- Token usage reported by OpenAI for each request made by Usta Personal AI.
CREATE TABLE public.api_usage_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  feature TEXT NOT NULL CHECK (feature IN ('chat', 'memory', 'speech')),
  model TEXT NOT NULL CHECK (char_length(model) BETWEEN 1 AND 100),
  status TEXT NOT NULL
    CHECK (status IN ('completed', 'incomplete', 'failed', 'cancelled', 'unreported')),
  -- NULL means OpenAI did not report the value (never estimated).
  input_tokens INTEGER CHECK (input_tokens >= 0),
  cached_input_tokens INTEGER CHECK (cached_input_tokens >= 0),
  cache_write_tokens INTEGER CHECK (cache_write_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens >= 0),
  reasoning_tokens INTEGER CHECK (reasoning_tokens >= 0),
  total_tokens INTEGER CHECK (total_tokens >= 0),
  image_count SMALLINT NOT NULL DEFAULT 0 CHECK (image_count >= 0),
  image_high_detail_count SMALLINT NOT NULL DEFAULT 0 CHECK (image_high_detail_count >= 0),
  pdf_count SMALLINT NOT NULL DEFAULT 0 CHECK (pdf_count >= 0),
  text_file_count SMALLINT NOT NULL DEFAULT 0 CHECK (text_file_count >= 0),
  speech_characters INTEGER NOT NULL DEFAULT 0 CHECK (speech_characters >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Usage records are append-only for the app: no UPDATE or DELETE for signed-in users.
GRANT SELECT, INSERT ON public.api_usage_events TO authenticated;
GRANT ALL ON public.api_usage_events TO service_role;
ALTER TABLE public.api_usage_events ENABLE ROW LEVEL SECURITY;

CREATE INDEX api_usage_events_user_created_idx
  ON public.api_usage_events (user_id, created_at DESC);
CREATE INDEX api_usage_events_conversation_idx
  ON public.api_usage_events (conversation_id);

CREATE POLICY "Users can view their own usage"
ON public.api_usage_events FOR SELECT TO authenticated
USING (user_id = (select auth.uid()));

CREATE POLICY "Users can record their own usage"
ON public.api_usage_events FOR INSERT TO authenticated
WITH CHECK (
  user_id = (select auth.uid())
  AND (
    conversation_id IS NULL
    OR conversation_id IN (
      SELECT id FROM public.conversations WHERE user_id = (select auth.uid())
    )
  )
);

-- 4) Notes -----------------------------------------------------------------------

-- Folders the owner creates in addition to the built-in Personal, School, Projects and Ideas.
CREATE TABLE public.note_folders (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL,
  name       TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40 AND name = btrim(name)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT note_folders_user_name_key UNIQUE (user_id, name)
);

-- Notes. Content is Markdown text (rendered safely by the app). No files are stored.
CREATE TABLE public.notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL,
  title      TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  content    TEXT NOT NULL DEFAULT '' CHECK (char_length(content) <= 100000),
  folder     TEXT NOT NULL DEFAULT 'Personal'
               CHECK (char_length(btrim(folder)) BETWEEN 1 AND 40 AND folder = btrim(folder)),
  pinned     BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.notes IS 'Usta Personal AI notes (Markdown), one owner per row.';
COMMENT ON TABLE public.note_folders IS 'Usta Personal AI custom note folders.';

-- Least privilege: Supabase grants new public tables to anon/authenticated by default.
REVOKE ALL ON TABLE public.notes, public.note_folders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notes, public.note_folders TO authenticated;
GRANT ALL ON TABLE public.notes, public.note_folders TO service_role;

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_folders ENABLE ROW LEVEL SECURITY;

CREATE INDEX notes_user_pinned_updated_idx ON public.notes (user_id, pinned DESC, updated_at DESC);
CREATE INDEX notes_user_folder_idx ON public.notes (user_id, folder);

CREATE POLICY "Users can view their own notes" ON public.notes
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Users can create their own notes" ON public.notes
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users can update their own notes" ON public.notes
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users can delete their own notes" ON public.notes
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

CREATE POLICY "Users can view their own note folders" ON public.note_folders
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Users can create their own note folders" ON public.note_folders
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users can update their own note folders" ON public.note_folders
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users can delete their own note folders" ON public.note_folders
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));


-- Least privilege: Supabase grants new tables to anon by default; the app never needs that.
REVOKE ALL ON TABLE public.conversations, public.messages, public.memories,
  public.user_preferences, public.api_usage_events FROM PUBLIC, anon;

COMMIT;
