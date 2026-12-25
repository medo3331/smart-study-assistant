# ACTIVE PHASE — المرحلة الجارية

> **واحدة فقط مفتوحة في أي وقت** (Phase Lock — `README.md` §4).

| | |
|---|---|
| **المرحلة** | `DEV-M3` — Rewards Engine (مكافآت الدراسة + أبطال الأسبوع + توسعة المتجر) |
| **الحالة** | 🔄 **جارية** — الجزء ١ (توسعة العناصر + إثبات الكويز + الأبطال) مكتمل ومطبّق على الإنتاج |
| **الفرع** | `feat/community-c1-discovery` |
| **آخر تحديث** | 2026-11-28 |
| **ملف المرحلة السابقة** | `phases/dev-m2-market-money-exchange.md` (مكتملة — تقرير الإغلاق داخله) |

---

## 1. ما أُغلق قبلها — DEV-M1 Economy Foundation (✅ 2026-11-28)

- الاقتصاد موحّد على مسار مركزي: `award_coins` / `_award_coins_variable` / `_award_coins_core` / `add_coins_grant` (مقفول) — **مطبّق على الإنتاج ومُتحقق منه**.
- الحارس `trg_coin_ledger_earn_guard` يمنع كتابة الكلاينت على `coin_ledger` (مُثبت).
- قواعد 29 مصدر — مصادر DEV-M1 والفلوس `is_live=false`.
- التفاصيل: `phases/dev-m1-economy-foundation.md` · قرارات D-M-01..07 في `DECISIONS.md`.

## 1ب. ما أُغلق داخل DEV-M2 حتى الآن

- **الجزء ١ — Market Money + Exchange (✅ 2026-11-28):** `db/115` مطبّقة على الإنتاج — باقات الكوينز بالفلوس عبر مسار الدفع اليدوي (D-M-09) + التبديل الذري بالاتجاهين مع سقوف يومية (D-M-08) + واجهات `/shop` و`/store` والإدارة.
- **الجزء ٢ — Hybrid + دمج المتجر (✅ 2026-11-28):** `db/116` مطبّقة — التسعير المختلط الذري (D-M-03/D-M-11) + ٤ منتجات Learning Store + دمج `/store` في `/shop` (D-M-02) + سجل المشتريات (D-M-10) + تصفية دين `CURRENCY_META` (D-DEV-001). **إصلاح bug حي:** شراء حزم AI بالكوينز كان بيخصم من غير منح الكريدت.
- **الجزء ٣ — Bundles + Economy Balancing (✅ 2026-11-28):** `db/117` مطبّقة — الحزم الذرية (شرا واحد بيمنح كل المكونات في نفس المعاملة) + قسم Bundles & Offers (الأقسام العشرة اكتملت) + `/admin/economy` (D-M-06) + Free Rewards معطّلة لحد SSV (D-M-05).
- التفاصيل: `phases/dev-m2-market-money-exchange.md`.

## 1ج. ما أُغلق داخل DEV-M3 حتى الآن

