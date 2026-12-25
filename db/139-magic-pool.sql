-- ============================================================================
-- 139 — MAGIC POOL 🎱 (Gaming Hub Revamp)
-- التاريخ: نوفمبر ٢٠٢٦
--
-- لعبة البلياردو المبنية من الصفر — بتتسجل عبر نفس arcade_submit_score
-- (db/124) بلعبة جديدة: 'pool'.
--
-- اللي محتاجه سيرفر-سايد: توسيع قيد game_profiles بـ 'pool' — وكل
-- الميكانيكا الجاهزة تشتغل لوحدها: XP سيرفر-محسوب، أول فوز/يوم ٥ كوين
-- (arcade_win)، إنجازات، ترتيب بـ arcade_leaderboard. اللعبة مهارية
-- محلية (زي run) — مفيش جداول جديدة.
-- ============================================================================

BEGIN;

-- توسيع قيد الألعاب — نفس اسم القيد الأصلي من db/124
alter table public.game_profiles drop constraint if exists game_profiles_game_chk;
alter table public.game_profiles add constraint game_profiles_game_chk
  check (game_id in
    ('chess', 'memory', 'reaction', 'quiz', 'penalty', 'blocks', 'run',
     'football_penalty', 'pool'));

COMMIT;
