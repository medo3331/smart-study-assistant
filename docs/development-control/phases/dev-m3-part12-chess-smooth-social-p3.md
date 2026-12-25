# DEV-M3 — جزء ١٢: Magic Chess سلاسة + Social — Phase 3

**الفرع:** `feat/community-c1-discovery` · **المواصفة:** `magic-chess-master-spec.md` · **db:** `126-chess-social.sql` (مطبق على الإنتاج)

## إيه اللي اتنفذ

### ✨ BoardView مشترك — سلاسة الحركة (`app/games/chess/BoardView.tsx`)
- **لوحة شطرنج موحدة** بين صفحة اللعب ضد الكمبيوتر والأونلاين والمشاهدة — بدل ٣ نسخ.
- **زحلقة القطعة**: القطعة المتحركة بتزحلق من مربعها لمربعها الجديد (Web Animations API — 170ms ease-out، بدون أي CSS خارجي أو مكتبة).
- **أكل بـ pop**: القطعة الآكلة بتعمل نبضة scale 1.35 → 1.
- **أسهم SVG فوق الرقعة**: سهم أصفر لآخر نقلة + أسهم خضرا من القطعة المختارة لكل مربعاتها القانونية (بنمط chess.com — `viewBox 0 0 8 8` فبتتظبط مع أي مقاس).
- عقد اللوحة الثابتة زي ما هو: 57/64px + ألوان الإبراز الثلاثة.

### 🚪 الغرف الخاصة والتحدي — Phase 3 (db/126 — 26 statement)
- **`chess_rooms`**: غرفة بكود ٦ حروف — RLS قراءة للمضيف/الضيف بس.
- دورة الغرفة:
  - `chess_room_create` — إنشاء (كود فريد) + خصم محدد اختياري.
  - `chess_room_by_code` — بحث بالكود (للينك الدعوة).
  - `chess_room_poll` — المضيف يستنى، والضيف أول ما ينضم **بتتعمل المباراة فورًا** بألوان عشوائية.
  - `chess_room_decline` / `chess_room_cancel` — رفض/إلغاء، و`ROOM_FULL`/`ROOM_CLOSED` للغرف المقفولة.
- **واجهة الأونلاين بقت تبويبين**: 🔍 بحث سريع (الطابور زي ما هو) + 🚪 غرفة خاصة (اعمل غرفة → كود كبير + زر نسخ لينك `/games/chess/online?room=CODE` → صاحبك يفتح اللينك وتبدأ المباراة تلقائيًا).

### 🔄 Rematch
- `chess_rematch(p_game_id)` — أي لاعب في مباراة خلصت يعمل تحدي جديد لنفس الخصم **بنفس الإعدادات والفئة** — بيتفتح كغرفة بكود.
- زر «🔄 ريماتش» في شاشة النتيجة.

### 👀 المشاهدة المباشرة (Spectate)
- `chess_games.spectate` (افتراضي true) + سياسة قراءة أوسع — غير اللاعبين يقدروا يشاهدوا المباريات المسموح بها.
- `chess_live_games()` — آخر ١٢ مباراة شغالة بأسماء اللاعبين (من `social_profiles`).

### 🏆 المتصدرون — `/games/chess/leaderboard`
- `chess_top_players(p_category)` — Top 20 بـ Rating لكل فئة (نفس نمط `arcade_leaderboard` — security definer + revoked من anon).
- تبويبات الفئات + منصات للثلاثة الأوائل + المباريات المباشرة مع مشاهدة مدمجة (لوحة read-only + ساعات بتقف وتتحرك).

## الاختبارات
- `tests/magic-chess-social.test.ts` — جديد (10): db/126 كامل + تبويب الغرف + ريماتش + متصدرين + BoardView مشترك.
- `tests/magic-chess-platform.test.ts` — عقد اللوحة اتنقل لـ BoardView + اختبار سلاسة جديد (زحلقة/pop/أسهم).
- `tests/gaming-hub-migration.test.ts` — نفس عقود chess.com اتحدثت للملف المشترك.
- المجموع: 2769 ناجح — `tsc` نظيف.

## المرحلة الجاية (Phase 4 — Chess Competitive)
- بطولات (Tournaments) + ألقاب الشطرنج (Ranks: Bronze → Magic Legend) + لوحات أصدقاء/جامعة.
