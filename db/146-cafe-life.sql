-- =====================================================================
-- MAGICLY — Community C47: كافيه المذاكرة — حياة الكافيه
-- مزاج الطالب فوق شخصيته + تحيات وتشجيع بين الطلبة + رؤية طلبات
-- الويتر المعلقة لكل الجالسين (عشان الويتر يروح لصاحب الطلب)
-- =====================================================================

-- ── مزاج الطالب: مبسوط / عابس / متوتر / نعسان / المادة تقيلة / مركز ──
alter table public.workstation_presence
  add column if not exists mood text not null default 'focused'
  check (mood in ('happy','frown','tense','sleepy','stuck','focused'));

-- ── تحيات الكافيه: 👋 تحية / 💪 تشجيع / ☕ عزومة مشروب ──────────────
create table if not exists public.cafe_reactions (
  id         uuid        primary key default gen_random_uuid(),
  from_user  uuid        not null references auth.users(id) on delete cascade,
  to_user    uuid        not null references auth.users(id) on delete cascade,
  kind       text        not null check (kind in ('wave','encourage','coffee')),
  created_at timestamptz not null default now(),
  check (from_user <> to_user)
);

alter table public.cafe_reactions enable row level security;

drop policy if exists "cafe_reactions_select_own" on public.cafe_reactions;
create policy "cafe_reactions_select_own" on public.cafe_reactions
  for select to authenticated using (from_user = auth.uid() or to_user = auth.uid());
drop policy if exists "cafe_reactions_insert_own" on public.cafe_reactions;
create policy "cafe_reactions_insert_own" on public.cafe_reactions
  for insert to authenticated with check (from_user = auth.uid());

create index if not exists cafe_reactions_to_idx on public.cafe_reactions(to_user, created_at desc);
create index if not exists cafe_reactions_from_idx on public.cafe_reactions(from_user, created_at desc);

-- ── الكل يشوف الطلبات المعلقة بس (الويتر بيتحرك لصاحبها قدام الكل) ──
drop policy if exists "cafe_orders_select_pending_authed" on public.cafe_orders;
create policy "cafe_orders_select_pending_authed" on public.cafe_orders
  for select to authenticated using (status = 'pending');

-- ── عزومة مشروب: أي طالب جالس يقدر يطلب مشروب لصاحبه (الويتر يوصّله) ──
drop policy if exists "cafe_orders_insert_authed" on public.cafe_orders;
create policy "cafe_orders_insert_authed" on public.cafe_orders
  for insert to authenticated with check (true);
