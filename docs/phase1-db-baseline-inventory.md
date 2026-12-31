# المرحلة 1 — جرد خط الأساس لقاعدة البيانات (Baseline Inventory)

> **نطاق هذه المهمة: قراءة وجرد فقط.** لم يُطبَّق أي SQL على أي قاعدة، ولم يُحذف أو يُعدَّل أي ملف SQL قائم، ولم يُنشأ أي migration قابل للتطبيق على الإنتاج. أُضيف فقط هذا التقرير وسكربت فحص قراءة-فقط (`scripts/verify-migrations.mjs`).
> تاريخ الجرد: 2026-12-28. طريقة الجرد: تعداد ملفات + regex على أسماء `CREATE TABLE` / `CREATE FUNCTION` (بدون تنفيذ).

## 1) جدول الجرد

| البند | db/ | supabase/migrations/ |
|---|---|---|
| مداخل المجلد | 350 (349 ملف + مجلد `backups/`) | 14 ملف |
| ملفات `.sql` | 347 | 14 |
| ملفات غير SQL | 2: `91-messaging-core-schema.sql.bak`، `186-government-university-taxonomy.source.json` (+ `backups/subscription_plans-2026-11-04T19-55-57-611Z.json`) | 0 |
| بادئة رقمية متسلسلة (≤3 أرقام) | 213 ملفاً بنطاق 0..188 (154 رقماً فريداً) | — |
| بلا بادئة رقمية إطلاقاً | 134 ملف `.sql` (مثل `admin-alerts.sql`، `ai-learning.sql`، `phase4-*.sql`، `economy-phase-*.sql`) | 0 |
| بادئة شبيهة بسنة (4 أرقام) | 1: `2026-11-security-rls-hardening.sql` | — |
| أسلوب التسمية | رقمي يدوي `NNN-name.sql` + أسماء حرة + سلسلة ثانية مخفية | `YYYYMMDD_name.sql` (4 ملفات) + `YYYYMMDDHHMMSS_name.sql` (10 ملفات) |

### 1.1 الأرقام المكررة في db/ — 49 رقماً مكرراً

أخطرها تكراراً: `120` (4 ملفات)، و`17` و`18` و`119` و`121` و`125` و`129` و`137` و`139` و`153` (3 ملفات لكلٍّ منها). الباقي (39 رقماً) مكرر مرتين. القائمة الكاملة في مخرجات السكربت (القسم 5). أمثلة توضح المشكلة:

- `115`:‏ `115-market-money-exchange.sql` و `115-messaging-realtime.sql` — مجالان مختلفان تماماً بنفس الرقم.
- `91`:‏ `91-messaging-core-schema.sql` ونسخة `.sql.bak` منه.
- `186`:‏ ملف SQL وملف `.source.json` بنفس البداية — يلوّث أي فرز رقمي آلي.

### 1.2 الفجوات

في السلسلة المتسلسلة (0..188): **36 فجوة**: `1-9`، `20-21`، `28-29`، `67-79`، `81-90`. أي أن البداية الفعلية هي `00-comprehensive-p0-fixes.sql` ثم القفز إلى `10`، وأن كتلة `67-90` غائبة إلا `80` و`91`. لا يمكن استنتاج أنها حُذفت أو لم تُكتب أصلاً من الأسماء وحدها.

### 1.3 ملفات غير قياسية

- **`.bak` واحد**: `91-messaging-core-schema.sql.bak` — يجب ألا يدخل أي فرز/تنفيذ آلي (امتداده الأخير `.bak` وليس `.sql`، لكن الفرز النصي قد يلتقطه).
- **سلسلة ثانية مخفية**: 16 ملفاً بنمط `supabase-NN-*.sql` (من `supabase-01-quota-idempotency.sql` إلى `supabase-15-prayer-push-cron.sql`) تُعيد الترقيم من 01، وفيها تكرار داخلي (`supabase-08` مرتين). هذه السلسلة مستقلة عن السلسلة الرئيسية 00..188 ولا يوجد ما يحدد موقعها النسبي منها.
- **لاحقات حرفية**: `58b-engagement-events-harden.sql`، `146b-trophies.sql`.
- **2026-11-…**: بادئة سنة بأسلوب مختلف (`2026-11-security-rls-hardening.sql`) داخل مجلد رقمي متسلسل.
- ملفات بلا ترقيم تشير إلى مراحل/إصدارات (`phase1a-…`، `phase2-…`، `economy-phase-b/c/d/e/f/g/h`، `hotfix2/3/4-…`، `agnostic_1.2c_…`، `education-taxonomy-1.2c.5.sql`) — ترتيبها المقصود غير قابل للاشتقاق من الاسم وحده.

