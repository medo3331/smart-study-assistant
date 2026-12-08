-- ===========================================================================
-- MAGICLY — C31 — الرسائل الترحيبية والتشجيعية
-- ---------------------------------------------------------------------------
-- 1) الترحيب: trigger التسجيل الموجود (handle_signup_bonus) بيبعت كمان
--    إشعار ترحيب داخلي — مرة واحدة عند إنشاء الملف.
-- 2) التشجيع بالمحطات: touch_streak بعد ما يطبّق السلسلة بيحتفل بالأرقام
--    القياسية (3/7/30 يوم) بإشعار داخلي — بمناسبة حقيقية مش رسالة عشوائية.
-- الاثنين wrapped في begin/exception: فشل الإشعار عمره ما يكسر التسجيل
-- أو تسجيل يوم المذاكرة.
-- ===========================================================================

-- ── 1) الترحيب عند التسجيل ─────────────────────────────────────────────────
create or replace function public.handle_signup_bonus()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_amount int;
begin
  -- استثناء الزائر المجهول — لا نمنح ولا نرحّب
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    return new;
  end if;

  select amount into v_amount from public.coin_source_rules
   where id = 'signup_bonus' and is_live = true;
  if found then
    -- المسار المركزي: تحقق amount مقابل القاعدة + السقف + الفهرس الفريد
    -- (user, 'signup_bonus', ref = profile id) يمنع التكرار حتى لو الـ
    -- trigger اتنادى أكتر من مرة لنفس الملف.
    begin
      perform public._award_coins_core(
        new.id, 'signup_bonus', new.id::text, v_amount,
        jsonb_build_object('trigger', 'profile_insert')
      );
    exception when others then
      null;
    end;
  end if;

  -- C31 — الإشعار الترحيبي (داخلي — التطبيق مفتوح أصلاً وقت التسجيل)
  begin
    insert into public.notifications (recipient_id, type, title, body, link_url)
    values (
      new.id, 'social',
      'أهلاً بيك في Magicly 👋',
      'أنا Magic، مساعدك في المذاكرة. ابدأ بحل تحدي النهاردة 🧠 وخد أول +30 XP — ولو محتاج أي حاجة أنا موجود.',
      '/dashboard'
    );
  exception when others then
    null;
  end;

  return new;
end;
$function$;

-- ── 2) الاحتفال بمحطات السلسلة ─────────────────────────────────────────────
create or replace function public.touch_streak()
returns table(streak integer, grew boolean, last_study_day date)
language plpgsql
security definer
set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_uid   uuid := auth.uid();
  v_proof boolean;
  v_res   record;
begin
  if v_uid is null then
    raise exception 'touch_streak: لازم تكون داخل بحسابك';
  end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'touch_streak: سجّل حساب دائم الأول';
  end if;

  /* الدليل: صف day_done في السجل النهارده (بتوقيت القاهرة). الصف ده
     الداتابيز هي اللي كتبته بعد ما complete_study_day تحققت من ملكية
     اليوم وإنه اتعلّم مكتمل — يعني مفيش طريقة الكلاينت يزوّره. */
  select exists (
    select 1
      from public.coin_ledger l
     where l.user_id = v_uid
       and l.source = 'day_done'
       and l.source_type = 'earn'
       and l.created_at >= (public.cairo_day()::timestamp at time zone 'Africa/Cairo')
  ) into v_proof;

  if not v_proof then
    raise exception 'touch_streak: مفيش مرحلة مذاكرة مكتملة النهارده';
  end if;

  select * into v_res from public._streak_apply(v_uid);

  /* C31 — الاحتفال بمحطات السلسلة: 3/7/30 يوم (إشعار داخلي، بمناسبة حقيقية).
     ملفوف في begin/exception — فشل الإشعار مايكسرش تسجيل اليوم. */
  if v_res.grew and v_res.streak in (3, 7, 30) then
    begin
      insert into public.notifications (recipient_id, type, title, body, link_url)
      values (
        v_uid, 'social',
        case v_res.streak
          when 3 then '🔥 3 أيام بلا انقطاع!'
          when 7 then '🏆 أسبوع كامل بلا انقطاع!'
          else '🌋 30 يوم بلا انقطاع — أسطورة!'
        end,
        case v_res.streak
          when 3 then 'البداية النار اتحققت — كمّل بُكرة تحافظ عليها!'
          when 7 then 'سبعة أيام متتالية من المذاكرة — انت بتتحمل عليك فعلاً 💪'
          else 'شهر كامل من الالتزام — السلسلة دي تتعلق على الحيطة!'
        end,
        '/dashboard'
      );
    exception when others then
      null;
    end;
  end if;

  return query select v_res.streak, v_res.grew, v_res.last_study_day;
end;
$function$;