- **الجزء ١ — توسعة المتجر + مكافأة الكويز + الأبطال (✅ 2026-11-28):** `db/118` مطبّقة على الإنتاج — 14 عنصر جديد (8 صور رمزية + 4 ألقاب + رفيقين) · مكافأة اختبار الدرس (+5 كوينز) شغّالة بإثبات سيرفري كامل (D-M-04): تصحيح في `/api/lesson-quiz/submit` فوق جدول `lesson_quiz_attempts` + فرع إثبات داخل `award_coins` · Magicly Weekly Champions: جوائز 200/150/100 أسبوعية على مكافآت الدراسة (مش الشرا) عبر cron `/api/cron/weekly-champions` + لوحة «أبطال الأسبوع» في `/shop`.
- التفاصيل: `phases/dev-m3-store-expansion-rewards.md`.
- **الجزء ٢ — أدوات الإدارة المالية (✅ 2026-11-28):** `db/119` على الإنتاج — إصلاح حفظ Economy Balancing (regex معرّفات بأرقام + revalidatePath) · قبول/رفض طلبات الشراء في كل الحالات النشطة (زي الاشتراكات) · «إضافة رصيد» لمستخدم (Coins عبر `add_coins_grant` / Credits عبر `grant_credits`) في `/admin/economy` · صفحة جديدة `/admin/store-items` لإضافة وحذف عناصر متجر مخصصة (صور/ألقاب/رفقاء) بتظهر في `/shop` و`/inventory` فورًا. التفاصيل: `phases/dev-m3-part2-admin-tools.md`.
- **الجزء ٣ — Egyptian Vibes 🇪🇬 (✅ 2026-11-28):** `db/120` على الإنتاج — قسم «البوسترات» جديد في المتجر + 30 لقب مصري مسعّر (الملك/الأسطورة/الدحيح/بيحاول والله…) + 19 بوستر افتتاحية نصية (تحفيزية/كوميدية/هيبة/تخصصات) + أفاتار الدحيح — كلها عناصر مخصصة قابلة للتعديل/الإخفاء/الحذف من `/admin/store-items` (زر تعديل جديد). التفاصيل: `phases/dev-m3-part3-egyptian-vibes.md`.
- **الجزء ٤ — كورة & شباب ⚽ + تجهيز التصاميم (✅ 2026-11-28):** `db/121` على الإنتاج — تاب Collections جديد في `/shop` (🇪🇬 Egyptian Vibes · ⚽ كورة & شباب) بيفلتر المتجر كله + 22 عنصر كورة وجيمينج (أهلاوي/زملكاوي بنفس السعر · رقم ١٠ · أسطورة الكورة · أسطورة الفافا…) + bucket `store-assets` ورفع الصور من `/admin/store-items` — المالك يرفع تصميمات البوسترز ويظهر مكان النص فورًا. التفاصيل: `phases/dev-m3-part4-youth-vibes.md`.
- **الجزء ٥ — Showcase 🏆 + Arcade 🕹️ (✅ 2026-11-28):** `db/122` على الإنتاج — قسم «🏆 My Showcase» على البروفايل العام `/u/[code]` بيعرض الملبوس (لقب/أفاتار) + 6 مقتنيات مشتراة (المفضلة الأول) عبر `get_showcase_by_code` بحارس خصوصية `p_allow` — البوسترز بعد الشراء مبقتش مخبأة في المخزن بس · صفحة `/games` (Magicly Arcade) تجمع الألعاب + كروت قريب (Battle Pass/Game Items/بطولات) · لعبة «جول ولا لا؟» في `/break` (٣ جول متتالية = مكافأة عبر `claim_break_game` بسقف ٢/يوم وبشرط المذاكرة) + nav «الألعاب». التفاصيل: `phases/dev-m3-part5-showcase-arcade.md`.
- **الجزء ٦ — Gaming Hub 🎮 + Magicly Chess ♟️ (✅ 2026-11-28):** `db/124` على الإنتاج — Arcade Foundation: `game_profiles` (XP/مستوى/نتائج لكل لعبة · RLS مالك-بس) + `game_achievements` (بتتفتح من السيرفر مرة واحدة) + `arcade_submit_score` (clamp + XP سيرفري — الواجهة ماتبعتش XP) + `arcade_leaderboard` (Top 20) + مصدر `arcade_win` (٥ كوين · أول فوز/يوم) — الألعاب بتكسب XP أساسًا والكوينز محدودة (قرار التصميم: مفيش مزرعة كوينز) · **Magicly Chess**: محرك شطرنج كامل (تبييت/تجاوز/ترقية/مات/حصر) + AI minimax بـ ٣ مستويات + واجهة `/games/chess` · ترقية `/games` لـ Hub كامل (مستوى Arcade + شريط تقدم + ترتيب + إنجازات + مهام يومية). التفاصيل: `phases/dev-m3-part6-gaming-hub.md`.
- **الجزء ٧ — Arcade موحّد 🕹️ + جول ولا لا؟ واقعية ⚽ (✅ 2026-11-28):** كل الألعاب في مكان واحد `/games` — ألعاب الاستراحة (مؤقت/ذاكرة/سرعة/كويز/فزورة/جول) + غرفة الهروب + الشطرنج + المستوى والترتيب والإنجازات؛ `/break` و`/escape-room` بقوا redirects والألعاب components مشتركة بنفس عقد الـ RPC · «جول ولا لا؟» إعادة بناء كاملة: منظور نقطة الجزاء + مرمى بشبكة CSS + كورة بتطير للزاوية بتصغير عمق + حارس 🧤 بينط بميلان + تصدّي بيرجّع الكورة. التفاصيل: `phases/dev-m3-part7-unified-arcade.md`.
- **الجزء ٨ — Magicly Run 🏃‍♂️ + تطوير شامل للألعاب (✅ 2026-11-28):** اللعبة الرئيسية `/games/run` — Canvas بـ ٣ حارات (نط/انزلاق/تغيير حارة بانزياح سلس) + عقبات من ٣ أنواع + كوينز الجولة + 🛡️🧲 Power-ups + سرعة متدرجة + شخصية Magicly مرسومة (كاب وجسم بتدرّج وحركة جري) + عالم ماجِك — النتيجة عبر `arcade_submit_score('run')` · شطرنج أوضح: قطع ممتلئة بحدود + إبراز آخر نقلة والكش + الأسرى وسجل النقلات + قسم قوانين كامل + hover/transition أنعم · Memory Match أسهل: ٤ أزواج كبيرة بتمييز ❓/💡 + مكافأة onWin · Quiz Rush: بنك ٢٤ سؤال عام حقيقي كخطة بديلة (بدون كوينز) + أسئلة الخطة السيرفرية الأساسية. التفاصيل: `phases/dev-m3-part8-magic-run.md`.
- **الجزء ٩ — Chess UX احترافي ♟️ + ماجِك المدرب 🧙 (✅ 2026-11-28):** إصلاح باج: الكمبيوتر كان بيقف لما يتكش (فحص `=== "playing"` كان بيرفض حالة check) — اتصالح ومكمل يلعب · لوحة أكبر بمربعات **ثابتة** (57/64px + تمرير) · تلوين كامل لمربعات الحركة (أخضر) والأكل (أحمر) وآخر نقلة (أصفر) بنمط chess.com · بطاقات لاعبين بأسرى وميزان مادة + سجل نقلات مرقّم + زر تراجع · **٥ مستويات** صعوبة (مبتدئ → محترف ♛) · **ماجِك المدرب 🧙** بيتكلم مع الطالب أثناء اللعب (تشجيع/تحذير/نصايح فعلية) · تعليمات دايمًا ظاهرة + تفاصيل القطع. التفاصيل: `phases/dev-m3-part9-chess-ux.md`.