### 1.4 ترتيب التنفيذ الصحيح المقصود؟

- في `supabase/migrations/`: الترتيب الزمني واضح ومقصود (طوابع `YYYYMMDDHHMMSS` تصاعدية، بلا تكرار طوابع، والفرز المعجمي = الترتيب الزمني). الاستثناء: 4 ملفات ببادئة 8 أرقام فقط (`20260426_incidents.sql`، `20261215_…`، `20261216_…`، `20261218_…`) بلا مكوّن وقت — ترتيبها داخل اليوم غير محدد، لكنها سابقة زمنياً للبقية فلا تخلط الترتيب الحالي.
- في `db/`: **لا يوجد ترتيب تنفيذ واحد قابل للاشتقاق بثقة.** السلسلة الرقمية تصاعدية ظاهرياً، لكن: (أ) 49 رقماً مكرراً (الترتيب داخل الرقم الواحد غير محدد)، (ب) 134 ملفاً بلا رقم، (ج) سلسلة `supabase-NN` الموازية، (د) ملفات `phase*`/`economy-phase-*` بترقيم مرحلي خاص. أي محاولة «تشغيل db/ بالترتيب» من الاسم وحده غير حتمية وقد تختلف نتيجتها حسب أداة الفرز.

## 2) تعارض أسماء الكائنات (CREATE TABLE / CREATE FUNCTION)

فحص regex على النصوص (لا تنفيذ). ملاحظة منهجية: بعض «التكرارات» داخل db/ هي تعريفات متعمدة متعاقبة لنفس الدالة (`CREATE OR REPLACE FUNCTION` — إصدارات أحدث تحل محل أقدم)، وهذا طبيعي في تاريخ يدوي، لكنه يعني أن **آخر تعريف فقط هو الفعّال** وأن أرشفة أي ملف دون معرفة موقعه الزمني تغيّر النتيجة.

### 2.1 داخل db/ نفسها

- **جداول**: 11 اسماً معرّفاً في أكثر من ملف؛ منها 3 فقط بسبب `.sql.bak` (`conversations`، `conversation_participants`، `messages` — ناتجة حصراً من ازدواج `91-…sql`/`91-…sql.bak`). الحقيقية المتبقية 8: `quota_idempotency` (×3: `00-…`، `economy-phase-g-quota-atomic.sql`، `supabase-01-…`)، `admin_audit_log` (`00-…` + `supabase-08-…`)، `announcement_reads`، `email_provider_health`، `message_requests` (×2: `97-…` و`107-…`)، `notifications` و`support_tickets` (×2 لكلٍّ منهما: `25-…` و`phase-communication-center.sql`)، `user_blocks` (`94-…` و`100-…`).
- **دوال**: **86 اسماً** معرّفاً في أكثر من ملف. الأعلى: `award_coins` ×12، `reserve_ai_credit` ×7، `consume_subscription_quota` ×6، `claim_break_game` ×5، `create_community_post` ×5، `get_community_feed` ×5. هذا هو أخطر تعارض بنيوي: سلاسل إصدارات كاملة للدالة الواحدة موزعة بين ملفات مرقّمة وملفات بلا رقم، وبدون ترتيب زمني موثّق لا يمكن معرفة أيّ نسخة وصلت للإنتاج فعلاً.

### 2.2 بين db/ و supabase/migrations/ (الأخطر للتوحيد)

- **8 جداول معرّفة في الطرفين**:
  - `ai_memories` — db: `ai-learning.sql` ↔ migrations: `20261224000000_phase2_learning_memory.sql`
  - `knowledge_items`، `knowledge_sources`، `knowledge_item_versions`، `knowledge_verifications`، `knowledge_use_stats` — db: `162-phase5-knowledge-intelligence.sql` ↔ migrations: `20261223200000_content_cloud_foundation.sql`
  - `lab_exercises`، `lab_attempts` — db: `164-lab-exercises.sql` ↔ migrations: `20261225000000_phase4_lab_academy.sql`
