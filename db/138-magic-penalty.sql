-- ============================================================================
-- 138 — MAGIC PENALTY ⚽ (Magic Football Universe — Phase 2)
-- التاريخ: ديسمبر ٢٠٢٦
--
-- لعبة ركلات الجزاء المهارية جوه Football Universe — بتتسجل عبر نفس
-- arcade_submit_score (db/124) بلعبة جديدة: 'football_penalty'.
--
-- كل اللي محتاجه سيرفر-سايد:
--   ١) توسيع قيد game_profiles بـ 'football_penalty' — وكل الميكانيكا
--      الجاهزة تشتغل لوحدها: XP سيرفر-محسوب، أول فوز/يوم ٥ كوين
--      (arcade_win)، إنجازات، ترتيب بـ arcade_leaderboard.
--   ٢) مفيش جداول جديدة — نتايج الجولات في game_profiles، والجولة
--      الواحدة مالهاش حالة سيرفر (اللعبة مهارية محلية زي run/chess-AI).
--      الدويلات الأونلاين (vs Friend / Online Duel) جاية في مرحلة لاحقة
--      وهتاخد جداولها ساعتها.
-- ============================================================================

BEGIN;

-- توسيع قيد الألعاب — نفس اسم القيد الأصلي من db/124
alter table public.game_profiles drop constraint if exists game_profiles_game_chk;
alter table public.game_profiles add constraint game_profiles_game_chk
  check (game_id in
    ('chess', 'memory', 'reaction', 'quiz', 'penalty', 'blocks', 'run',
     'football_penalty'));

COMMIT;
