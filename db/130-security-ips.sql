-- ===========================================================================
-- MAGICLY — C24 — الأمان: أجهزة المستخدمين (IP) + حظر الأجهزة
-- ---------------------------------------------------------------------------
-- user_known_ips: كل جهاز (IP) دخل منه المستخدم — بتتسجل تلقائيًا من إرسال
--   الرسايل (trackUserIp). الوصول عبر service client فقط (RLS بلا سياسات).
-- banned_ips: أجهزة محظورة — بتتحقق في إرسال الرسايل، الجهاز المحظور
--   مابيعرفش يبعت ни رسالة ولا يشارك.
-- Idempotent.
-- ===========================================================================

create table if not exists public.user_known_ips (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  ip         text not null,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  unique (user_id, ip)
);

create index if not exists idx_user_known_ips_user
  on public.user_known_ips (user_id);

create index if not exists idx_user_known_ips_ip
  on public.user_known_ips (ip);

alter table public.user_known_ips enable row level security;

create table if not exists public.banned_ips (
  id         uuid primary key default gen_random_uuid(),
  ip         text not null unique,
  user_id    uuid references auth.users (id) on delete set null,
  reason     text,
  banned_by  uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_banned_ips_ip
  on public.banned_ips (ip);

alter table public.banned_ips enable row level security;