- **3 دوال معرّفة في الطرفين**:
  - `reserve_ai_credit` — db: 7 ملفات (`credit-pricing-reserve.sql`، `economy-phase-bc/f/h/h2`، `180-…`، `182-…`) ↔ migrations: `20261229010000_unified_credit_reserve_and_signup_grant.sql` + `20261229120000_fix_owner_usage_delta.sql`
  - `expire_stale_memories`، `replace_session_memories` — db: `draft-sprint2b2-student-memory-p1.sql` (ملف ببادئة `draft-`!) ↔ migrations: `20261224000000_phase2_learning_memory.sql`
- داخل `supabase/migrations/` نفسها: لا جدول ولا دالة معرّفة في أكثر من ملف (النظافة الداخلية موجودة هناك؛ المشكلة هي ازدواجها مع db/).

**الاستنتاج**: المجموعتان ليستا «db/ القديمة ثم migrations/ الجديدة» بشكل نظيف؛ بل تتقاطعان على نفس الكائنات بأسماء متطابقة. أي دمج يدوي أعمى (تسلسل ملفات db/ ثم migrations/ أو العكس) قد يعيد إنشاء جدول/دالة بتعريف مختلف عما هو حيّ في الإنتاج.

## 3) خطة التوحيد المقترحة (خطوة-خطوة)

> **تحذير صريح — الـ squash النهائي لا يُبنى بتجميع يدوي أعمى.** لا يجوز بناء baseline باستنتاج «آخر نسخة» من أسماء الملفات أو ترتيبها، لأن: 49 رقماً مكرراً، و134 ملفاً بلا رقم، و86 دالة متعددة الإصدارات، وتقاطعاً موثّقاً بين المجموعتين. **المصدر الوحيد للحقيقة للـ baseline هو schema قاعدة الإنتاج الفعلية.** كل خطوة أدناه لا تُنفَّذ في هذه المهمة.

1. **تجميد db/ كأرشيف (قراءة فقط)**: إعلان `db/` تاريخاً أرشيفياً لا يُنفَّذ منه شيء على أي بيئة جديدة، مع إبقاء الملفات كما هي (بما فيها `.bak`) وعدم حذف أي شيء. يُوثَّق ذلك في README/قرار معماري، ويُمنع إضافة ملفات جديدة إليه.
2. **التقاط baseline من الإنتاج**: `pg_dump --schema-only` على قاعدة الإنتاج (مع ضبط `--no-owner`/`--no-privileges` حسب الحاجة)، ومراجعة الناتج يدوياً: هل يطابق الكائنات المتقاطعة في القسم 2.2 (`knowledge_*`، `lab_*`، `ai_memories`، `reserve_ai_credit`…)؟ أي اختلاف بين الـ dump وبين «آخر تعريف في الملفات» يُحسم لصالح الـ dump ويُسجَّل كملاحظة.
3. **إنشاء أول migration أساسية (baseline) واحدة** من الـ dump نفسه في `supabase/migrations/` (مثلاً `YYYYMMDDHHMMSS_baseline_prod_schema.sql`) دون تعديل أي ملف قائم، مع فصل امتيازات/أدوار CDS إن لزم عن الـ schema.
4. **تطبيع سلسلة migrations الحالية**: الإبقاء على الـ 14 ملفاً القائمة كتاريخ لاحق للـ baseline إن ثبت أنها لم تكن مطبّقة في الإنتاج بتلك الصورة؛ وإلا تُدمج محتوياتها في خطوة تصالح موثّقة (bulkhead مقابل dump) ملفاً-ملفاً — خصوصاً الكائنات الثمانية/الثلاثة المتقاطعة. معالجة ملفات الـ 8 أرقام بإعادة تسمية موثّقة (إضافة وقت) فقط إن لم تكن مطبّقة بعد في أي بيئة، لأن إعادة التسمية بعد التطبيق تُفسد تاريخ Supabase.
5. **اختبار إعادة البناء على قاعدة فارغة (staging فقط، لا إنتاج)**: تطبيق السلسلة الجديدة (`baseline` ثم التالي) على قاعدة مؤقتة فارغة، ثم مقارنة ناتج `pg_dump --schema-only` لها مع dump الإنتاج (فرق `diff` فارغ أو مبرَّر بالكامل). لا يُعتمد الـ baseline قبل نجاح هذا الاختبار.
6. **التصالح مع db/ الأرشيفية**: جرد فروق الملفات التي لا مقابل لها في الـ dump (ملفات حُذفت كائناتها لاحقاً، أو لم تُطبَّق قط، أو طُبّقت يدوياً جزئياً) وتوثيقها في جدول تصالح — دون محاولة إعادة تشغيلها.
7. **من الآن فصاعداً**: كل تغيير schema عبر migration جديدة بطابع `YYYYMMDDHHMMSS` في `supabase/migrations/` فقط؛ يُمنع إضافة ملفات إلى `db/`؛ ويُشغَّل `scripts/verify-migrations.mjs` في CI كحارس (فشل عند: رقم مكرر جديد، `.bak`، بادئة غير قياسية).
8. **نقطة اللارجوع**: فقط بعد نجاح (5) واستقرار السلسلة على staging، يُعلَن `supabase/migrations/` هو التاريخ الوحيد القابل لإعادة البناء، ويبقى `db/` أرشيفاً تاريخياً للقراءة.

