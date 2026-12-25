-- ============================================================================
-- 170-question-bank.sql
-- Assessment Intelligence Phase 1 (1.4) — بذرة بنك الأسئلة الموحّد
-- ============================================================================
-- المرجع: MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md §3.2-هـ.
--
-- الدور:
--   • تخزين الأسئلة المولَّدة **موازاةً** مع `result_json` (التوافق الكامل:
--     الورقة تعمل كما هي) — أساس إعادة الاستخدام (أسئلة المتابعة العلاجية
--     تُسحب من هنا بلا توليد جديد ⇒ تقليل الكريدت) والتحليل الإحصائي
--     لجودة الأسئلة (correct_rate في Phase 3).
--   • `verification_status` بنفس نمط البنك الرسمي (pending/verified/rejected)
--     و`gate_stats` (G2/G3/G4) لكل سؤال — مصدر قياس Source Support Rate.
--
-- ⚠️ **أمن مقصود**: الجدول يحفظ الأسئلة **بمفاتيح إجاباتها** — لذلك لا توجد
--    أي سياسة RLS للعميل في MVP (enable + force فقط). القراءة والكتابة عبر
--    service-role من راوت التوليد. نفس مبدأ «المفتاح مايغادرش القاعدة».
--    (Phase 4 يضيف `org_id` + سياسات مؤسسية عند دخول المدارس.)
--
-- idempotent: IF NOT EXISTS في كل العبارات.
-- ============================================================================

create table if not exists public.question_bank_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid null references public.exam_sessions(id) on delete set null,
  item_id uuid null references public.exam_session_items(id) on delete set null,
  -- 📄/🎙️/🌍 نوع المصدر — نفس `ExamSourceKind` في lib/ai/exam-sources.ts.
  source_kind text not null check (source_kind in ('recording','document','topic')),
  -- معرّف المصدر: lecture/document uuid، أو نص الموضوع (مقصوص 300).
  source_id text null,
  question_index int not null default 0 check (question_index >= 0),
  -- السؤال الكامل (union الأنواع الثلاثة مع source_quote) — سيرفري فقط.
  question jsonb not null check (jsonb_typeof(question) = 'object'),
  verification_status text not null default 'verified'
    check (verification_status in ('pending','verified','rejected')),
  gate_stats jsonb null check (gate_stats is null or jsonb_typeof(gate_stats) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists idx_question_bank_items_user_source
  on public.question_bank_items (user_id, source_kind, source_id);
create index if not exists idx_question_bank_items_session
  on public.question_bank_items (session_id);
create index if not exists idx_question_bank_items_verification
  on public.question_bank_items (user_id, verification_status);

alter table public.question_bank_items enable row level security;
alter table public.question_bank_items force row level security;

-- ⚠️ بسياسات مقصودة: لا SELECT/INSERT/UPDATE للعميل — service-role فقط.

-- ============================================================================
-- تحقق بعد التطبيق (SELECT فقط):
--   select to_regclass('public.question_bank_items');
--   select count(*) from pg_policies where schemaname='public'
--     and tablename='question_bank_items';  -- 0
--   select has_table_privilege('authenticated', 'question_bank_items', 'SELECT');  -- true لكن RLS force بلا سياسات ⇒ صفر صفوف دائماً
-- ============================================================================
