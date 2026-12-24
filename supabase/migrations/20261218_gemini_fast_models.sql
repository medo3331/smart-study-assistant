-- ─────────────────────────────────────────────────────────────────────────────
-- ⚡ تبديل موديلات Gemini النصية للموديلات السريعة (2026-12-18)
--
-- ليه: قياس حي على مفتاح الإنتاج أثبت إن gemini-3.6-flash بياخد **57 ثانية**
-- للرد على طلب بسيط (حتى بتفكير مقفول)، و gemini-3.5-flash / 3.7 / 3.8 /
-- flash-latest كلهم بيتايموتوا >45-60s — وده سبب إيرورات
-- «All AI candidates failed» في /api/lesson-content و /api/lesson/whiteboard.
-- البدائل المتحقَّق منها حيًا:
--   gemini-3.1-flash-lite  = 1.1s   (الأساسي الجديد)
--   gemini-3-flash-preview = 1.14s  (الثاني)
--
-- الكوتة اليومية تقديرية وحذر — بتتظبط من console.google بدون نشر كود.
-- fail-open موثّق: لو الصف مش موجود، الراوتر بيكمل بقيمة MODEL_REGISTRY.
--
-- التشغيل: SQL Editor في Supabase (service_role) — مرة واحدة.
-- ─────────────────────────────────────────────────────────────────────────────

INSERT INTO ai_models (
  model_id, provider, display_name, capabilities, context_window,
  priority, tier, fallback_priority, free_endpoint, enabled, daily_limit
)
VALUES
  ('gemini-3.1-flash-lite', 'gemini', 'Gemini 3.1 Flash Lite',
   ARRAY['text','vision','file_analysis','structured_output','reasoning','streaming'],
   1048576, 1, 'unknown', 1, true, true, 200),
  ('gemini-3-flash-preview', 'gemini', 'Gemini 3 Flash (Preview)',
   ARRAY['text','vision','file_analysis','structured_output','reasoning','streaming'],
   1048576, 2, 'unknown', 2, true, true, 50),
  ('gemini-3.1-flash-image', 'gemini', 'Gemini 3.1 Flash Image',
   ARRAY['image_generation'], 32768, 1, 'unknown', -1, true, true, 100)
ON CONFLICT (model_id)
DO UPDATE SET
  provider = EXCLUDED.provider,
  display_name = EXCLUDED.display_name,
  capabilities = EXCLUDED.capabilities,
  context_window = EXCLUDED.context_window,
  priority = EXCLUDED.priority,
  fallback_priority = EXCLUDED.fallback_priority,
  free_endpoint = EXCLUDED.free_endpoint,
  enabled = EXCLUDED.enabled,
  daily_limit = EXCLUDED.daily_limit,
  updated_at = now();

-- إيقاف الموديلات البطيئة (قياس حي: 57s و timeout) — لو موجودة في الجدول.
UPDATE ai_models SET enabled = false, daily_limit = 1, updated_at = now()
WHERE model_id IN ('gemini-3.6-flash', 'gemini-3.5-flash');
