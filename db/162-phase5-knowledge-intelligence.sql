-- ============================================================================
-- db/161-phase5-knowledge-intelligence.sql
-- Phase 5 — Knowledge Intelligence (الأساس): جداول المعرفة المعتمدة + RLS
-- ----------------------------------------------------------------------------
-- PROPOSED, NOT APPLIED. REVIEW BEFORE RUNNING.
-- يُنفَّذ يدويًا من Supabase SQL Editor بعد مراجعة بشرية — آمن للتشغيل المتكرر
-- (كل جملة IF NOT EXISTS / DROP POLICY IF EXISTS / DROP CONSTRAINT IF EXISTS).
--
-- القاعدة الصارمة (قرار المستخدم 2026-11):
--   لا تخزين تلقائي لأي معلومة مشتركة كمعرفة معتمدة لمجرد ظهورها في محادثة.
--   المعرفة تدخل بحالة مراجعة (draft) دائمًا، والاسترجاع التطبيقي من
--   approved فقط، وكل اعتماد يمر بسجل تحقق (knowledge_verifications).
--
-- الفصل الثلاثي:
--   1) Student Memory  = public.ai_memories (db/ai-learning.sql) — لكل طالب.
--   2) Knowledge Base  = الجداول هنا — معرفة مشتركة منسّقة.
--   3) Learning Insights = knowledge_use_stats هنا (أرقام مجمعة بلا معرفات
--      طلاب) — نفس عقد عدادات adaptive في lib/ai/understanding.ts.
--
-- نمط الأمان المعتمد:
--   - magicly_incidents (supabase/migrations/20260426_incidents.sql):
--     كتابة سيرفر-سايد service_role فقط + سياسة قراءة إدارية عبر site_admins.
--   - phase4-diagnostic-answers-write-lockdown.sql: REVOKE صريح للصلاحيات
--     (بما فيها TRUNCATE الذي لا تقيّمه سياسات RLS إطلاقًا) بدل الاعتماد على
--     أن «RLS هي اللي هتغطي». الصلاحية وحدها هي الفحص كله في TRUNCATE.
--   - الاسترجاع للتطبيق server-side فقط (service role يفلتر approved في
--     الكود — app/api/knowledge/search) — لا سياسة SELECT للعملاء العاديين.
--
-- Retention: لا يُنفَّذ آليًا. المرشحات المرفوضة (rejected) يمكن تنظيفها يدويًا
--   بعد 90 يومًا، مثال:
--     DELETE FROM public.knowledge_items
--      WHERE status = 'rejected'
--        AND updated_at < now() - interval '90 days';
--   الأرشفة (archived/superseded) تُحفظ للأثر التدقيقي — حذفها قرار إداري.
--
-- ROLLBACK (مرجعي فقط — لا يُنفَّذ تلقائيًا):
--   drop table if exists public.knowledge_use_stats, public.knowledge_verifications,
--     public.knowledge_item_versions, public.knowledge_items, public.knowledge_sources cascade;
-- ============================================================================

-- ============================================================================
-- 1) knowledge_sources — مصادر المعرفة (مراجع مجردة — لا نص محادثة أبدًا)
-- ============================================================================
-- ref_id مرجع مجرد (معرف صف/رابط) — يُحظر تصميميًا وضع نص رسائل الطالب هنا.
create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('conversation', 'document', 'web', 'admin_provided')),
  -- نوع المرجع المجرد: 'chat_conversation' / 'document' / 'lecture' / 'web_result' / 'admin_note'
  ref_type text,
  -- معرف المرجع المجرد فقط — ممنوع أي نص محادثة أو محتوى طالب في هذا الجدول
  ref_id text,
  url text,
  -- تسمية وصفية قصيرة للمصدر (عنوان مقال/ملف/نطاق) — ليست محتوى
  title text check (title is null or char_length(title) between 1 and 200),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists knowledge_sources_kind_idx on public.knowledge_sources (kind);
create index if not exists knowledge_sources_created_at_idx on public.knowledge_sources (created_at desc);

