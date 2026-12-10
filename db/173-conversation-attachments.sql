-- ============================================================================
-- 173 — سجل مرفقات المحادثات (Phase 0.5a — Conversation & Document Lifecycle)
-- ============================================================================
-- الهدف: ربط كل ملف مرفق في الشات بالمستخدم والمحادثة والملف الأصلي —
-- لا بمجرد اسم الملف. أساس:
--   · استمرارية المرفق بين رسائل المحادثة (متابعة بلا إعادة رفع).
--   · عزل تام: الاسترجاع دائمًا بـ user_id + conversation_id.
--   · منع التضخم: dedupe بالـ checksum داخل المحادثة (شرط معماري 5).
--   · TTL: ملفات الشات مؤقتة افتراضيًا (origin='chat' + expires_at)،
--     وملفات المكتبة دائمة.
--
-- ⚠️ idempotent بالكامل — آمن لإعادة التشغيل.
-- ⚠️ يتطلب وجود chat_conversations و files و documents و materials
--    (كلها موجودة في migrations سابقة).
-- ============================================================================

-- ١) جدول سجل المرفقات.
create table if not exists public.conversation_attachments (
  id uuid primary key default gen_random_uuid(),

  -- صاحب المرفق — RLS owner-only، والحذف مع الحساب.
  user_id uuid not null references auth.users (id) on delete cascade,

  -- المحادثة المستخدمة فيها — cascade: حذف المحادثة يحذف الروابط فقط،
  -- والملف الأصلي والفهرس يعيشان (شرط 1: عدم فقدان الملفات).
  conversation_id uuid not null references public.chat_conversations (id) on delete cascade,

  -- مراجع اختيارية: المستند المفهرس، المادة في مساحة العمل، صف الملف.
  document_id uuid references public.documents (id) on delete set null,
  material_id uuid references public.materials (id) on delete set null,
  file_id uuid references public.files (id) on delete set null,

  -- هوية الملف.
  original_name text not null,
  file_type text,
  file_size bigint,

  -- sha-256 لبايتات الملف الأصلي — dedupe داخل المحادثة (computeChecksum).
  checksum text,

  -- processing → ready | partial | failed (نفس مفردات documents.status).
  status text not null default 'processing'
    check (status in ('processing','ready','partial','failed')),

  -- خريطة المحتوى القصيرة (~2000 حرف) للعرض الفوري قبل اكتمال الفهرسة.
  brief text,

  -- الوحدات اللي متقرتش (نفس منطق documents.unread_pages) — صدق جزئي.
  unread_pages integer[] not null default '{}',

  -- عدّاد إعادة المحاولة للفهرسة (سقف 3 — sweep الـcron).
  ingest_attempts integer not null default 0,

  -- تمديد العمر بالاستخدام — آخر رسالة استخدمت المرفق.
  last_used_at timestamptz not null default now(),

  -- انتهاء الصلاحية للـTTL (ملفات الشات) — null = دائم.
  expires_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ٢) الفهارس.
-- استرجاع مرفقات محادثة بترتيب زمني.
create index if not exists conversation_attachments_conv_created_idx
  on public.conversation_attachments (conversation_id, created_at desc);

-- sweep المعالجة المعلقة/المنتهية (daily-maintenance).
create index if not exists conversation_attachments_status_idx
  on public.conversation_attachments (status)
  where status in ('processing','failed');

-- dedupe: مرفقات محادثة بنفس الـchecksum.
create index if not exists conversation_attachments_conv_checksum_idx
  on public.conversation_attachments (conversation_id, checksum)
  where checksum is not null;

-- تنظيف الـTTL.
create index if not exists conversation_attachments_expires_idx
  on public.conversation_attachments (expires_at)
  where expires_at is not null;

-- ٣) الـtrigger الموحّد لـupdated_at (نفس set_updated_at في db/14-lectures.sql).
drop trigger if exists conversation_attachments_set_updated_at on public.conversation_attachments;
create trigger conversation_attachments_set_updated_at
  before update on public.conversation_attachments
  for each row
  execute function public.set_updated_at();

-- ٤) RLS — نمط documents: المالك فقط (select/insert/update/delete).
alter table public.conversation_attachments enable row level security;

drop policy if exists "conversation_attachments: owner reads"   on public.conversation_attachments;
drop policy if exists "conversation_attachments: owner writes"  on public.conversation_attachments;
drop policy if exists "conversation_attachments: owner updates" on public.conversation_attachments;
drop policy if exists "conversation_attachments: owner deletes" on public.conversation_attachments;

create policy "conversation_attachments: owner reads"
  on public.conversation_attachments for select
  using (auth.uid() = user_id);
create policy "conversation_attachments: owner writes"
  on public.conversation_attachments for insert
  with check (auth.uid() = user_id);
create policy "conversation_attachments: owner updates"
  on public.conversation_attachments for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "conversation_attachments: owner deletes"
  on public.conversation_attachments for delete
  using (auth.uid() = user_id);

-- ٥) أعمدة TTL والأصل على files — nullable مع default آمن للموجود.
alter table public.files add column if not exists expires_at timestamptz;
alter table public.files add column if not exists origin text not null default 'library';

comment on table public.conversation_attachments is
  'Phase 0.5a — سجل مرفقات المحادثات: ربط (مستخدم، محادثة، مستند، ملف) مع حالة المعالجة والـchecksum للـdedupe وTTL للملفات المؤقتة. العزل: RLS owner + استرجاع دائمًا بـ(user_id, conversation_id).';
