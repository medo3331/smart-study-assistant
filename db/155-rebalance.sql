-- ============================================================================
-- 155 — REBALANCE ⚖️💵 — إعادة توازن أسعار اللاعبين بالجنيه
-- التاريخ: ديسمبر ٢٠٢٦
--
-- ⚠️⚠️ الجنيه المصري هنا **عملة داخل اللعبة (in-game cash) فقط** — مش فلوس
--   حقيقية، مفيش شرا بالفلوس ولا أي مسار دفع (نفس قرار db/151 حرفيًا).
--
-- 🤔 ليه؟ مقياس db/151 كان مبالغ فيه قصاد مكاسب الماتش:
--   legendary كان ١٠٠–٢٥٠م والماتش الواحد بيجيب ≈ ٣٫٥م (تذاكر ١٫٢م +
--   جايزة فوز ٢–٥م) — يعني لاعب legendary بـ١٥٠م = ٤٠+ فوز. رقم ميت.
--
-- ⚖️ المقياس الجديد (مليون جنيه) — نفس interpolation خطي جوه band الندرة
--   (نفس football_rarity_band في db/137):
--     common    (Overall 45–59) → 0.8–2م
--     uncommon  (Overall 60–69) → 2.5–5م
--     rare      (Overall 70–79) → 6–11م
--     epic      (Overall 80–87) → 12–22م
--     legendary (Overall 88–93) → 25–45م
--     mythic    (Overall 94–97) → 60–90م
--   value_egp = (lowM + (overall − lowOvr) / (highOvr − lowOvr)
--                × (highM − lowM)) × 1,000,000  →  football_egp_value()
--   ملاحظة حسابية: الضرب في ١٠٠٠٠٠٠ جوه الـ case قبل الـ ::bigint عشان
--   القيم اللي مش أعداد صحيحة بالمليون (زي 0.8م) تترجّع دقيقة — والمرآة
--   في lib/games/football-cash.ts (egpValue) بتقرب بنفس الطريقة.
--
-- 💰 اثبات الاقتصاد (بالكسب المتوسط ≈ ٣٫٥م لكل ماتش فوز = تذاكر ١٫٢م +
--   جايزة ٢–٥م؛ وستاد مكسّر بيجيب ١٫٢م تذاكر + ٢٫٥م جايزة تقريبًا):
--     common    (وسط ١٫٤م)  → أقل من ماتش    — فئة الحشو، رخيصة عمدًا
--     uncommon  (وسط ٣٫٧٥م) → ~١ ماتش
--     rare      (وسط ٨٫٥م)  → ٢–٣ ماتشات     (المستهدف ٣–٤ ✓)
--     epic      (وسط ١٧م)   → ~٥ ماتشات      (المستهدف ٥–٧ ✓)
--     legendary (وسط ٣٥م)   → ١٠ ماتشات      (المستهدف ١٠–١٥ ✓)
--     mythic    (وسط ٧٥م)   → ~٢١ ماتش       (المستهدف ٢٠–٢٥ ✓)
--   ⚠️ common أرخص من «ماتشين» المستهدفة — ده قرار موثّق: الباند ٠٫٨–٢م
--   هو العقد الصريح للمقياس الجديد، ورفعه لـ ~٧م (ماتشين) هيكسر تدرّج
--   الندرات (common هتقرب من uncommon). اللاعبين الحشو دول بيتباعوا
--   بالجملة (نص القيمة لكل واحد) — مش شرا هدف بحد ذاته.
--   رصيد البداية ٣٠م (db/151) بيفضل زي ما هو — دلوقتي بيشتري ~٣ rare
--   أو legendary واحد تقريبًا، بدل ما كان مايشتريش حاجة.
--
-- 🔁 Backfill واحد (idempotent — re-run بيطبق نفس النتيجة):
--   ١) football_players.value_egp — من المعادلة الجديدة مباشرة.
--   ٢) football_world_players.value_egp — من المعادلة × معاملات العمر
--      والـ Potential (نفس معاملات db/151 حرفيًا).
--   ٣) football_market.price_egp — القيمة الجديدة مقرّبة لـ ١٠٠ألف
--      (القوائم الجديدة من football_market_refresh بيتولدوا بالمعادلة
--      الجديدة تلقائيًا لأنها بتنده football_egp_value).
--   ٤) football_transfer_listings.ask_price_egp — 📌 قرار موثّق:
--      سعر الطلب الموجود (**سعر كتبه المستخدم بإيده**) متتلمش — إعادة
--      تسعيره من غير إذن هتبدّل عقد بيع معلن. الحماية الاقتصادية من
--      الأسعار القديمة المتلزقة بمقياس db/151 جاية من إعادة تعريف
--      football_transfer_tick تحت: عرض الـ AI **مايعديش أبدًا القيمة
--      السوقية الجديدة** — فمفيش بيع بمبلغ متضخم لاعب قيمته اتظبطت.
--      اللي من غير ask_price_egp خالص (صفوف تاريخية نادرة) بياخد
--      افتراضي مقترح = ٠٫٩ × القيمة الجديدة (مقرّب لـ ١٠٠ألف).
--   ٥) football_transfer_tick — نفس النسخة الحية من db/151 حرفيًا
--      (النسخ من pg_get_functiondef) بنقطة تعديل واحدة موثّقة: سقف
--      عرض الـ AI على القيمة الجديدة. احتمالية العرض نفسها (ratio-based)
--      scale-agnostic أصلًا — بس سقف المبلغ كان ممكن يدفع بمقياس قديم
--      على معروض قديم.
--
-- 🚫 ملفات db/137–148 نفسها متلمستش — كل إعادة التعريف هنا create or replace.
--   مرآة المقياس في lib/games/football-cash.ts والعقد في
--   tests/football-rebalance.test.ts (+ tests/football-cash.test.ts).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) معادلة القيمة بالمقياس الجديد — مصدر واحد (الجدول فوق في رأس الملف)
-- ----------------------------------------------------------------------------
create or replace function public.football_egp_value(p_rarity text, p_overall int)
returns bigint
language sql
stable
set search_path = public, pg_catalog
as $$
  select (
    case p_overall is null or p_rarity is null
      when true then 0
      else
        case p_rarity
          when 'common'    then 0.8 + (p_overall - 45)::numeric / 14 * 1.2
          when 'uncommon'  then 2.5 + (p_overall - 60)::numeric / 9  * 2.5
          when 'rare'      then 6   + (p_overall - 70)::numeric / 9  * 5
          when 'epic'      then 12  + (p_overall - 80)::numeric / 7  * 10
          when 'legendary' then 25  + (p_overall - 88)::numeric / 5  * 20
          when 'mythic'    then 60  + (p_overall - 94)::numeric / 3  * 30
          else 0.8
        end * 1000000
    end
  )::bigint;
