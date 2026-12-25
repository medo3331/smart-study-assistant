-- db/161-visual-assets.sql — Phase 7 (V5): جدول أصول المرئيات (Visual Learning Engine).
-- الهدف: تخزين الأصول المرئية وإعادة استخدامها بالـ hash — «نفس السؤال ⇒ نفس الأصل»
-- (وثيقة MAGICLY_MASTER_ARCHITECTURE_PHASES_4_10.md — Phase 7، بند التكلفة).
--
-- قواعد التصميم:
--   - asset_hash: sha256 hex على «المفتاح المطبع» (topic+type+detail+domain+model+kind)
--     — التطبيع محدد في lib/ai/visual-asset-store.ts (canonicalVisualKey) وهو مصدر الحقيقة.
--     فهرس فريد ⇒ إدخال مكرر مستحيل على مستوى القاعدة، لا على مستوى الكود فقط.
--   - diagram_code: كود Mermaid نصي (رخيص التخزين) — يسمح بإعادة الرسم بلا LLM.
--   - source_ref: jsonb اختياري — يجهز للربط بـ Knowledge Base (Phase 5:
--     knowledge_items.id) أو مصدر مادة/محاضرة/رابط ويب مستشهد به.
--   - disclaimer_required: قاعدة الدقة — المرئي الطبي/العلمي الوصفي يُعرض مع
--     شعار «توضيحي تعليمي — ليس مرجعًا» (lib/ai/prompt-engine.ts).
--   - RLS: ملكية صارمة owner-read/write (نمط db/160). لا policy update —
--     الأصول غير قابلة للتعديل بعد الإنشاء (immutability عن قصد).
--
-- ⚠️ ملف migration فقط — لا يُنفَّذ على أي قاعدة حقيقية في هذه الجولة.

create table if not exists public.visual_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  asset_hash text not null,
  kind text not null check (kind in ('diagram_svg', 'generated_image')),
  storage_path text,
  diagram_code text,
  topic text not null default '',
  domain_id text,
  source_ref jsonb,
  disclaimer_required boolean not null default false,
  model text,
  created_at timestamptz not null default now()
);

-- الفهرس الفريد: مفتاح إعادة الاستخدام — جدالان بنفس الـ hash مستحيلان.
create unique index if not exists visual_assets_hash_uidx
  on public.visual_assets (asset_hash);

-- استعلامات المالك (أحدث الأصول أولًا — عرض «مرئياتي»).
create index if not exists visual_assets_user_created_idx
  on public.visual_assets (user_id, created_at desc);

alter table public.visual_assets enable row level security;

drop policy if exists visual_assets_select_own on public.visual_assets;
create policy visual_assets_select_own on public.visual_assets
  for select using (auth.uid() = user_id);

drop policy if exists visual_assets_insert_own on public.visual_assets;
create policy visual_assets_insert_own on public.visual_assets
  for insert with check (auth.uid() = user_id);

drop policy if exists visual_assets_delete_own on public.visual_assets;
create policy visual_assets_delete_own on public.visual_assets
  for delete using (auth.uid() = user_id);

-- لا update policy: الأصل ثابت بعد إنشائه (نفس الـ hash ⇒ نفس المحتوى بالتعريف).

-- الجدول الجديد يحتاج GRANTs للـ authenticated (نمط db/160 — RLS لوحدها لا تكفي).
-- 🔒 M2 (مراجعة ما قبل Staging): REVOKE صريح أولًا — الصلاحيات الافتراضية في
-- Supabase تمنح authenticated كل شيء شامل TRUNCATE الذي لا تقيّمه سياسات RLS
-- (نفس درس phase4-write-lockdown). المنح بعدها محدد بالقدر الضروري فقط:
-- select/insert/delete عبر سياسات الملكية — بلا update (الأصل ثابت بعد إنشائه).
revoke all on public.visual_assets from anon;
revoke all on public.visual_assets from authenticated;
grant select, insert, delete on public.visual_assets to authenticated;

comment on table public.visual_assets is
  'Phase 7 — أصول المرئيات المخزنة وإعادة استخدامها بالـ hash (canonicalVisualKey في lib/ai/visual-asset-store.ts). ملكية صارمة لكل طالب؛ source_ref يجهز للربط بـ KB (Phase 5).';
