-- ============================================================================
-- 169-exam-answer-key-lockdown.sql
-- Assessment Intelligence Phase 1 (1.1) — قفل مفتاح الإجابة على السيرفر
-- ============================================================================
-- المرجع: MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md §7-س1 (P0).
--
-- المشكلة المُثبتة بالـAudit: الامتحان المولَّد كان يُرسل مفتاح الإجابة
-- (correctAnswer/explanation في `result_json`) للعميل أثناء الحل عبر
-- ثلاثة مسارات:
--   ① قراءة العميل المباشرة لـ`exam_session_items.result_json` (RLS مالك).
--   ② الـRPC `get_exam_session_item_state` الممنوح لـ`authenticated`
--      والذي يُعيد `result_json` — قابل للاستدعاء المباشر من PostgREST.
--   ③ استجابة راوت المعالجة نفسها (`result: generated.review`).
-- (المسار ③ يُصلَّح في الكود؛ ① و② هنا.)
--
-- الفلسفة المعتمدة (نفس بنك الامتحانات الرسمي في exam-bank/questions):
-- **المفتاح لا يُسحب أصلاً — ليس يُسحب ويُفلتر** ⇒ قصر أعمدة SELECT.
--
-- idempotent: كل العبارات CREATE OR REPLACE / REVOKE / GRANT آمنة للتكرار.
-- ⚠️ **ترتيب النشر**: يُطبَّق مع (أو قبل) إصدار الكود المرافق — الكود
--    الجديد لا يعتمد على `result_json` من العميل إطلاقاً، لكن الكود القديم
--    سيفشل بعد تطبيق هذا الملف (سلوك مقصود: القفل أولاً).
-- ============================================================================

-- ═══════════════════════════════════════════════════════════
-- 1) RPC حالة البند — بدون `result_json` (مسار ②)
--    نفس الدالة والاسم: كل مستهلكيها السيرفيون يحتاجون الحالة فقط
--    (`status/is_claimed/is_ready`) لا النتيجة.
--
--    ⚠️ نوع الـreturn يتغيّر (سقوط `result_json`) ⇒ CREATE OR REPLACE
--    يرفضه PostgreSQL («cannot change return type») ⇒ DROP أولاً.
--    الملف يُنفَّذ كوحدة واحدة (implicit transaction) فلا لحظة بلا دالة.
-- ═══════════════════════════════════════════════════════════
drop function if exists public.get_exam_session_item_state(uuid);
create or replace function public.get_exam_session_item_state(
  p_item_id uuid
)
returns table (
  id uuid,
  status text,
  attempt_count int,
  claimed_at timestamptz,
  lease_expires_at timestamptz,
  is_claimed boolean,
  is_ready boolean
)
language sql
security definer
set search_path = public, pg_catalog
as $$
  select
    i.id,
    i.status,
    i.attempt_count,
    i.claimed_at,
    i.lease_expires_at,
    (i.status = 'processing' and i.lease_expires_at > now()) as is_claimed,
    (i.status = 'ready') as is_ready
  from public.exam_session_items as i
  where i.id = p_item_id
    and i.user_id = auth.uid();
$$;

revoke all on function public.get_exam_session_item_state(uuid) from public;
revoke all on function public.get_exam_session_item_state(uuid) from anon;
grant execute on function public.get_exam_session_item_state(uuid) to authenticated;
grant execute on function public.get_exam_session_item_state(uuid) to service_role;

-- ═══════════════════════════════════════════════════════════
-- 2) أعمدة `exam_session_items` — سحب `result_json` و`claim_token` من
--    العميل (مسار ①). الكتابة عبر الـRPC/service-role كما هي، والقراءة
--    للعميل تصبح على أعمدة الحالة فقط.
--
--    ⚠️ `claim_token` مستبعد أيضاً (رمز استحواذ سيرفري — للعميل لا معنى له).
-- ═══════════════════════════════════════════════════════════
revoke select on public.exam_session_items from authenticated;

-- الأعمدة الأساسية (موجودة دائماً — من db/26).
grant select (
  id, session_id, user_id, lecture_id, ordinal, status,
  claimed_at, lease_expires_at, attempt_count,
  transcript_chars, chunk_count,
  error_code, error_message, started_at, completed_at, created_at, updated_at
) on public.exam_session_items to authenticated;

-- أعمدة الـmigrations اللاحقة (49/50) — إن لم تكن مطبَّقة يُتجاهَل الفشل
-- (نمط الترقية التدريجية المعتمد في هذا المستودع).
do $$
begin
  grant select (document_id) on public.exam_session_items to authenticated;
exception when others then null;
end $$;
do $$
begin
  grant select (topic) on public.exam_session_items to authenticated;
exception when others then null;
end $$;

-- ============================================================================
-- تحقق بعد التطبيق (SELECT فقط):
--   ① الدالة بدون result_json:
--      select proargnames from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--        where n.nspname='public' and p.proname='get_exam_session_item_state';
--   ② العميل لا يستطيع قراءة العمود المقفول:
--      select has_column_privilege('authenticated', 'exam_session_items', 'result_json', 'SELECT');  -- false
--      select has_column_privilege('authenticated', 'exam_session_items', 'status', 'SELECT');       -- true
--   ③ الكتابة عبر service-role تعمل كما هي (بلا تأثير).
-- ============================================================================