## 2. نطاق DEV-M2 (من `docs/STORE_GAMES_REBUILD_PROPOSAL.md`)

1. دمج `/store` في `/shop` كقسم Magic Credits + redirect (D-M-02).
2. أقسام المتجر العشرة المعتمدة في التصميم.
3. التسعير الثلاثي: Coins / Credits / Hybrid — شراء مختلط **ذري** يخصم الاثنين أو لا شيء (D-M-03).
4. `coin_orders` + `coin_inventory` + صفحة سجل المشتريات.
5. إصلاح `CURRENCY_META` القديم (دين D-DEV-001).

## 3. قيود دائمة

- 🔒 **DEV-02 (الامتحانات) محمي — OUT OF SCOPE** (قرار المالك 2026-11-14): لا قراءة ولا تحليل ولا تعديل لأي ملف امتحانات.
- أي SQL على الإنتاج: بموافقة المالك الصريحة فقط (D-M-07).
- لا يُكرَّر نظام مالي جديد جنب الموجود — كل العملة تمر من `db/113`.

---

## سجل التحديثات

| التاريخ | الحدث |
|---|---|
| 2026-11-28 | إغلاق DEV-M1 (تطبيق 113/114 على الإنتاج + تحقق كامل + commit `286f952a`) — فتح DEV-M2 |
| 2026-11-28 | DEV-M2 جزء ١: Market Money + Exchange — db/115 على الإنتاج + smoke transactional + واجهات (D-M-08/D-M-09) |
| 2026-11-28 | DEV-M2 جزء ٢: Hybrid ذري + Learning Store + دمج /store في /shop — db/116 على الإنتاج (D-M-03/D-M-10/D-M-11) |
| 2026-11-28 | DEV-M2 جزء ٣: Bundles ذرية + قسم Bundles & Offers + Economy Balancing — db/117 على الإنتاج (D-M-03/D-M-06) |
| 2026-11-28 | إغلاق DEV-M2 — فتح DEV-M3 |
| 2026-11-28 | DEV-M3 جزء ١: توسعة المتجر (14 عنصر) + مكافأة الكويز بإثبات سيرفري (D-M-04) + Weekly Champions cron — db/118 على الإنتاج |
| 2026-11-28 | DEV-M3 جزء ٢: أدوات الإدارة — إصلاح حفظ Economy Balancing + قبول/رفض طلبات الشراء + إضافة رصيد من اللوحة + عناصر متجر مخصصة (/admin/store-items) — db/119 على الإنتاج |
| 2026-11-28 | DEV-M3 جزء ٣: Egyptian Vibes — قسم بوسترز + 30 لقب مصري + 19 بوستر نصية قابلة للتعديل من الأدمن — db/120 على الإنتاج |
| 2026-11-28 | DEV-M3 جزء ٤: تاب كورة & شباب (22 عنصر) + Collections filter في المتجر + bucket store-assets ورفع تصاميم البوسترز من الأدمن — db/121 على الإنتاج |
| 2026-11-28 | DEV-M3 جزء ٥: Showcase على البروفايل العام (get_showcase_by_code — db/122) + صفحة /games Arcade + لعبة جول ولا لا؟ في Break Zone |
| 2026-11-28 | DEV-M3 جزء ٦: Gaming Hub — game_profiles + إنجازات سيرفرية + ترتيب (db/124) + Magicly Chess (محرك كامل + AI) + ترقية /games |
| 2026-11-28 | DEV-M3 جزء ٧: توحيد كل الألعاب في /games (استراحة + هروب + شطرنج) — /break و/escape-room redirects + جول ولا لا؟ واقعية (كورة بتطير + شبكة + حارس بينط) |
| 2026-11-28 | DEV-M3 جزء ٨: Magicly Run (Canvas — ٣ حارات + Power-ups + شخصية Magicly) + شطرنج أوضح (قطع ممتلئة + قوانين + إبرازات) + Memory أسهل + بنك أسئلة Quiz Rush |
| 2026-11-28 | DEV-M3 جزء ٩: Chess UX بنمط chess.com — مربعات ثابتة وتلوين كامل + إصلاح توقف الكمبيوتر عند الكش + ٥ مستويات + ماجِك المدرب 🧙 |
| 2026-11-28 | Magic Chess Master Specification — مواصفة منصة الشطرنج الكاملة (Audit للموجود + معمارية Stockfish WASM/محركنا للتحقق سيرفرًا + Rating + حماية + 6 Phases) — معتمدة من المالك: `magic-chess-master-spec.md` |
| 2026-11-28 | DEV-M3 جزء ١٠: Magic Chess Phase 1 (Core Polish) — AI بـ ٨ مستويات (تعميق تدريجي بميزانية وقت) + ٥ شخصيات لعب + ٨ رقع + ٣ أطقم قطع + أصوات Web Audio + إعدادات محفوظة + قلب الرقعة + صفحة «مبارياتي» (`phases/dev-m3-part10-chess-platform-p1.md`) |
| 2026-11-28 | DEV-M3 جزء ١١: Magic Chess Phase 2 (Online) — db/125 على الإنتاج (chess_ratings/Games/Queue + matchmaking + Elo K=32 لكل فئة) + تحقق سيرفري من النقلات والساعات في /api/chess/move + صفحة /games/chess/online بـ ٤ فئات وقت (`phases/dev-m3-part11-chess-online-p2.md`) |
| 2026-11-28 | DEV-M3 جزء ١٢: Magic Chess سلاسة + Phase 3 — BoardView مشترك (زحلقة WAAPI + أكل pop + أسهم SVG) + db/126 على الإنتاج (غرف بكود/لينك + Rematch + spectate + متصدرين Top 20) + صفحة /games/chess/leaderboard (`phases/dev-m3-part12-chess-smooth-social-p3.md`) |
| 2026-11-28 | DEV-M3 جزء ١٣: Magic Chess Phase 4 (Competitive) — db/127 على الإنتاج (بطولات Arena فوز 3/تعادل 1 + قفل lazy + متصدرون أسبوعي ٧ أيام) + ٨ ألقاب Bronze→Magic Legend + صفحة /games/chess/tournaments (`phases/dev-m3-part13-chess-competitive-p4.md`) |
| 2026-11-28 | DEV-M3 جزء ١٤: Magic Chess Phase 5 (Intelligence) — Game Review بتحليل النقلات ودقة الطرفين و«اشرح غلطتي» 🧙 بسهم أحسن نقلة + ٨ ألغاز متحققة آليًا بمحلل FEN + لغز يومي + Puzzle Rating محلي + أوصال مراجعة من الكمبيوتر والأونلاين ومبارياتي (`phases/dev-m3-part14-chess-intelligence-p5.md`)
| 2026-11-28 | DEV-M3 جزء ١٥: Chess Universe Phase 6 — النقلة الأسطورية 🤯 في المراجعة (تضحية متحقق منها ببحث أعمق) + متجر الشطرنج بالـ Coins (رقعة ذهبية/فضاء + طقم فرعوني ذهب×لازورد + ٤ ألقاب — db/128 على الإنتاج) + قفل premium في إعدادات الرقعة (`phases/dev-m3-part15-chess-universe-p6.md`)
| 2026-11-28 | DEV-M3 جزء ١٦: Chess Universe Phase 6 (إكمال) — نوادي شطرنج (إنشاء/انضمام/ترتيب أعضاء — db/129 على الإنتاج) + موسم شهري بجوائز Top 3 عبر add_coins_grant (إغلاق lazy بدون cron) + ٦ شخصيات Magicly بمنتقي في صفحة الشطرنج (`phases/dev-m3-part16-chess-clubs-seasons-p6.md`)
| 2026-11-28 | فيكس حرج: chess_room_create كان بيفشل بـ «column reference code is ambiguous» (متغير RETURNS TABLE ضد عمود) — db/130 على الإنتاج بتأهيل العمود + smoke كامل للغرف والطابور بمحاكاة مستخدم (`phases/dev-m3-part17-chess-room-ambiguity-fix.md`)
| 2026-11-28 | DEV-M3 جزء ١٨: Magicly Run سلاسة + تحكم أسهل — فيزياء fixed-timestep ٦٠Hz (نفس السرعة على 60/120/144Hz) + رسم DPR + سحب بالإيماءات على الكانفس + Jump Buffer وFast-fall والقفزة بتلغي الانزلاق + hitbox أرحم وبريق وظلال وخطوط سرعة (`phases/dev-m3-part18-run-polish.md`) |
| 2026-11-28 | فيكسات إنتاج: arcade_submit_score كان بيفشل بغموض xp (RETURNS TABLE ضد عمود — المرة ٣ لنفس العيلة) — db/132 على الإنتاج بتأهيل RETURNING + view public_profiles كان ناقص → 404 على xp=gt.0 — db/133 + smoke حي شامل لكل RPCs الألعاب والمتجر (`phases/dev-m3-part19-prod-fixes.md`) |
| 2026-11-28 | DEV-M3 جزء ٢٠: قطع الشطرنج SVG حقيقية (PieceSvg — مسارات أصلية 45×45 بنمط chess.com + ألوان pieceColorsFor لكل طقم مع توهج النيون/الفرعوني) + مؤشرات نقلات نقطة/حلقة بدل الأسهم الخضرا + التسمية «الحصان» في كل الواجهات (`phases/dev-m3-part20-chess-pieces-svg.md`) |
| 2026-11-28 | Gaming Hub Revamp جزء ١: Audit شامل (Blocks وPool طلعوا مش مبنيين خالص + chess/run/legacy سليمين) + بناء Magic Blocks كاملة (شبكة 10×10 + drag & drop لمس + ghost صلاحية + combos + game over محسوب + arcade_submit_score blocks) (`phases/dev-m3-part21-games-audit.md`) |
| 2026-11-28 | Gaming Hub Revamp جزء ٢: Magic Pool 🎱 مبنية من الصفر — فيزياء بلياردو pure في lib/games/pool.ts (تصادم مرن بكتل متساوية + احتكاك + كوشions + ٦ جيوب) + صفحة /games/pool بslingshot تصويب وكرة شبح وعصا + ضد الكمبيوتر بقواعد 8-ball مبسطة (foul + حسم السودا) + مسجلة في ARCADE_GAMES (`arcade_submit_score pool`) |
| 2026-11-28 | Gaming Hub Revamp جزء ٣: Magic Run 🏃 تحكم وstability — Pause/Resume (زرار P/Escape + أوفرلاي استئناف) + اهتزاز هاتف عند التصادم (navigator.vibrate) + تعليمات لعب كاملة أول مرة بس (localStorage) |
| 2026-11-28 | Gaming Hub Revamp جزء ٤: الشطرنج 🟢 حركة بالسحب (drag & drop) بنمط chess.com — شد القطعة وإفلتها مع شبح بيلحق الإيد + pointer capture، جنب الضغطتين · db/139 سجّل pool في قيد game_profiles |
| 2026-11-28 | Gaming Hub Revamp جزء ٥: Hub متطور — مكتبة ألعاب موحدة بتصنيفات (أركيد/استراتيجية/رياضة) + شرائط «اللعبت مؤخرًا» من localStorage (lib/games/recent.ts) + Blocks وPool كألعاب شغالة في المكتبة وشيلناها من «قريبًا» |
| 2026-11-28 | Gaming Hub Revamp — المراجعة النهائية (docs/development-control/phases/dev-m3-part22-games-revamp-final.md): كل الألعاب ما عدا Football متطورة ومختبَرة — Audit + Blocks + Pool + Run polish + Chess drag + Hub جديد | ✅ |
| 2026-11-28 | db/139 اتطبّقت على الإنتاج ✅ — قيد game_profiles بقى يقبل pool (اتأكدنا بـ insert حقيقي على بروفايل موجود + تنضيف) | ✅ |
| 2026-11-28 | الشطرنج: رقعة متجاوبة (aspect-square + max-w-512) في كل الصفحات الخمس + سجل مباريات الأونلاين من السيرفر (chess_games) في «مبارياتي» + مراجعة ماتش أونلاين بـ ?game=ID | ✅ |
