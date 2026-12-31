-- =====================================================================
-- MAGICLY — Community C44: كافيه المذاكرة — المشروبات
-- =====================================================================

alter table public.workstation_presence add column if not exists drink text not null default 'qahwa'
  check (drink in ('qahwa','shay','nescafe','orange','water'));