$$;

-- ----------------------------------------------------------------------------
-- ٢) Backfill — القيم الموجودة من المعادلة الجديدة (idempotent)
-- ----------------------------------------------------------------------------

-- ٢-١) قيمة لاعبي النادي — من المعادلة مباشرة (نفس شكل backfill db/151)
update public.football_players
   set value_egp = public.football_egp_value(rarity, overall);

-- ٢-٢) قيمة لاعبي العالم — بنفس معاملات العمر/الـ Potential بتاعة db/151
update public.football_world_players w
   set value_egp = round(
     public.football_egp_value(w.rarity, w.overall)
     * (case when w.age <= 21 then 1.15 when w.age <= 25 then 1.05
             when w.age <= 29 then 0.95 else 0.80 end)
     * (0.90 + (least(99, w.overall + greatest(0, w.potential - w.overall)) - w.overall) * 0.03)
   / 100000) * 100000;

-- ٢-٣) قوائم السوق السريع — القيمة الجديدة مقرّبة لـ ١٠٠ألف (كل الصفوف،
--   مش null بس — عشان الصفوف المسعّرة بالمقياس القديم تتظبط هي كمان).
--   ملاحظة: السعر هنا بدون ±١٥٪ العشوائية بتاعة refresh — القيمة الوسطية.
update public.football_market
   set price_egp = greatest(1000000, round(public.football_egp_value(rarity, overall) / 100000) * 100000);

