-- 153 — 🚻 جنس الطالب (لصيغ الترحيب والنبرة الشخصية)
--   profiles.gender: 'male' | 'female' | NULL (مش محدد = صيغة محايدة).
--   الطالب بيختارها بنفسه من إعدادات الشخصية — مفيش استنتاج ولا تخمين.
--   تشغيل يدوي في Supabase (نفس نمط db/136-magic-style.sql).

alter table public.profiles add column if not exists gender text;

-- allowlist بسيط — أي قيمة غريبة تترفض على مستوى الداتابيز كمان.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_gender_check'
  ) then
    alter table public.profiles add constraint profiles_gender_check
      check (gender is null or gender in ('male', 'female'));
  end if;
end $$;
