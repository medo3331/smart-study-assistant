-- ============================================================================
-- credits-economy-expansion.sql — توسعة نظام الكريدت (موافقة صاحب المنتج)
-- ============================================================================
-- ١) coupons — أكواد خصم يديرها الأدمن، تُطبق على طلبات الشراء (خطط/كريدت/كوينز).
--    القراءة عبر service client فقط (RLS مقفول — لا سياسات عامة).
-- ٢) bundles — حزم مجمعة (اشتراك + كريدت هدية) بسعر مخفض. قراءة عامة للمتجر.
-- ٣) purchase_requests: أعمدة coupon_code/discount_amount/bundle_id + توسيع
--    قيود kind لتشمل 'bundle' (kind=bundle ⇒ bundle_id NOT NULL).
-- ٤) credit_low_balance_alerts — منع سبام تنبيه قلة الرصيد (إشعار كل ٧ أيام).
-- ٥) find_low_balance_users() — service-only: أصحاب الرصيد تحت العتبة اللي
--    عدّى عليهم فترة التنبيه (يستخدمها cron daily-maintenance للـ Push).
-- ============================================================================

-- ── ١) الكوبونات ────────────────────────────────────────────────────────────
create table if not exists public.coupons (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null unique,
  -- على أي حاجة الكوبون يشتغل — all يعني كل أنواع الشراء
  kind                text not null default 'all' check (kind in ('all', 'plan', 'credits', 'coins')),
  -- لو kind='plan': مقصور على باقة بعينها (null = كل الباقات)
  plan_key            text,
  discount_percentage numeric(5,2) not null check (discount_percentage > 0 and discount_percentage <= 95),
  max_redemptions     int check (max_redemptions is null or max_redemptions > 0),
  times_used          int not null default 0,
  expires_at          timestamptz,
  is_active           boolean not null default true,
  created_by          uuid,
  created_at          timestamptz not null default now()
);

alter table public.coupons enable row level security;
-- لا سياسات = المقفول للكل عدا service_role (يتجاوز RLS). التحقق في الـ API.
revoke all on public.coupons from anon, authenticated;

-- ── ٢) الحزم المجمعة ────────────────────────────────────────────────────────
create table if not exists public.bundles (
  id                  uuid primary key default gen_random_uuid(),
  title_ar            text not null,
  plan_key            text not null check (plan_key in ('basic', 'pro', 'ultra')),
  period              text not null default 'weekly' check (period in ('weekly', 'monthly')),
  bonus_credits       int not null default 0 check (bonus_credits >= 0),
  price               numeric(10,2) not null check (price >= 0),
  original_price      numeric(10,2),
  discount_percentage numeric(5,2),
  badge_ar            text,
  is_active           boolean not null default true,
  sort_order          int not null default 0,
  created_at          timestamptz not null default now()
);

alter table public.bundles enable row level security;

drop policy if exists "bundles: public read active" on public.bundles;
create policy "bundles: public read active"
  on public.bundles for select
  using (is_active = true);

revoke insert, update, delete on public.bundles from anon, authenticated;
grant insert, update, delete on public.bundles to service_role;
grant select on public.bundles to anon, authenticated;

-- ── ٣) أعمدة طلبات الشراء ───────────────────────────────────────────────────
alter table public.purchase_requests
  add column if not exists coupon_code text,
  add column if not exists discount_amount numeric(12,2) not null default 0,
  add column if not exists bundle_id uuid references public.bundles(id) on delete set null;

-- توسيع القيود لتشمل bundle (أسماء القيود كما هي على Production)
alter table public.purchase_requests drop constraint if exists purchase_requests_kind_check;
alter table public.purchase_requests add constraint purchase_requests_kind_check
  check (kind in ('credits', 'plan', 'coins', 'bundle'));

alter table public.purchase_requests drop constraint if exists purchase_requests_check;
alter table public.purchase_requests add constraint purchase_requests_check
  check (
    (kind = 'credits' and pack_id is not null and credits is not null)
    or (kind = 'plan' and plan_key is not null)
    or (kind = 'coins' and coin_pack_id is not null and coins is not null)
    or (kind = 'bundle' and bundle_id is not null)
  );

-- ── ٤) سجل تنبيهات قلة الرصيد ───────────────────────────────────────────────
create table if not exists public.credit_low_balance_alerts (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  last_notified_at timestamptz not null default now()
);

alter table public.credit_low_balance_alerts enable row level security;
revoke all on public.credit_low_balance_alerts from anon, authenticated;

-- ── ٥) دالة أصحاب الرصيد المنخفض (service فقط) ─────────────────────────────
--    الرصيد = sum(delta) في ai_credit_ledger (نفس مصدر ai_credit_balance).
--    يرجّع من عدّى عليه فترة التنبيه فقط — بمنع سبام الإشعارات.
create or replace function public.find_low_balance_users(
  p_threshold int default 10,
  p_interval_days int default 7,
  p_limit int default 200
)
returns table (user_id uuid, balance int)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'find_low_balance_users: forbidden (service_role only)';
  end if;

  return query
  select b.user_id, b.balance
  from (
    select l.user_id, sum(l.delta)::int as balance
    from public.ai_credit_ledger l
    group by l.user_id
    having sum(l.delta) < p_threshold
  ) b
  left join public.credit_low_balance_alerts a on a.user_id = b.user_id
  where a.user_id is null
     or a.last_notified_at < now() - make_interval(days => greatest(p_interval_days, 1))
  order by b.balance asc
  limit greatest(p_limit, 1);
end;
$$;

revoke all on function public.find_low_balance_users(int, int, int) from public, anon, authenticated;
grant execute on function public.find_low_balance_users(int, int, int) to service_role;
