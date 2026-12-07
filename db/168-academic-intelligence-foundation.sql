-- ============================================================================
-- db/168-academic-intelligence-foundation.sql
-- Academic Content Intelligence — الأساس الأمني + أعمدة الفهم
-- ----------------------------------------------------------------------------
-- PROPOSED, NOT APPLIED. يُنفَّذ يدويًا من Supabase SQL Editor بعد مراجعة بشرية.
-- كل عبارة guarded (IF NOT EXISTS / DROP POLICY IF EXISTS) ⇒ آمن للتشغيل المتكرر.
--
-- يتضمّن (بالترتيب):
--   1) create extension vector — كان مفقودًا من كل الـ migrations
--      (db/knowledge-base.sql كان يفترض "Step 1" غير موجودة).
--   2) إصلاح أمني حرِج: سياسة القراءة العامة على knowledge_base (USING (true)
--      في db/knowledge-base-rls.sql:11-12) كانت تكشف صفحات مستندات كل الطلاب
--      للـ anon. نستبدلها بسياسة مالك + عيّنات عامة (source_type='sample').
--   3) match_knowledge — إعادة تعريف بفلتر مالك إلزامي (auth.uid()) بدل
--      الاستعلام العابر للمستخدمين، وSTABLE بدل IMMUTABLE (بتقرأ جدولًا).
--   4) أعمدة الفهم على documents: checksum (dedupe/سلامة)، classification
--      (jsonb مع ثقة وأدلة)، class_confirmed (تصحيح الطالب يحمي التصنيف)،
--      summary، processing_error، processed_at.
--   5) فهارس: dedupe على (user_id, checksum) وجلب صفحات المستند.
--
-- ROLLBACK (مرجعي فقط — لا يُنفَّذ تلقائيًا):
--   alter table public.documents
--     drop column if exists checksum, drop column if exists classification,
--     drop column if exists class_confirmed, drop column if exists summary,
--     drop column if exists processing_error, drop column if exists processed_at;
--   drop index if exists documents_user_checksum_uq;
--   drop index if exists knowledge_base_user_source_idx;
--   -- ثم أعِد تنفيذ db/knowledge-base.sql + db/fix-match-knowledge.sql
--   -- (يعيدون السياسة العامة والنسخة غير المفلترة — لا تفعل ذلك في الإنتاج).
-- ============================================================================

-- 1) امتداد الـ vector — مطلوب لأي عمود VECTOR(1536) في knowledge_base.
-- ⚠️ في Supabase الامتدادات تُثبَّت في schema `extensions` — بنحدده صريحًا
--    (لو متسطّب في schema تاني، `if not exists` تبقى no-op بلا نقل).
create extension if not exists vector with schema extensions;

-- ============================================================================
-- 2) إصلاح RLS على knowledge_base — إغلاق القراءة العامة
-- ============================================================================
-- ⚠️ حرِج: الجدول يخزّن صفحات مستندات الطلاب (user_id + source_id + المحتوى).
--    السياسة القديمة USING (true) كانت تسمح لأي زائر بقراءتها كلها.
--    ⚠️ لازم إسقاط *كل* سياسات القراءة القديمة — السياسات المتسامحة
--    بتتجمع بـ OR، فأي واحدة قديمة متسربة بتلغي الإصلاح كله:
--      - "Allow public read access" (USING (true))
--      - "kb_read_samples_and_own" (موجودة في القاعدة الحية — مرجعها #39)

drop policy if exists "Allow public read access" on public.knowledge_base;
drop policy if exists "kb_read_samples_and_own" on public.knowledge_base;

-- القراءة: المالك لصفوفه، والعيّنات العامة المقصودة فقط للجميع.
-- ⚠️ العيّنات = user_id is null **و** source_type='sample' (قيد
--    kb_source_type_kind_check في القاعدة) — صف 'user' فقد مالكه
--    (user_id null) يبقى غير مقروء لأي حد (سلوك آمن بالتصميم).
drop policy if exists "kb read own or samples" on public.knowledge_base;
create policy "kb read own or samples" on public.knowledge_base
  for select
  using (
    user_id = auth.uid()
    or (user_id is null and (source_type = 'sample' or source_type is null))
  );

-- الكتابة: نفس نمط db/39 — سياسات مالك ضيقة للـ authenticated
-- (مسارات الـ ingestion بتدخل عبر جلسة المستخدم بفلتر مالك في الكود + RLS هنا).
-- ⚠️ ممنوع REVOKE insert من authenticated — كان هيكسّر مسار صفحات
--    المستندات كله (permission denied يتفوق على RLS).
drop policy if exists "kb_insert_own" on public.knowledge_base;
create policy "kb_insert_own" on public.knowledge_base
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "kb_update_own" on public.knowledge_base;
create policy "kb_update_own" on public.knowledge_base
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "kb_delete_own" on public.knowledge_base;
create policy "kb_delete_own" on public.knowledge_base
  for delete to authenticated
  using (auth.uid() = user_id);

-- anon: لا كتابة إطلاقًا. القراءة الخاصة محجوبة بالسياسة أعلاه.
revoke insert, update, delete on public.knowledge_base from anon;

-- defense in depth: TRUNCATE لا يخضع لـ RLS إطلاقًا — الرصيد الحي في الإنتاج
-- (PRE-FLIGHT CONFIRMED) يمنح anon وauthenticated صلاحية TRUNCATE على
-- knowledge_base. لا يوجد أي مسار تطبيقي يقطع الجدول، فنغلق الباب.
revoke truncate on public.knowledge_base from anon, authenticated;

-- ============================================================================
-- 3) match_knowledge بفلتر مالك إلزامي
-- ============================================================================
-- النسخة القديمة كانت تقبل أي query بلا user filter ⇒ استرجاع عابر للمستخدمين.
-- النسخة الجديدة تفرض مالك الصف دائمًا عبر auth.uid() (وليس باراميترًا يُثق به
-- العميل)، وتدعم فلاتر اختيارية للمصدر، وتُعلَم STABLE (تقرأ جدولًا —
-- IMMUTABLE كانت وعدًا كاذبًا للمُخطِّط).

