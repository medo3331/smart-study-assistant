-- ============================================================================
-- 188 — مرجع الطلب البشري على purchase_requests (`MG-7K4P`)
-- ============================================================================
-- الغرض: الدفع يدوي (إنستا باي / فودافون كاش). التحويل بيوصل المحفظة كرقم
-- مجهول، فالمشتري بيكتب المرجع في ملاحظة التحويل والإدارة بتطابقه على الطلب.
-- المرجع **مش دليل دفع** — المطابقة على المحفظة هي الدليل، والصورة تلميح.
--
-- ليه trigger مش كود التطبيق بس: كل مسارات الإنشاء بتمر من
-- app/api/store/purchase-requests (الـ4 أنواع)، لكن العمود ده ضمانة بيانات
-- — أي مسار جديد أو سكربت إداري بينشئ طلب لازم ياخد مرجع من غير ما يفتكر.
-- التطبيق بيولّد المرجع بنفسه (lib/store/order-reference.ts) عشان يقدر
-- يعرضه فورًا في الرد؛ الـtrigger بيملأ الفراغ لو جاي NULL.
--
-- الأبجدية بدون 0 1 I O (بتتقرا غلط في التليفون) — نفس أبجدية الكود.
-- ============================================================================

-- 1) العمود
alter table public.purchase_requests
  add column if not exists order_reference text;

comment on column public.purchase_requests.order_reference is
  'مرجع الطلب البشري (MG-XXXX) — بيتكتب في ملاحظة التحويل ويُطابَق يدويًا عند المراجعة. مش دليل دفع.';

-- 2) فريد (بغض النظر عن حالة الحروف)
create unique index if not exists uq_purchase_requests_order_reference
  on public.purchase_requests (upper(order_reference))
  where order_reference is not null;

-- 3) مولّد المرجع — نفس صيغة وأبجدية lib/store/order-reference.ts
create or replace function public.new_order_reference()
returns text
language plpgsql
volatile
set search_path = public, pg_catalog
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  attempt  int := 0;
  candidate text;
begin
  loop
    attempt := attempt + 1;
    candidate := 'MG-'
      || substr(alphabet, 1 + floor(random() * 28)::int, 1)
      || substr(alphabet, 1 + floor(random() * 28)::int, 1)
      || substr(alphabet, 1 + floor(random() * 28)::int, 1)
      || substr(alphabet, 1 + floor(random() * 28)::int, 1);
    exit when not exists (
      select 1 from public.purchase_requests where upper(order_reference) = candidate
    );
    if attempt >= 20 then
      -- مساحة 28^4 = 614,656 مرجع — 20 محاولة فاشلة معناها ضغط غير طبيعي.
      raise exception 'new_order_reference: could not allocate a unique reference';
    end if;
  end loop;
  return candidate;
end;
$$;

-- 4) ملء تلقائي عند الإدخال لو جاي NULL
create or replace function public.set_purchase_order_reference()
returns trigger
language plpgsql
set search_path = public, pg_catalog
as $$
begin
  if new.order_reference is null or btrim(new.order_reference) = '' then
    new.order_reference := public.new_order_reference();
  else
    new.order_reference := upper(btrim(new.order_reference));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_purchase_requests_order_reference on public.purchase_requests;
create trigger trg_purchase_requests_order_reference
  before insert on public.purchase_requests
  for each row
  execute function public.set_purchase_order_reference();

-- 5) تعبئة الصفوف الموجودة
update public.purchase_requests
   set order_reference = public.new_order_reference()
 where order_reference is null;

-- 6) تحقق بعد التطبيق (تشغيل يدوي):
--   select count(*) filter (where order_reference is null) as بدون_مرجع,
--          count(*) as الإجمالي
--     from public.purchase_requests;
--   select order_reference, status, created_at
--     from public.purchase_requests
--    order by created_at desc
--    limit 10;
-- ============================================================================