-- ٢-٤) معروضات الفاوضات — 📌 القرار الموثّق في رأس الملف:
--   أسعار الطلب الموجودة (قرار المستخدم) متتلمش. الافتراضي المقترح بيتملي
--   الفراغ بس: ٠٫٩ × القيمة الجديدة (سعر عقلاني قريب من السوق).
update public.football_transfer_listings l
   set ask_price_egp = round(p.value_egp * 0.9 / 100000) * 100000
  from public.football_players p
 where p.id = l.player_id
   and l.ask_price_egp is null
   and p.value_egp is not null;

-- ----------------------------------------------------------------------------
-- ٣) football_transfer_tick — النسخة الحية من db/151 + نقطة تعديل واحدة:
--    عرض الـ AI مسقوف على القيمة السوقية الجديدة (مايدفعش بمقياس قديم
--    على معروض قديم من غير إعادة تسعير). الباقي حرفي من db/151.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.football_transfer_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_uid      uuid := auth.uid();
  v_created  int := 0;
  v_rec      record;
  v_ratio    numeric;
  v_chance   numeric;
  v_amount   int;
begin
  if v_uid is null then
    raise exception 'football_transfer_tick: لازم تكون داخل بحسابك';
  end if;

  -- المعروضات المنتهية → cancelled (اللاعب بيفضل احتياطي — رجّعه من صفحة التشكيلة)
  update public.football_transfer_listings
     set status = 'cancelled'
   where user_id = v_uid and status = 'open' and expires_at < now();

  -- عروض AI منتهية من غير رد → مرفوضة
  update public.football_transfer_bids
     set status = 'rejected'
   where user_id = v_uid and bidder = 'ai' and status = 'pending' and expires_at < now();

  -- ٠–٢ عرض AI: احتمال أعلى للسعر العقلاني (قريب من القيمة الحقيقية)
  for v_rec in
    -- 💵 db/151: القيم بالجنيه المصري (مع fallback للمعادلة)
    select l.id as listing_id, l.ask_price_egp,
           coalesce(p.value_egp, public.football_egp_value(p.rarity, p.overall)) as value_egp, p.name
      from public.football_transfer_listings l
      join public.football_players p on p.id = l.player_id
     where l.user_id = v_uid and l.status = 'open' and l.expires_at >= now()
       and not exists (
         select 1 from public.football_transfer_bids b
          where b.listing_id = l.id and b.status = 'pending'
       )
  loop
    exit when v_created >= 2; -- سقف ٢ عرض لكل tick

    v_ratio  := v_rec.ask_price_egp::numeric / greatest(1, v_rec.value_egp);
    -- قريب من القيمة (ratio ≈ ١) → احتمال لحد ٦٥٪؛ بعيد → بيهبط لـ ٥٪
    v_chance := greatest(0.05, least(0.65, 0.65 - abs(1 - v_ratio) * 1.3));

    if random() < v_chance then
      -- ═══ ⚖️ db/155 — نقطة التعديل الوحيدة عن النسخة الحية (db/151) ═══
      -- عرض الـ AI: ٧٢٪–٩٥٪ من السعر المطلوب، **مسقوف على القيمة السوقية
      -- الجديدة** — معروض قديم مسعّر بمقياس db/151 المتضخم مايضمنش بيع
      -- أعلى من القيمة الحقيقية للاعب بعد الـ rebalance.
      v_amount := greatest(100000, least(round(v_rec.value_egp), round(v_rec.ask_price_egp * (0.72 + random() * 0.23))))::int;

      insert into public.football_transfer_bids
        (user_id, listing_id, bidder, amount, status, expires_at)
      values
        (v_uid, v_rec.listing_id, 'ai', v_amount, 'pending', now() + interval '1 hour');

      v_created := v_created + 1;
    end if;
  end loop;

  return v_created;
end;
$function$;

-- ----------------------------------------------------------------------------
-- ٤) الصلاحيات — نفس منح db/151 احتياطًا (create or replace بيحافظ عليها)
-- ----------------------------------------------------------------------------
revoke all on function public.football_egp_value(text, int) from public;
grant execute on function public.football_egp_value(text, int) to authenticated;

revoke all on function public.football_transfer_tick() from public;
grant execute on function public.football_transfer_tick() to authenticated;

COMMIT;