-- ⚠️ لازم إسقاط التوقيع القديم (vector, integer, text) **قبل** الإنشاء:
--    CREATE OR REPLACE بتوقيع مختلف (5 باراميترات) بتعمل *overload* مش
--    استبدال — النسخة القديمة بلا فلتر مالك وبتصلاحيات PUBLIC كانت هتفضل
--    حية جنب الجديدة. (PRE-FLIGHT CONFIRMED: التوقيع الحي في الإنتاج
--    هو (vector, integer, text) — بدون فلتر مالك و granted لـ PUBLIC/anon.)
drop function if exists public.match_knowledge(vector, integer, text);

create or replace function public.match_knowledge(
  query_embedding vector(1536),
  match_count int default 5,
  filter_subject text default null,
  filter_user_id uuid default null,  -- ⟵ مسموح فقط لأن الدالة SECURITY INVOKER:
                                     --    للمستخدم العادي تفرض RLS (مالك فقط)،
                                     --    وservice_role موثوق سيرفر-سايد.
  filter_source_id uuid default null
)
returns table (
  id uuid,
  content text,
  source_name text,
  source_page text,
  subject text,
  source_id uuid,
  similarity float
)
language plpgsql
stable
security invoker
-- ⚠️ الامتداد ممكن يكون في `extensions` schema — لازم يكون في مسار البحث
--    عشان معامل `<=>` يتلقط جوّه الدالة.
set search_path = public, extensions
as $$
begin
  return query
  select
    kb.id,
    kb.content,
    kb.source_name,
    kb.source_page,
    kb.subject,
    kb.source_id,
    (1 - (kb.embedding <=> query_embedding))::float as similarity
  from knowledge_base kb
  where kb.user_id = coalesce(filter_user_id, auth.uid())  -- ⟵ مالك إلزامي
    and kb.embedding is not null
    and (filter_subject is null or kb.subject = filter_subject)
    and (filter_source_id is null or kb.source_id = filter_source_id)
  order by kb.embedding <=> query_embedding asc
  limit least(greatest(match_count, 1), 50);  -- ⟵ سقف ضد limit ضخم
end;
$$;

-- الصلاحيات: anon ممنوع نهائيًا (سطحه عبر PostgREST يرجّع فاضي لـ auth.uid()
-- null أصلاً، لكننا نغلق الباب بالصلاحية نفسها — defense in depth).
revoke execute on function public.match_knowledge(vector, integer, text, uuid, uuid) from anon, public;
grant execute on function public.match_knowledge(vector, integer, text, uuid, uuid)
  to authenticated, service_role;

-- ============================================================================
-- 4) أعمدة الفهم على documents
-- ============================================================================

alter table public.documents
  add column if not exists checksum text,
  add column if not exists classification jsonb,
  add column if not exists class_confirmed boolean not null default false,
  add column if not exists summary text,
  add column if not exists processing_error text,
  add column if not exists processed_at timestamptz;

-- checksum = sha256 hex (64 حرفًا) — قيد رقة يمنع قيمًا مشوّهة.
alter table public.documents
  drop constraint if exists documents_checksum_format_check;
alter table public.documents
  add constraint documents_checksum_format_check
  check (checksum is null or checksum ~ '^[0-9a-f]{64}$');

-- Dedupe: نفس الطالب + نفس محتوى الملف (بغضّ النظر عن الاسم) ⇒ صف واحد.
-- partial index لأن القيد على checksum غير الفارغ فقط.
create unique index if not exists documents_user_checksum_uq
  on public.documents (user_id, checksum)
  where checksum is not null;

-- ============================================================================
-- 5) فهارس الاسترجاع
-- ============================================================================

-- جلب صفحات مستند معيّن (المسار الأكثر تكرارًا في العرض والاسترجاع).
create index if not exists knowledge_base_user_source_idx
  on public.knowledge_base (user_id, source_id);

-- البحث الكلمي المسند بالمالك (keyword retrieval) على المحتوى.
create index if not exists knowledge_base_user_id_idx
  on public.knowledge_base (user_id)
  where user_id is not null;

-- ============================================================================
-- 6) تحديث سجل التعليق التقني — N-011 (schema drift) يُغلق جزئيًا:
--    الأعمدة الحية (user_id, source_type, source_kind, source_id,
--    chunk_index, processing_version, workspace_subject_id) صارت الآن
--    موثّقة في هذا الملف عبر الفهارس والسياسات أعلاه. التسوية الكاملة
--    (إعادة CREATE TABLE canonical) تبقى قرارًا هجرةً مستقبلية.
-- ============================================================================
