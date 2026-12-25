# Audit — منظومة ألعاب Magicly (Gaming Hub Revamp)

التاريخ: 2026-11-28 — قبل تنفيذ المرحلة
النطاق: كل الألعاب ما عدا Football (مستثناة بقرار)

## الواقع الفعلي للألعاب

| اللعبة | المكان | الحالة |
|---|---|---|
| Magicly Chess | app/games/chess/ (٨ صفحات) | ✅ ناضجة — منصة كاملة (Online/Rooms/Rating/Puzzles/Review/Clubs/Seasons/Shop). آخر تطوير: قطع SVG + مؤشرات chess.com |
| Magicly Run | app/games/run/page.tsx | ✅ اتصلحت (fixed-timestep + gestures) — ناقص: Pause/Resume + اهتزاز + Tutorial أول مرة |
| Magic Blocks | ❌ **مش موجودة** | متسجلة في ARCADE_GAMES وفي الـ Hub كـ«قريبًا» — لازم تتبني |
| Magic Pool | ❌ **مش موجودة** | مش متسجلة ولا موجودة — لازم تتبنى + تسجيل في ARCADE_GAMES |
| Memory Match | dashboard/components/games/MemoryGame.tsx | ✅ شغالة (٤ أزواج + مكافأة onWin) |
| Reaction Test | games/components/ReactionTest.tsx | ✅ صغيرة وشغالة (claim_break_game) |
| جول ولا لا؟ | games/components/PenaltyShootout.tsx | ✅ شغالة (سيرفر-أوثوريتيتيف) |
| Quiz Rush | games/components/QuizRush.tsx | ✅ شغالة (fallback بدون مكافأة معلن) |
| Daily Riddle / Escape Room / Break Timer | games/components/ | ✅ صغيرة وبسيطة |
| Football | games/football/ (١١ صفحة) | مستثناة من المرحلة دي |

## الأنظمة المشتركة — سليمة
- `arcade_submit_score` (db/124 + فيكس db/132): XP سيرفري + أول فوز يومي ٥ كوين + إنجازات — smoke حي ✅
- `claim_break_game`: سقف ٢/يوم + شرط مذاكرة — شغالة ✅
- Gaming Profile: game_profiles/game_achievements + arcade_level — متطابقة مع lib/games/arcade.ts ✅

## خطة التنفيذ المرتبة
1. ✅ Audit (الملف ده)
2. **Magic Blocks** — بناء كامل (1010-style): grid 10×10 + drag & drop لمس وسحب + مسح صفوف/أعمدة + combos + game over محسوب + arcade_submit_score('blocks')
3. **Magic Pool** — بناء كامل: فيزياء بلياردو (احتكاك + تصادم مرن + جيوب + Aim Guide + قوة ضربة) + ضد الكمبيوتر + arcade_submit_score('pool') + تسجيلها في ARCADE_GAMES
4. **Magic Run** — Pause/Resume + اهتزاز عند التصادم + tutorial مرة واحدة
5. **Magic Chess** — سحب القطع (drag) بالإضافة للضغط
6. **Gaming Hub** — Recently Played + تصنيفات
7. اختبار شامل + إطلاق
