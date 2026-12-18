-- =====================================================================
-- MAGICLY — C40: مكافأة الإحالات — 25 كريديت للدعوة الواحدة
-- القيمة بتتحكم فيها من لوحة الأدمن: /admin/economy (قواعد coin_source_rules)
-- =====================================================================

insert into public.coin_source_rules (id, amount, daily_cap, is_live, is_variable)
values ('referral_reward', 25, 10, true, false)
on conflict (id) do update set
  amount = 25,
  is_live = true;
