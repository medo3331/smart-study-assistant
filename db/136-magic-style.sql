-- db/136-magic-style.sql
--
-- 🎭 اختيار الطالب لطباع ماجيك وصوته.
--    عمودين على profiles — سياسة المالك الموجودة (profiles: owner updates)
--    بتغطيهم تلقائيًا، ومفيش سياسات جديدة.
--    القيم من allowlist في lib/magic/magic-styles.ts (اتحقق منها على السيرفر) —
--    null ⇒ الافتراضي (طباع magic + صوت صاحب الطباع).

alter table public.profiles add column if not exists magic_style text;
alter table public.profiles add column if not exists magic_voice text;
