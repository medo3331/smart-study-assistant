# DEV-M3 جزء ١٩ — فيكسات إنتاج: تسجيل نتايج الألعاب + المتصدرون 🎮

التاريخ: 2026-11-28
الملفات: `db/132-arcade-ambiguity-fix.sql` + `db/133-public-profiles-view.sql`
الدليل: `tests/magic-arcade-prod-fix.test.ts` (٥ اختبارات) + smoke حي على الإنتاج

## الأعراض (من console الإنتاج)

- `arcade_submit_score` → **400** (٣ مرات) — نتايج الألعاب مش بتتسجل.
- `xp=gt.0` (Supabase REST) → **404** — المتصدرون والمسابقات فاضية.
- `ss.set.pharaoh` → **404** — استعلام المتجر.
- `chess_room_poll` → **400**.
- `/api/chess/move` → **404** (المباراة غير موجودة).

## الجذر — نفس عيلة أخطاء الغموض (المرة التالتة)

**db/132**: `arcade_submit_score` بتاع db/124 كان بيفشل دايمًا على الإنتاج:
`returns table (xp integer, ...)` بيعمل متغير plpgsql اسمه `xp`، وسطر
`returning xp, best_score into ...` بقى غامض بين عمود `game_profiles.xp`
والمتغير → `column reference "xp" is ambiguous`. يعني **كل** تسجيل نتيجة
(Run/Memory/Quiz...) كان بيفشل من يوم إضافة db/124 — والعقد في
`tests/magic-run.test.ts` فحص static strings فما لقطهوش.

**الفيكس**: تأهيل الـ RETURNING باسم الجدول —
`returning game_profiles.xp, game_profiles.best_score into ...` (نفس نمط db/130).

**db/133**: view `public_profiles` (تعريف من db/2026-11-security-rls-hardening)
كان مش متطبق على الإنتاج خالص → نداء `xp=gt.0` في
`app/community/competitions/page.tsx:148` و `app/dashboard/page.tsx:727` بيرجع 404.
الفيكس: إضافة الـ view (بدون email) بصلاحيات anon/authenticated قراءة فقط.

## الدليل الحي (smoke على الإنتاج بمحاكاة مستخدم profiles)

- ✅ `arcade_submit_score('run', 42, false)` → `{"xp":5,"level":1,...}` (كان 400)
- ✅ `arcade_submit_score('memory', 120, true)` → xp 60 + إنجاز `arcade_first_win`
- ✅ `chess_room_create → by_code → poll` (كود غرفة `3712E6` متلقي بالكود)
- ✅ `chess_join_queue → leave_queue`
- ✅ `purchase_item` بيرفض الرصيد غير الكافي صح (معاك 0 ومحتاج 2500)
- ✅ `chess_season_current/top_players/top_weekly/live_games/tournament_list`
- ✅ `claim_break_game` + `coin_balance` + `arcade_leaderboard`
- و NOTIFY pgrst 'reload schema' اتنفذ — يصلح أي 404 قديم في schema cache

## ملاحظات محتاجة Vercel logs (مفيش عندي وصول)

- `/api/magic/greeting` 500 — كل قراءاته best-effort، الاحتمال transient/جلسة بايظة
  (قبلها 401s في نفس الـ console). لو استمرت: Vercel logs سطر `magic-greeting:`.
- `/api/generate-game-questions` 500 — موديل Groq `qwen/qwen3.8-27b` متجرب محليًا
  وشغال؛ الاحتمال فشل Groq مؤقت أو JSON parse. لو استمر: سطر
  `Error generating game questions with Groq:` في الـ logs.
- `/api/chess/move` 404 = «المباراة غير موجودة» — العميل كان عالق في مباريات
  قديمة بايظة من قبل فيكس db/130. جولة أونلاين جديدة تتسمى سليمة.

## الدرس المسجل

نفس الباج اتكرر ٣ مرات (db/119، db/130، db/132): **أي `returns table (...)`
في plpgsql بيحول أسماء أعمدته لمتغيرات — أي مرجع مجرد لنفس الاسم في الجسم
بيبقى غامض**. العقد static مش بيكتشفه؛ الفحص لازم يكون تنفيذ فعلي (smoke).
