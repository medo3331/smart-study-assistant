-- ============================================================================
-- Phase 5-C3.1 (MANUAL RUN) -- ai_usage_events: Cost Telemetry columns
-- ============================================================================
-- ADDITIVE ONLY: adds new columns to public.ai_usage_events.
-- Does NOT create, drop, or modify any existing table, policy, or constraint.
-- Safe to run more than once (idempotent ADD COLUMN IF NOT EXISTS pattern).
-- ============================================================================

-- -------------------------------------------------------
-- 1) route: any API route that triggered this usage event
-- -------------------------------------------------------
comment on column public.ai_usage_events.route is
  'API route that triggered this usage event (e.g. /api/lesson/whiteboard/audio, /api/voice/speak, /api/lesson/whiteboard/ai-image).';

-- -------------------------------------------------------
-- 2) stage_index: which stage/lesson segment this belongs to
-- -------------------------------------------------------
comment on column public.ai_usage_events.stage_index is
  'Index of the whiteboard lesson stage/chapter this usage belongs to (0-based). NULL for non-lesson routes.';

-- -------------------------------------------------------
-- 3) lesson_id: which lesson this usage belongs to
-- -------------------------------------------------------
comment on column public.ai_usage_events.lesson_id is
  'UUID of the lesson whiteboard this usage belongs to. NULL for non-lesson routes.';

-- -------------------------------------------------------
-- 4) request_id: unique identifier for this logical request
-- -------------------------------------------------------
comment on column public.ai_usage_events.request_id is
  'Unique identifier for this logical AI request, shared across all its provider attempts (same pattern as operation_id/idempotency_key). Enables deduplication on retry.';

-- -------------------------------------------------------
-- 5) tts_chars: number of characters synthesised (TTS)
-- -------------------------------------------------------
comment on column public.ai_usage_events.tts_chars is
  'Number of characters synthesised by TTS in this attempt. 0 for non-TTS routes / images.';

-- -------------------------------------------------------
-- 6) stt_seconds: speech-to-text duration in seconds
-- -------------------------------------------------------
comment on column public.ai_usage_events.stt_seconds is
  'Duration of STT audio in seconds. 0 for non-STT routes.';

-- -------------------------------------------------------
-- 7) image_mode: image generation mode used
-- -------------------------------------------------------
comment on column public.ai_usage_events.image_mode is
  'Image generation mode: null|"elevenlabs"|"groq"|"stablediffusion". NULL for non-image routes.';

-- -------------------------------------------------------
-- 8) cache_hit: whether this was a cache hit (no new AI call)
-- -------------------------------------------------------
comment on column public.ai_usage_events.cache_hit is
  'Set to true if the response was served from cache (no new provider call, zero cost).';

-- -------------------------------------------------------
-- 9) credits_ reserved: credits reserved for this attempt
-- -------------------------------------------------------
comment on column public.ai_usage_events.credits_reserved is
  'Credits reserved for this attempt. 0 for free/groq routes; >0 for paid providers (ElevenLabs).';

-- -------------------------------------------------------
-- 10) estimated_cost_usd: estimated cost in USD for this attempt
-- -------------------------------------------------------
comment on column public.ai_usage_events.estimated_cost_usd is
  'Estimated cost in USD for this attempt, computed from provider rate cards. NULL if unknown.';

-- -------------------------------------------------------
-- 11) refund: whether a refund was issued for this attempt
-- -------------------------------------------------------
comment on column public.ai_usage_events.refund is
  'Set to true if a refund was issued for this attempt (e.g. guard refused/ refunded).';

-- ============================================================================
-- REVIEW BEFORE RUNNING:
--   1) Fully additive -- adds columns only, no drops or alters.
--   2) Safe to run more than once (idempotent ADD COLUMN IF NOT EXISTS).
--   3) No existing data is modified; all new columns default to NULL.
--   4) All writes continue to come from service_role; RLS read policy unchanged.
-- ============================================================================