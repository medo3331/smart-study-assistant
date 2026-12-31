-- ============================================================================
-- Phase 4 C38 (AUTO/BY HAND) — study_room_messages table
-- ============================================================================
-- Creates the table for study room chat messages.
-- Safe to run more than once (idempotent via NOT IF NOT EXISTS pattern).
-- ============================================================================

DO $$
BEGIN
  CREATE TABLE IF NOT EXISTS public.study_room_messages (
    message_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id UUID NOT NULL REFERENCES public.study_rooms(room_id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    author_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    author_name TEXT,
    author_avatar TEXT,
    media_kind TEXT CHECK (media_kind IN ('image', 'audio', 'file', NULL)),
    media_url TEXT,
    media_name TEXT,
    media_size INTEGER,
    media_duration INTEGER
  );

  -- Index for fast room-based message retrieval
  CREATE INDEX IF NOT EXISTS idx_study_room_messages_room_id ON public.study_room_messages (room_id, created_at DESC);

  -- Index for author-based retrieval
  CREATE INDEX IF NOT EXISTS idx_study_room_messages_author ON public.study_room_messages (author_id, created_at DESC);

  -- RLS: users can read messages in rooms they're members of
  CREATE POLICY "study_room_messages: members read" ON public.study_room_messages
    FOR SELECT USING (
      EXISTS (
        SELECT 1 FROM public.study_room_members
        WHERE room_id = study_room_messages.room_id
          AND user_id = auth.uid()
      )
    );

  -- Only host/admin can insert/delete messages
  CREATE POLICY "study_room_messages: host insert" ON public.study_room_messages
    FOR INSERT WITH CHECK (
      EXISTS (
        SELECT 1 FROM public.study_room_members
        WHERE room_id = study_room_messages.room_id
          AND user_id = auth.uid()
          AND is_host = true
      )
    );

  CREATE POLICY "study_room_messages: host delete" ON public.study_room_messages
    FOR DELETE USING (
      EXISTS (
        SELECT 1 FROM public.study_room_members
        WHERE room_id = study_room_messages.room_id
          AND user_id = auth.uid()
          AND is_host = true
      )
    );
END$$;
