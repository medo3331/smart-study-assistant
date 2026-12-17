-- =============================================================================
-- 182 — reserve_ai_credit: دالة واحدة بس (إزالة تعارض الـ overload)
-- =============================================================================
-- العَرَض (Dec 15):
--   Postgres: 'Could not choose the best candidate function between:
--              reserve_ai_credit(6 args) و reserve_ai_credit(7 args + p_source)'
--   ⇒ كل نداء rpc('reserve_ai_credit') بيفشل ⇒
--      /api/lesson/whiteboard/audio = 500
--      /api/unified-ai [PhaseF] reserve failed
--      أي ميزة بتحجز كريدت (سبورة، صوت، شات) بتقف.
--
-- السبب: النسخة الأحدث (7 باراميترات، بترجع success/already_existed/balance —
-- العقد اللي lib/ai/ai-credit-guard.ts بيستناه) اتعملت جنب القديمة
-- (6 باراميترات، بترجع reserved/new_balance) والاتنين فيها DEFAULTs
-- ⇒ أي نداء بيطابق الاتنين ⇒ غموض ⇒ exception قبل التنفيذ.
--
-- القرار: نحتفظ بالنسخة الأحدث (7 باراميترات) لأنها:
--   1) بترجع نفس شكل الاستجابة اللي الكود متعاقد عليه (success/balance)
--   2) فيها استهلاك منح FEFO (credit_grants بالأقرب انتهاءً الأول)
--   3) فيها فحص ملكية (auth.uid / service_role) أشد أمانًا
-- ونشيل القديمة نهائيًا.
--
-- ⚠️ ملاحظة للمراجعة القادمة: db/180-reserve-window-paid-tiers.sql لسه
-- بيعرّف النسخة القديمة (6 باراميترات) — لو اتطبق تاني هيرجّع التعارض.
-- الملف ده لازم يتطبق بعده. (تحديث db/180 نفسه مقصود يتجنب لتوثيق التاريخ.)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.reserve_ai_credit(p_user_id uuid, p_ref_id text, p_amount integer DEFAULT 1, p_kind text DEFAULT 'text'::text, p_model text DEFAULT NULL::text, p_agent text DEFAULT NULL::text, p_source text DEFAULT 'auto'::text)
 RETURNS TABLE(success boolean, already_existed boolean, balance integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $res7$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := coalesce(auth.jwt() ->> 'role', '');
  v_is_owner boolean := false;
  v_existing_id uuid;
  v_ledger_total int := 0;
  v_remaining_needed int;
  v_grant RECORD;
  v_grant_consumptions jsonb := '[]'::jsonb;
  v_fefo_amount int := 0;
BEGIN
  IF p_user_id IS NULL OR p_ref_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id and p_ref_id required';
  END IF;
  IF v_uid IS NOT NULL AND v_uid <> p_user_id AND v_role <> 'service_role' THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'p_amount must be > 0';
  END IF;
  IF p_source NOT IN ('auto', 'ledger_only') THEN
    RAISE EXCEPTION 'invalid p_source: % (allowed: auto, ledger_only)', p_source;
  END IF;

  SELECT coalesce(is_owner, false) INTO v_is_owner
  FROM public.profiles WHERE id = p_user_id;

  IF v_is_owner THEN
    INSERT INTO public.ai_credit_ledger
      (user_id, reason, delta, ref_id, metadata)
    VALUES
      (p_user_id, 'owner_usage', -p_amount, p_ref_id,
       jsonb_build_object('kind', p_kind, 'model', p_model, 'agent', p_agent, 'owner', true));
    RETURN QUERY SELECT true, false, 0;
    RETURN;
  END IF;

  SELECT id INTO v_existing_id
  FROM public.ai_credit_ledger
  WHERE user_id = p_user_id AND ref_id = p_ref_id AND reason = 'ai_reserve'
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    SELECT coalesce(sum(delta), 0)::int INTO v_ledger_total
    FROM public.ai_credit_ledger WHERE user_id = p_user_id;
    RETURN QUERY SELECT true, true, v_ledger_total;
    RETURN;
  END IF;

  INSERT INTO public.coin_wallets (user_id) VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;
  PERFORM 1 FROM public.coin_wallets WHERE user_id = p_user_id FOR UPDATE;

  SELECT coalesce(sum(delta), 0)::int INTO v_ledger_total
  FROM public.ai_credit_ledger WHERE user_id = p_user_id;

  IF v_ledger_total < p_amount THEN
    RETURN QUERY SELECT false, false, v_ledger_total;
    RETURN;
  END IF;

  IF (SELECT count(*) FROM public.ai_credit_ledger
      WHERE user_id = p_user_id AND reason = 'ai_reserve'
        AND created_at > now() - interval '3 hours') >= 10 THEN
    RETURN QUERY SELECT false, false, v_ledger_total;
    RETURN;
  END IF;

  IF p_source = 'auto' THEN
    PERFORM 1 FROM public.credit_grants
    WHERE user_id = p_user_id AND remaining > 0 AND expires_at > now()
    FOR UPDATE;

    v_remaining_needed := p_amount;
    FOR v_grant IN
      SELECT id, remaining, expires_at
      FROM public.credit_grants
      WHERE user_id = p_user_id AND remaining > 0 AND expires_at > now()
      ORDER BY expires_at ASC, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining_needed <= 0;
      DECLARE
        v_take int := LEAST(v_grant.remaining, v_remaining_needed);
      BEGIN
        UPDATE public.credit_grants
        SET consumed = consumed + v_take
        WHERE id = v_grant.id;
        
        -- ✅ تخزين per-grant amount
        v_grant_consumptions := v_grant_consumptions || jsonb_build_array(
          jsonb_build_object('grant_id', v_grant.id, 'amount', v_take)
        );
        
        v_remaining_needed := v_remaining_needed - v_take;
        v_fefo_amount := v_fefo_amount + v_take;
      END;
    END LOOP;
  END IF;

  INSERT INTO public.ai_credit_ledger
    (user_id, reason, delta, ref_id, metadata)
  VALUES
    (p_user_id, 'ai_reserve', -p_amount, p_ref_id,
     jsonb_build_object(
       'kind', p_kind,
       'model', p_model,
       'agent', p_agent,
       'reserved_at', now(),
       'amount', p_amount,
       'fefo_consumed', v_fefo_amount,
       'grant_consumptions', v_grant_consumptions,
       'deducted_from_grants', v_fefo_amount > 0
     ));

  RETURN QUERY SELECT true, false, (v_ledger_total - p_amount);
END;
$res7$;


-- -----------------------------------------------------------------------------
-- 2) إزالة النسخة القديمة (6 باراميترات) — مصدر الغموض
-- -----------------------------------------------------------------------------
drop function if exists public.reserve_ai_credit(uuid, text, integer, text, text, text);

-- -----------------------------------------------------------------------------
-- 3) الصلاحيات على النسخة النهائية
-- -----------------------------------------------------------------------------
revoke all on function public.reserve_ai_credit(uuid, text, integer, text, text, text, text) from public;
grant execute on function public.reserve_ai_credit(uuid, text, integer, text, text, text, text) to authenticated, service_role;
