-- ============================================================================
-- db/133 — فيكس: public_profiles مش موجود في الإنتاج (404 على xp=gt.0)
--
-- app/community/competitions و app/dashboard (المتصدرون) و /api/users/search
-- بيقراو من view آمن اسمه public_profiles (بدون email) — التعريف الأصلي في
-- db/2026-11-security-rls-hardening.sql وده مكانش اتحط على الإنتاج.
-- الملف ده بيضيف الـ view فقط (بدون أي تغيير في سياسات RLS).
-- ============================================================================

create or replace view public.public_profiles as
select
  id,
  display_name,
  xp,
  streak,
  public_user_code,
  persona,
  role,
  created_at
from public.profiles;

revoke all on public.public_profiles from public;
grant select on public.public_profiles to anon, authenticated;

notify pgrst, 'reload schema';
