-- =============================================================================
-- Migration: Fix reserve_ai_credit owner_usage delta (live DB repair)
-- =============================================================================
-- The previously applied version of 20261229010000_unified_credit_reserve_and_signup_grant.sql
-- inserted the owner_usage ledger row with delta = 0, which violates the
-- table constraint ai_credit_ledger_delta_check (delta <> 0) created in
-- db/economy-phase-d.sql. Every reserve for an owner then threw
-- "new row for relation ai_credit_ledger violates check constraint
-- ai_credit_ledger_delta_check", which surfaced as
-- "/api/unified-ai [PhaseF] reserve failed" and broke the chat flow for
-- owner users.
--
-- Fixes:
--   1) owner_usage rows now use delta = -p_amount (matches the historical
--      rows and the check constraint delta <> 0).
--   2) The unique index on (user_id, ref_id, reason) still protects against
--      double-charging a repeated ref; the client interprets that duplicate-key
--      error as already_existed (see interpretReserveResult in
--      lib/ai/ai-credit-guard.ts).
--
-- This file is retained for audit/replay; does not run automatically.
-- Apply with the normal Supabase migration process (or run in the SQL
-- Editor with the service role).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) Unified reserve_ai_credit (corrected owner branch)
--    (DROP first: CREATE OR REPLACE keeps the OID, so cached plans from the
--    buggy version can survive and keep the old body.)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.reserve_ai_credit(
  uuid, text, integer, text, text, text, text
);
CREATE OR REPLACE FUNCTION public.reserve_ai_credit(
  p_user_id uuid,
  p_ref_id text,
  p_amount integer DEFAULT 1,
  p_kind text DEFAULT 'text'::text,
  p_model text DEFAULT NULL::text,
  p_agent text DEFAULT NULL::text,
  p_source text DEFAULT 'auto'::text
)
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

  -- Idempotency check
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

  -- FEFO grant consumption (earliest expiring grant first)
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

        v_grant_consumptions := v_grant_consumptions || jsonb_build_object(
          'grant_id', v_grant.id,
          'amount', v_take
        );
        v_fefo_amount := v_fefo_amount + v_take;
        v_remaining_needed := v_remaining_needed - v_take;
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
       'source', p_source,
       'fefo_consumed', v_fefo_amount,
       'grants', v_grant_consumptions
     ));

  RETURN QUERY SELECT true, false, v_ledger_total - p_amount;
END;
$res7$;

-- ---------------------------------------------------------------------------
-- 2) Welcome Bonus: 10 Free Credits on New User Signup (Idempotent)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.grant_signup_welcome_credits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.ai_credit_ledger
    WHERE user_id = NEW.id AND ref_id = 'signup_welcome:' || NEW.id::text
  ) THEN
    INSERT INTO public.ai_credit_ledger (user_id, reason, delta, ref_id, metadata)
    VALUES (
      NEW.id,
      'signup_welcome_bonus',
      10,
      'signup_welcome:' || NEW.id::text,
      jsonb_build_object('source', 'signup_welcome', 'credits', 10)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_grant_signup_welcome_credits ON public.profiles;
CREATE TRIGGER trg_grant_signup_welcome_credits
  AFTER INSERT ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.grant_signup_welcome_credits();
