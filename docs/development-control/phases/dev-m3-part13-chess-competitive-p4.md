# DEV-M3 — جزء ١٣: Magic Chess Competitive — Phase 4

**الفرع:** `feat/community-c1-discovery` · **المواصفة:** `magic-chess-master-spec.md` · **db:** `127-chess-competitive.sql` (مطبق على الإنتاج)

## إيه اللي اتنفذ

### 🎖️ الألقاب — Bronze → Magic Legend (`lib/games/chess/online.ts`)
- **٨ ألقاب** بعتبات Rating: برونز 🥉 (<1150) · فضي 🥈 (1150) · ذهبي 🥇 (1350) · بلاتيني 💠 (1550) · ماسي 💎 (1750) · ماستر 🎖️ (1950) · جراندماستر ♟️ (2200) · **ماجيك ليجند 👑** (2400+).
- `rankFor(rating)` — الـ 1200 المبدئي = فضي.
- شارة اللقب ظاهرة: في صفحة الأونلاين (جنب الـ Rating) وفي قايمة المتصدرين (بلون اللقب).

### ⚔️ بطولات Arena (`/games/chess/tournaments` — db/127)
- **نمط Arena**: أي مباراة مرتبة في فئة البطولة أثناء مديتها بتحسب نقاط تلقائيًا — **فوز 3 · تعادل 1 · خسارة 0** — من البحث السريع أو الغرف الخاصة.
- `chess_tournament_create` — اسم + فئة + مدة (٣ ساعات / يوم / ٣ أيام) — بتبدأ فورًا والمنشئ مشترك تلقائيًا.
- `chess_tournament_join` — انضمام للبطولات الشغالة بس.
- `chess_tournament_standings` — ترتيب حي (Top 50) بالأسماء والنقاط.
- **قفل lazy**: أول قراءة بعد انتهاء المدة بتقفل البطولة — من غير أي cron.
- النقاط بتتمنح جوه `chess_finish_game` (أعيد تعريفها في db/127) — للاعبين المشتركين في بطولة نشطة بنفس الفئة.

### 🔥 متصدرون أسبوعي
- `chess_top_weekly(p_category)` — نقاط آخر **٧ أيام** من المباريات المرتبة لكل فئة (نفس نظام 3/1/0) — قسم جديد في صفحة المتصدرين.
- فهرس `chess_games_weekly_idx` للاستعلام.

## الحماية
- `chess_tournaments` / `chess_tournament_players`: قراءة عامة (للترتيب) — **الكتابة من RPCs فقط** (security definer، ولا policy كتابة).
- كل الدوال التقييمية revoked من anon + grant لـ authenticated، و`chess_finish_game` لـ service_role بس.
- تحقق: الفئة والمدة والاسم قبل الإنشاء، والانضمام للشغالة بس.

## الاختبارات
- `tests/magic-chess-competitive.test.ts` — جديد (11): الجداول والسياسات · نقاط Arena · القفل lazy · الأسبوعي · الألقاب (عتبات متصاعدة + `rankFor`) · الواجهات.
- المجموع: **2781 ناجح** — `tsc` نظيف — الفشل الوحيد الـ 5 المعروفة (WIP الجلسة التانية).

## الجاي (Phase 5 — Intelligence)
- Game Review: تحليل النقلات (Best/Blunder...) + AI Coach «اشرح غلطتي».
- ألغاز يومية (Puzzles) + Puzzle Rating + Weakness tracking.
- متجر الشطرنج: رقع وقطع مميزة بالـ Coins (مع طقم فرعوني أصلي).