-- ============================================================================
-- 2) knowledge_items — عناصر المعرفة (الاسترجاع من approved فقط)
-- ============================================================================
create table if not exists public.knowledge_items (
  id uuid primary key default gen_random_uuid(),
  -- مفتاح موضوع مطبّع عربيًا — يُحسب في الكود بنفس منطق normalizeArabicTokens
  -- (lib/magic/memory.ts) لضمان التقاطع بين الاستعلام والعنصر.
  topic_key text not null check (char_length(topic_key) between 2 and 160),
  subject text,
  -- معرف المجال التدريسي من سجل teaching-domains (كود — لا FK حتى لا ينحرف
  -- الميجراسيون عن السجل المفتوح في lib/ai/teaching-domains.ts).
  domain text,
  content text not null check (char_length(content) between 1 and 4000),
  status text not null default 'draft' check (status in (
    'draft', 'in_review', 'verified', 'approved', 'rejected', 'archived', 'superseded')),
  version integer not null default 1 check (version >= 1),
  language text check (language in ('ar', 'en', 'mixed')),
  confidence numeric(4,3) check (confidence is null or (confidence >= 0 and confidence <= 1)),
  primary_source_id uuid references public.knowledge_sources (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  -- الاعتماد بلا مراجع بشري محظور على مستوى قيد الصف نفسه (إضافة إلى سجل
  -- التحقق الإلزامي knowledge_verifications الذي يفرضه كود الاعتماد) —
  -- القيد يُضاف بـ ALTER أسفل الجدول (نمط drop-if-exists + add للقابلية للتكرار).
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  published_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- النسخة الجديدة من نفس الموضوع تستبدل القديمة (status='superseded') —
-- التفرد على (topic_key, version) يمنع ازدواج الترقيم لنفس الموضوع.
create unique index if not exists knowledge_items_topic_version_uq
  on public.knowledge_items (topic_key, version);
create index if not exists knowledge_items_topic_status_idx
  on public.knowledge_items (topic_key, status);
create index if not exists knowledge_items_domain_status_idx
  on public.knowledge_items (domain, status);
create index if not exists knowledge_items_updated_at_idx
  on public.knowledge_items (updated_at desc);

-- قيد مستوى الصف: لا حالة approved بدون مراجع بشري موثق في الصف نفسه.
alter table public.knowledge_items
  drop constraint if exists knowledge_items_approved_requires_reviewer;
alter table public.knowledge_items
  add constraint knowledge_items_approved_requires_reviewer
  check (status <> 'approved' or (reviewed_by is not null and reviewed_at is not null));

-- ============================================================================
-- 3) knowledge_item_versions — أثر تدقيقي لكل نسخة (من عدّل ومن اعتمد)
-- ============================================================================
create table if not exists public.knowledge_item_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  version integer not null,
  content text not null,
  status text not null,
  changed_by uuid references auth.users (id) on delete set null,
  change_note text,
  created_at timestamptz not null default now(),
  unique (item_id, version)
);

create index if not exists knowledge_item_versions_item_idx
  on public.knowledge_item_versions (item_id, version desc);

-- ============================================================================
-- 4) knowledge_verifications — سجل التحقق (إلزامي قبل الاعتماد)
-- ============================================================================
-- لا يجوز اعتماد عنصر (approved) بدون صف verdict='pass' هنا على الأقل —
-- يفرضه كود /api/admin/knowledge/[id]/approve قبل أي تحديث حالة.
create table if not exists public.knowledge_verifications (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  method text not null check (method in ('source_cross_check', 'admin_review', 'gold_eval')),
  verdict text not null check (verdict in ('pass', 'fail', 'needs_work')),
  notes text,
  checked_by uuid references auth.users (id) on delete set null,
  checked_at timestamptz not null default now()
);

create index if not exists knowledge_verifications_item_idx
  on public.knowledge_verifications (item_id, checked_at desc);

-- ============================================================================
-- 5) knowledge_use_stats — أرقام استخدام مجمعة (بلا أي معرفات طلاب)
-- ============================================================================
-- نفس عقد الخصوصية في عدادات adaptive (lib/ai/understanding.ts): أرقام فقط.
-- تصميميًا: لا عمود user_id ولا أي عمود يصل بهذا الجدول بهوية طالب.
create table if not exists public.knowledge_use_stats (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.knowledge_items (id) on delete cascade,
  day date not null,
  retrievals integer not null default 0,
  citations integer not null default 0,
  unique (item_id, day)
);

create index if not exists knowledge_use_stats_day_idx on public.knowledge_use_stats (day);

-- ============================================================================
-- RLS — نمط magicly_incidents + write-lockdown
-- ============================================================================
-- المبدأ (مستفاد من db/phase4-diagnostic-answers-write-lockdown.sql):
-- TRUNCATE لا تقيّمه سياسات RLS — الصلاحية وحدها هي الفحص. لذلك REVOKE صريح
-- لكل شيء من anon وauthenticated، ثم منح SELECT فقط لـ authenticated ليشتغل
-- سياسة القراءة الإدارية (site_admins)، وكل الكتابة service_role حصرًا.

