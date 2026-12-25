-- ============================================================================
-- 128 — CHESS UNIVERSE ♟️ (DEV-M3 جزء ١٥ · Magic Chess Master Spec — Phase 6)
-- التاريخ: ٢٨ نوفمبر ٢٠٢٦
--
-- متجر الشطرنج: عناصر تجميلية premium بتتشترى بالـ Magic Coins عبر
-- purchase_item (نفس اقتصاد المتجر الموحد — لا جداول ولا عملات جديدة).
--
--  ١) ٣ عناصر شطرنج premium (رقعتين + طقم فرعوني):
--     entitlement kind='feature' value='chess-board:<id>' / 'chess-set:<id>'
--     — شرا واحد = ملكية دائمة (idempotent: لو معاه لا خصم).
--  ٢) ٤ ألقاب شطرنج (بتتباع في المتجر العادي وتظهر جنب اسم اللاعب).
--  ٣) collection 'chess-shop' — كلها metadata.custom=true قابلة للتعديل
--     من /admin/store-items.
--
-- ⚠️ الأسعار تجريبية — معايرتها من Economy Balancing بعدين.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- ١) عناصر الشطرنج premium — الرقع والأطقم
--    slot 'theme' للرقع و'effect' للأطقم (قيود shop_catalog الموجودة)
-- ----------------------------------------------------------------------------
insert into public.shop_catalog (id, slot, price, credits_price, unlock, rarity, metadata) values
  ('chess.board.golden', 'theme',  1500, null, null, 'epic',
   jsonb_build_object('custom', true, 'chess', true, 'kind', 'board', 'target', 'golden',
     'name', 'الرقعة الذهبية 👑', 'desc', 'رقعة ذهبية ملكية — هيبة على الرقعة', 'collection', 'chess-shop')),
  ('chess.board.space',  'theme',  2000, null, null, 'epic',
   jsonb_build_object('custom', true, 'chess', true, 'kind', 'board', 'target', 'space',
     'name', 'رقعة الفضاء 🌌', 'desc', 'إلعب وسط المجرّة — ألوان ليلية عميقة', 'collection', 'chess-shop')),
  ('chess.set.pharaoh',  'effect', 2500, null, null, 'legendary',
   jsonb_build_object('custom', true, 'chess', true, 'kind', 'set', 'target', 'pharaoh',
     'name', 'طقم الفرعون 🏺', 'desc', 'ذهب × لازورد — Pharaoh Collection الأصلية بتاعة Magicly', 'collection', 'chess-shop'))
on conflict (id) do update set
  price = excluded.price,
  credits_price = excluded.credits_price,
  unlock = excluded.unlock,
  rarity = excluded.rarity,
  metadata = excluded.metadata,
  slot = excluded.slot;

-- ----------------------------------------------------------------------------
-- ٢) ألقاب الشطرنج — بتتباع في المتجر وتظهر على البروفايل والمجتمع
-- ----------------------------------------------------------------------------
insert into public.shop_catalog (id, slot, price, credits_price, unlock, rarity, metadata) values
  ('title.chess-squares',    'title', 1200, null, null, 'rare',
   jsonb_build_object('custom', true, 'name', 'ساحر الـ ٦٤ مربع 🔮', 'desc', 'بتعرف سر كل مربع', 'value', 'ساحر الـ ٦٤ مربع 🔮', 'collection', 'chess-shop')),
  ('title.chess-mate-machine', 'title', 2000, null, null, 'epic',
   jsonb_build_object('custom', true, 'name', 'آلة مات ♟️🔥', 'desc', 'بتقفل المباريات بسرعة', 'value', 'آلة مات ♟️🔥', 'collection', 'chess-shop')),
  ('title.chess-blunder-king', 'title', 800, null, null, 'common',
   jsonb_build_object('custom', true, 'name', 'ملك البلندر 😅', 'desc', 'بتلعب جميل… بس ملكك بيعلق', 'value', 'ملك البلندر 😅', 'collection', 'chess-shop')),
  ('title.chess-grandmaster', 'title', 3500, null, null, 'legendary',
   jsonb_build_object('custom', true, 'name', 'الجراندماستر 👑♟️', 'desc', 'أغلى لقب في متجر الشطرنج', 'value', 'الجراندماستر 👑♟️', 'collection', 'chess-shop'))
on conflict (id) do update set
  price = excluded.price,
  credits_price = excluded.credits_price,
  unlock = excluded.unlock,
  rarity = excluded.rarity,
  metadata = excluded.metadata,
  slot = excluded.slot;

COMMIT;