## 4) سكربت الفحص

`scripts/verify-migrations.mjs` — Node صِرف بلا اعتماديات، قراءة فقط، لا يفتح أي اتصال بقاعدة:

- أرقام مكررة في `db/`، وجود `.bak`، فجوات الترقيم (داخل ≤3 أرقام؛ الـ 4-أرقام السنية تُبلَّغ منفصلة)، ملفات بلا بادئة رقمية، سلسلة `supabase-NN-*` الثانية.
- تسمية/ترتيب `supabase/migrations/`: نمط `YYYYMMDDHHMMSS_name.sql` القياسي، طوابع مكررة، بادئات 8 أرقام.
- تعارض أسماء `CREATE TABLE`/`CREATE FUNCTION` داخل كل مجموعة وعبر المجموعتين.
- الاستخدام: `node scripts/verify-migrations.mjs` (أو `--json` للآلات).

## 5) ملحق — نتيجة تشغيل السكربت (2026-12-28)

```
=== تقرير فحص سلسلة migrations (قراءة فقط) ===
db/: 349 ملف (347 .sql), مداخل إجمالاً 350
supabase/migrations/: 14 ملف

[1] أرقام مكررة في db/ (49 رقماً مكرراً): 120×4(120-egyptian-vibes، 120-lesson-source-material،
    120-messaging-upgrade، 120-worship-quiz)؛ 17×3، 18×3، 119×3، 121×3، 125×3، 129×3، 137×3،
    139×3، 153×3؛ و39 رقماً ×2 (منها 91 بسبب .sql.bak، و186 بسبب .source.json)
[2] ملفات .bak (1): 91-messaging-core-schema.sql.bak
[3] فجوات ترقيم (<=3 أرقام، 0..188): 36 فجوة: 1-9, 20, 21, 28, 29, 67-79, 81-90
    ملفات بلا بادئة رقمية: 134 ملف .sql
    سلسلة ثانية مخفية supabase-NN-*: 16 ملف (تبدأ من 01 وفيها supabase-08 مكرر)
    بادئة شبيهة بالسنة: 2026-11-security-rls-hardening.sql
    غير SQL: 186-government-university-taxonomy.source.json، 91-…sql.bak، مجلد backups/
[4] مشاكل تسمية/ترتيب supabase/migrations/ (4): بادئات 8 أرقام في
    20260426_incidents.sql، 20261215_gemini_model_state.sql، 20261216_board_versions.sql،
    20261218_gemini_fast_models.sql — طوابع مكررة: لا يوجد
[5] تعارض أسماء كائنات:
    جداول >ملف داخل db/: 11 اسماً (3 منها فقط بسبب .bak)
    دوال >ملف داخل db/: 86 اسماً (award_coins×12، reserve_ai_credit×7، consume_subscription_quota×6)
    جداول مشتركة db/∩migrations/: 8 (ai_memories، knowledge_* ×5، lab_attempts، lab_exercises)
    دوال مشتركة db/∩migrations/: 3 (expire_stale_memories، replace_session_memories، reserve_ai_credit)
```

القائمة الكاملة سطراً-سطراً (كل رقم مكرر وكل ملفاته) تظهر عند التشغيل: `node scripts/verify-migrations.mjs`.
