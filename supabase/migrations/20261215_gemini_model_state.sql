-- ─────────────────────────────────────────────────────────────────────────────
-- 🛟 G1+G2 — حدود Gemini اليومية في جدول ai_models (Phase 2 gating)
--
-- ليه: كوتة Gemini المجانية صغيرة (~20 طلب/يوم لـ 3.6-flash، ~500 لـ 3.5-flash)
-- والراوتر بيقرا daily_limit من الجدول ده وقت التشغيل (model-state.ts) —
-- بلوغ الحد بيستبعد الموديل تلقائيًا لحد اليوم التاني، فمفيش طالب هيشوف
-- خطأ 429 من Gemini.
--
-- fail-open موثّق: لو الجدول مش متنفذ بعد، الراوتر بيكمل بقيمة
-- MODEL_REGISTRY الثابتة — الحاجة دي بتضيف التدقيق فقط.
--
-- التشغيل: SQL Editor في Supabase (service_role) — مرة واحدة.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO ai_models (model_id, enabled, daily_limit)
VALUES
  ('gemini-3.6-flash',  true, 20),
  ('gemini-3.5-flash',  true, 500),
  ('gemini-3.1-flash-image', true, 100)
ON CONFLICT (model_id)
DO UPDATE SET
  enabled = EXCLUDED.enabled,
  daily_limit = EXCLUDED.daily_limit;
