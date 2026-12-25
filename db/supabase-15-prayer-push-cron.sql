-- ===========================================================================
-- db/15 — جدولة Web Push لتذكير الصلاة كل دقيقة (pg_cron + pg_net)
-- ---------------------------------------------------------------------------
-- الحساب على Vercel Hobby: cron jobs مسموح يومي بس. عشان الأذان يتلم في
-- دقته بنشغّل pg_cron جوه Supabase نفسه كل دقيقة، وبيستدعي عبر pg_net
-- الـ endpoint بتاعنا على الإنتاج بنفس ترويسة الـ cron السرية.
-- السر مخزّن في Supabase Vault مش نص صريح في الجدولة.
-- ===========================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- السر: ضيفه مرة واحدة — لو عدلته بعدين حدّث القيمة يدويًا:
--   select vault.update_secret((select id from vault.secret where name = 'prayer_push_cron_secret'), 'القيمة الجديدة');
-- select vault.create_secret('ضع-قيمة-CRON_SECRET-هنا', 'prayer_push_cron_secret');

-- الجدولة كل دقيقة
select cron.unschedule('prayer-push') where exists (
  select 1 from cron.job where jobname = 'prayer-push'
);

select cron.schedule(
  'prayer-push',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://www.magiclly.com/api/cron/prayer-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'prayer_push_cron_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $$
);
