-- ============================================================================
-- 185 — AI Credit Settlement (تسوية الاستخدام الفعلي)
-- ============================================================================
-- المرحلة 4 من خطة التسوية (Phase 3.2 unified-ai-billing):
--   الحجز (reserve_ai_credit) بياخصم مقدمًا مبلغًا صحيحًا من الليدجر.
--   بعد نجاح النداء، التسوية بتطابق المخصوم مع الاستخدام الفعلي:
--     - final < reserved ⇒ استرداد الفرق (إدخال ai_settle_refund موجب)
--     - final >= reserved ⇒ الحجز يفضل زي ما هو
--   - ممنوع نهائيًا زيادة الخصم فوق المحجوز (clamp 0..reserved).
--   - idempotent: علم settled في ميتاداتا قيد الحجز — نداء تاني بيرجع
--     already_settled من غير أي كتابة.
--   - تُحدَّث ميتاداتا قيد الحجز بـ final_amount + settled_at للتدقيق.
--
-- ملاحظة: الفرق عن refund_ai_credit:
--   refund بيرجّع +1 ثابت وبيلغي العملية كلها (فشل) — settlement بتضبط
--   المبلغ النهائي لعملية نجحت فعلًا واستهلكت توكنز.
-- ============================================================================

create or replace function public.settle_ai_credit(
  p_user_id uuid,
  p_ref_id text,
  p_final_amount int
)
returns table (settled boolean, already_settled boolean, refunded_amount int, new_balance int)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_reserved int;
  v_already boolean;
  v_final int;
  v_delta int;
  v_new_balance int;
begin
  if p_user_id is null then
    raise exception 'settle_ai_credit: p_user_id required';
  end if;
  if p_ref_id is null or btrim(p_ref_id) = '' then
    raise exception 'settle_ai_credit: p_ref_id required';
  end if;

  if auth.uid() is not null and auth.uid() != p_user_id and coalesce((auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'settle_ai_credit: forbidden';
  end if;

  insert into public.coin_wallets (user_id) values (p_user_id) on conflict (user_id) do nothing;
  perform 1 from public.coin_wallets where user_id = p_user_id for update;

  -- قيد الحجز الأصلي (مبلغه محفوظ في metadata.amount من credit-pricing-reserve)
  select coalesce(nullif(metadata->>'amount','')::int, 1),
         coalesce(metadata->>'settled','') = 'true'
    into v_reserved, v_already
  from public.ai_credit_ledger
  where user_id = p_user_id
    and reason = 'ai_reserve'
    and ref_id = p_ref_id
  limit 1;

  if v_reserved is null then
    -- لا يوجد حجز بهذا المرجع (زائر/مسار قديم) — لا تسوية
    select coalesce(sum(delta),0)::int into v_new_balance from public.ai_credit_ledger where user_id = p_user_id;
    return query select false::boolean, false::boolean, 0::int, v_new_balance;
    return;
  end if;

  if v_already then
    select coalesce(sum(delta),0)::int into v_new_balance from public.ai_credit_ledger where user_id = p_user_id;
    return query select true::boolean, true::boolean, 0::int, v_new_balance;
    return;
  end if;

  -- clamp: 0..reserved — التسوية تقلّل فقط، لا تُزيد الخصم أبدًا
  v_final := greatest(0, least(v_reserved, coalesce(p_final_amount, v_reserved)));
  v_delta := v_reserved - v_final;

  if v_delta > 0 then
    insert into public.ai_credit_ledger (user_id, delta, reason, ref_id, metadata)
    values (
      p_user_id,
      v_delta,
      'ai_settle_refund',
      p_ref_id || ':settle',
      jsonb_build_object(
        'phase', 'ai-settlement',
        'reserved', v_reserved,
        'final_amount', v_final,
        'settled_at', now()
      )
    );
  end if;

  update public.ai_credit_ledger
    set metadata = coalesce(metadata, '{}'::jsonb)
      || jsonb_build_object('settled', true, 'final_amount', v_final, 'settled_at', now())
  where user_id = p_user_id
    and reason = 'ai_reserve'
    and ref_id = p_ref_id;

  select coalesce(sum(delta),0)::int into v_new_balance from public.ai_credit_ledger where user_id = p_user_id;
  return query select true::boolean, false::boolean, v_delta, v_new_balance;
end;
$$;

revoke all on function public.settle_ai_credit(uuid, text, int) from public;
revoke all on function public.settle_ai_credit(uuid, text, int) from anon;
grant execute on function public.settle_ai_credit(uuid, text, int) to authenticated, service_role;

comment on function public.settle_ai_credit(uuid, text, int) is
  'تسوية الاستخدام الفعلي: تطابق حجز الكريدت مع الاستهلاك الحقيقي — استرداد الفرق فقط، idempotent، لا تزيد الخصم فوق المحجوز.';
