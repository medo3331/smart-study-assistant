-- db/160-lesson-quiz-cache-rls.sql — تطبيق RLS policies على lesson_quiz_cache (additive + idempotent)
-- الخلفية: الجدول اتعمل من db/46 (بدون policies)، وملف db/lesson-quiz-cache.sql
-- اللي فيه الـ policies كان مكتوب "MANUAL REVIEW ONLY" فما اتنفذش أبدًا
-- ⇒ RLS مفعّل بدون أي policy ⇒ كل upsert/read من الراوت بيترفض
-- ⇒ كاش الكويز كان معطّل بالكامل (توليد مكرر وكل مرة كلفة AI).
-- الإصلاح: نفس الـ policies الموثّقة — ملكية صارمة (auth.uid() = user_id).

drop policy if exists lesson_quiz_cache_select_own on lesson_quiz_cache;
create policy lesson_quiz_cache_select_own on lesson_quiz_cache
  for select using (auth.uid() = user_id);

drop policy if exists lesson_quiz_cache_insert_own on lesson_quiz_cache;
create policy lesson_quiz_cache_insert_own on lesson_quiz_cache
  for insert with check (auth.uid() = user_id);

drop policy if exists lesson_quiz_cache_update_own on lesson_quiz_cache;
create policy lesson_quiz_cache_update_own on lesson_quiz_cache
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists lesson_quiz_cache_delete_own on lesson_quiz_cache;
create policy lesson_quiz_cache_delete_own on lesson_quiz_cache
  for delete using (auth.uid() = user_id);

-- الجدول اتعمل بدون GRANTs للـ authenticated — RLS policies لوحدها مش كفاية.
grant select, insert, update, delete on lesson_quiz_cache to authenticated;