alter table public.knowledge_sources enable row level security;
alter table public.knowledge_items enable row level security;
alter table public.knowledge_item_versions enable row level security;
alter table public.knowledge_verifications enable row level security;
alter table public.knowledge_use_stats enable row level security;

-- ----------------------------------------------------------------sources----
revoke all on public.knowledge_sources from anon;
revoke all on public.knowledge_sources from authenticated;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_sources from anon;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_sources from authenticated;
grant select on public.knowledge_sources to authenticated;
grant all on public.knowledge_sources to service_role;

-- ------------------------------------------------------------------items----
revoke all on public.knowledge_items from anon;
revoke all on public.knowledge_items from authenticated;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_items from anon;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_items from authenticated;
grant select on public.knowledge_items to authenticated;
grant all on public.knowledge_items to service_role;

-- ----------------------------------------------------------------versions---
revoke all on public.knowledge_item_versions from anon;
revoke all on public.knowledge_item_versions from authenticated;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_item_versions from anon;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_item_versions from authenticated;
grant select on public.knowledge_item_versions to authenticated;
grant all on public.knowledge_item_versions to service_role;

-- -----------------------------------------------------------verifications---
revoke all on public.knowledge_verifications from anon;
revoke all on public.knowledge_verifications from authenticated;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_verifications from anon;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_verifications from authenticated;
grant select on public.knowledge_verifications to authenticated;
grant all on public.knowledge_verifications to service_role;

-- ---------------------------------------------------------------use-stats---
revoke all on public.knowledge_use_stats from anon;
revoke all on public.knowledge_use_stats from authenticated;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_use_stats from anon;
revoke insert, update, delete, truncate, trigger, references on public.knowledge_use_stats from authenticated;
grant select on public.knowledge_use_stats to authenticated;
grant all on public.knowledge_use_stats to service_role;

-- ----------------------------------------------------------------------------
-- سياسات القراءة الإدارية فقط (نمط admin_read_incidents عبر site_admins).
-- ممنوع تصميميًا: أي سياسة INSERT/UPDATE/DELETE لأي دور عميل، وأي سياسة
-- SELECT عامة للعملاء — الاسترجاع التطبيقي يمر من السيرفر (service role
-- يفلتر status='approved' في app/api/knowledge/search).
-- ----------------------------------------------------------------------------

drop policy if exists "phase5 knowledge: admins read sources" on public.knowledge_sources;
create policy "phase5 knowledge: admins read sources"
  on public.knowledge_sources for select
  to authenticated
  using (
    exists (
      select 1 from public.site_admins
      where site_admins.user_id = auth.uid()
    )
  );

drop policy if exists "phase5 knowledge: admins read items" on public.knowledge_items;
create policy "phase5 knowledge: admins read items"
  on public.knowledge_items for select
  to authenticated
  using (
    exists (
      select 1 from public.site_admins
      where site_admins.user_id = auth.uid()
    )
  );

drop policy if exists "phase5 knowledge: admins read versions" on public.knowledge_item_versions;
create policy "phase5 knowledge: admins read versions"
  on public.knowledge_item_versions for select
  to authenticated
  using (
    exists (
      select 1 from public.site_admins
      where site_admins.user_id = auth.uid()
    )
  );

drop policy if exists "phase5 knowledge: admins read verifications" on public.knowledge_verifications;
create policy "phase5 knowledge: admins read verifications"
  on public.knowledge_verifications for select
  to authenticated
  using (
    exists (
      select 1 from public.site_admins
      where site_admins.user_id = auth.uid()
    )
  );

drop policy if exists "phase5 knowledge: admins read use stats" on public.knowledge_use_stats;
create policy "phase5 knowledge: admins read use stats"
  on public.knowledge_use_stats for select
  to authenticated
  using (
    exists (
      select 1 from public.site_admins
      where site_admins.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- تعليقات توثيقية
-- ----------------------------------------------------------------------------
comment on table public.knowledge_items IS
  'Phase 5 Knowledge Intelligence — curated shared knowledge. Retrieval is server-side only and filters status=approved. No client write path exists (service_role only). Approved rows require reviewed_by/reviewed_at (row check) and a knowledge_verifications pass row (API-enforced).';
comment on table public.knowledge_sources IS
  'Phase 5 — abstract knowledge provenance. ref_id is an identifier, never conversation text. Student personal content must never be stored here.';
comment on table public.knowledge_verifications IS
  'Phase 5 — mandatory verification log. Approve flow must insert a pass row (admin_review/source_cross_check/gold_eval) before setting status=approved.';
comment on table public.knowledge_use_stats IS
  'Phase 5 — aggregate-only usage counters per item per day. No student identifiers by design (same contract as adaptive counters in understanding.ts).';
