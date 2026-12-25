# MAGICLY — Main Project P0 Security & Credit Repair Report

**التاريخ:** 5 ديسمبر 2026
**النطاق:** إصلاحات المشروع الأساسي محليًا — صفر SQL منفَّذ، صفر Push/Merge/Deploy،
صفر تعديل أرصدة/اشتراكات/بيانات.
**النتيجة:** **1472/1472** اختبارًا ناجحًا، `tsc --noEmit` = 0، ESLint = 0.

---

## 1. الملفات المعدلة (كود إنتاج)

| الملف | التغيير |
|---|---|
| `lib/ai/rate-limit.ts` | إضافة متغير `degraded` لأنواع `RateLimitResult` و`ModelRateLimitResult` و`AgentRateLimitResult`؛ الفروع الستة الفاشلة (error/catch × 3 دوال) أصبحت fail-closed بدل `allowed=true`؛ ضيق توقيعات `build*Body` لمتغير التجاوز |
| `lib/ai/ai-credit-guard.ts` | degraded في فحوص الحد الثلاثة (user/model/agent) ⇒ **503 RATE_LIMIT_UNAVAILABLE** — المزود المدفوع لا يُستدعى |
| `app/api/unified-ai/route.ts` | نفس معالجة 503 في بوابات الحد الثلاث |
| `lib/ai/web-research-server.ts` | فحص البحث العميق: degraded ⇒ 503 (لا بحث مدفوع) |
| `app/api/ai/usage/route.ts` | العرض يعلن `degraded: true` بدل أرقام مختلقة |

**ملاحظة نطاق:** المهمة سمّت `checkAgentRateLimit` وحدها، لكن `checkAiRateLimit`
و`checkModelRateLimit` لديهما نفس النمط في نفس سلسلة البوابة — إصلاح أحدها
وحده يبطل الهدف (المزود يُستدعى عبر الآخرين)، فأُصلحت الثلاثة بنمط موحد.

## 2. Migration المقترحة — `db/167-quota-rpc-ownership-hardening.sql` (مُعدّة — **لم تُطبَّق**)

مبنية على الأجسام الحية من `pg_proc.prosrc` (قراءة 2026-12-05):

1. **إحكام فحص الملكية داخل الدوال** (لا الاعتماد على سحب الصلاحية وحده):
   - `consume_service_quota`: `IF role <> 'service_role' THEN IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN forbidden` — anon (uid NULL) مرفوض دائمًا.
   - `refund_service_quota` و`peek_service_quota`: نفس الحارس.
   - `grant_monthly_credits`: **service_role فقط** — **مكتملة بالجسم الحي حرفيًا**
     (لقطة `pg_get_functiondef` 2026-12-05: entitlements → subscription_plans →
     credit_grants بـ`ON CONFLICT (grant_ref) DO NOTHING` → ledger `monthly_grant`)
     مع الحارس، دون أي stub.
2. **سحب EXECUTE:** من anon لدوال الحصص الثلاث، ومن anon+authenticated عن `grant_monthly_credits`.
   **+ حرس PUBLIC إلزامي:** `CREATE OR REPLACE FUNCTION` يعيد منح EXECUTE لـPUBLIC
   افتراضيًا — سحبه من anon وحده لا يكفي (اكتُشف عمليًا: `has_function_privilege('public', …)`
   ظل true بعد REVOKE anon). الملف يضم `REVOKE … FROM PUBLIC` للأربعة ثم `GRANT`
   للأدوار الشرعية (authenticated للثلاثة، service_role للأربعة).
3. **قفل `ai_service_usage_daily`:** إسقاط سياسة `service_all` (ALL/true)،
   `REVOKE ALL` من anon و`REVOKE INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER`
   من authenticated، وسياسة قراءة للمالك فقط (`auth.uid() = user_id`).
4. المسارات الشرعية محفوظة: `consumeServiceQuota` من الخادم تمرر عميل المستخدم
   (uid = p_user_id ⇒ يمر)، وcron يستخدم service client ⇒ يمر.

### شروط ما قبل التطبيق (موافقة منفصلة لكل خطوة)

1. مقارنة الأجسام في الملف مع `pg_proc.prosrc` على قاعدة التطبيق حرفيًا
   (الفرق المسموح الوحيد: حارس الملكية المضاف).
2. فحوص الكتالوج بعد التطبيق: `db/167-permission-tests.sql`
   (has_function_privilege لـPUBLIC/anon/authenticated/service_role، grants
   الجدول، pg_policies، relrowsecurity).
3. التطبيق على Staging أولًا + اختبارات الصلاحيات الخمسة (anon consume ⇒
   forbidden، RPC لمستخدم آخر ⇒ forbidden، service_role ⇒ ok، INSERT من
   authenticated ⇒ denied، grant من authenticated ⇒ denied).
4. **الترتيب مع خطة الاستوديو:** إصلاح هذه الدوال شرط مسبق لربط `/api/ai/image`
   بـ`consume_service_quota` (MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md).

## 3. الاختبارات — قبل/بعد

| المجموعة | قبل | بعد |
|---|---:|---:|
| lib/ai + lib/agent + app/api (كاملة) | 1459 | **1472** |
| `rate-limit-fail-closed-and-quota-security.test.ts` (جديد) | — | 13 |
| `guest-rate-limit-fail-closed.test.ts` (من الجولة السابقة) | 7 | 7 |
| `reserve-refund-idempotency.test.ts` (من الجولة السابقة) | 12 | 12 |

### ما تثبته الاختبارات الجديدة (13)

- `checkAiRateLimit`: خطأ DB ⇒ degraded، timeout ⇒ degraded، العدّاد السليم ⇒ allowed.
- `checkModelRateLimit`: خطأ DB ⇒ degraded.
- `checkAgentRateLimit`: خطأ DB ⇒ degraded (السلوك القديم كان allowed=true)،
  timeout ⇒ degraded، نداءان متزامنان بنفس الفشل ⇒ degraded للاثنين.
- **البوابة:** فشل فحص الحد ⇒ 503 RATE_LIMIT_UNAVAILABLE و`reserve_ai_credit`
  **لم يُستدعَ إطلاقًا** (لا خصم دون تحقق ناجح، لا مزود).
- **migration db/167 (هيكلية):** لا شرط ملكية متخطٍ لـanon، REVOKE لكل الدوال
  الأربع، إسقاط `service_all` وصفر GRANT كتابة يعود، سياسة مالك القراءة،
  وتحذير stub الدالة المالية.

### تعديلات harness مطلوبة بسبب الإصلاح

- `billing-lifecycle.test.ts`: كان يعتمد عمليًا على الـfail-open (from بلا
  implementation ⇒ استثناء ⇒ allowed). أُعطيت سلسلة from سليمة ترجع عدّادًا
  فارغًا ناجحًا — سلوك الاختبار النهائي (200/reserve/settle) لم يتغير.
- اختبار Model/Agent يحتاج مفاتيح معروفة في `MODEL_LIMITS`/`AGENT_LIMITS`
  (غير المعروف يرجع مبكرًا قبل الاستعلام).

## 4. تغطية بنود المهمة 4

| المطلوب إثباته | التغطية |
|---|---|
| anon لا يستطيع استنزاف حصص أي مستخدم | migration 167 (شرط uid NULL ⇒ forbidden + REVOKE) — هيكليًا؛ التحقق الفعلي يتطلب Staging |
| المستخدم لا يعدل حصص مستخدم آخر | نفس الحارس (uid ≠ p_user_id ⇒ forbidden) — هيكليًا |
| الحجز والاسترجاع لا يتكرران | `reserve-refund-idempotency.test.ts` (12 اختبارًا) + ضمانات القاعدة الحية (`already_existed`/`already_refunded`) |
| لا خصم دون حجز ناجح | interpretReserveResult (20 حالة) + "فشل الحجز ⇒ refund=0" |
| لا مزود عند فشل الحجز أو فحص الحد | guest + Ai/Model/Agent fail-closed عبر البوابة (503 + صفر rpc) |
| الرصيد والحدود المعروضة تعكس الحقيقة | usage route يعلن degraded بدل أرقام مختلقة؛ الدقة العددية الكاملة معلّقة على ترحيل عدّاد الاستوديو (خطة Task 6 السابقة) |

## 5. الأخطاء المتبقية والمخاطر

1. ~~`grant_monthly_credits` stub~~ **مُغلق:** الجسم الحي مدموج بالكامل + حارس
   service_role، ومُثبت على PostgreSQL حقيقي (انظر §5ب).
2. ~~التحقق الفعلي للصلاحيات غير ممكن محليًا~~ **مُغلق جزئيًا:** 29/29 على
   PostgreSQL حقيقي محلي (embedded، محاكاة Supabase بـ`request.jwt.claims`).
   ما تبقّى: إعادة الفحوص نفسها على Staging الفعلي عبر
   `db/167-permission-tests.sql` (فروق محتملة: إعدادات Supabase الخاصة
   بأدوارها أو إضافاتها على الدوال).
3. `guest_id` في `checkGuestRateLimit` يُحتسب من الـledger — آمن، لكن أداؤه
   استعلام لكل نداء؛ لا مشكلة صحيحة.
4. **لم يُلمس (خارج النطاق):** `/api/ai/image` (خطة معلقة)، عدّاد Map في
   `service-registry` (ترحيله بعد إصلاح الدوال)، الـ649 حجزًا (تصميم معلق)،
   ملفات worktrees الأخرى وcommit `7bc6d1f4`.

### 5ب. التحقق الحي على PostgreSQL حقيقي — 29/29 ناجح

- harness: `scripts/db/test-quota-167-embedded.cjs` (بيئة embedded-postgres
  مؤقتة، لا تمس أي قاعدة فعلية؛ يتطلب `npm i embedded-postgres pg` في مجلد
  مؤقت ثم `PGTEST_DATA_DIR=… node scripts/db/test-quota-167-embedded.cjs`).
- لقطة "قبل": `scripts/db/quota-167-live-bodies-snapshot.sql` — الأجسام الحية
  الأربعة من `pg_get_functiondef` (2026-12-05)؛ يثبت الـharness الثغرة أولًا
  (anon يستهلك حصة مستخدم آخر بنجاح!) ثم يطبّق db/167 ويؤكد الإغلاق.
- أبرز النتائج: anon مرفوض (42501/forbidden) على الدوال الأربع وINSERT وTRUNCATE؛
  authenticated يحصّه هو فقط (مستخدم آخر ⇒ forbidden)؛ الحد اليومي الداخلي
  يعمل (used=5 ⇒ allowed=false)؛ RLS تعزل القراءة بالملكية؛ service_role
  ومسار cron يعملان؛ grant idempotent (صف ledger واحد، 2000)؛
  EXECUTE: PUBLIC=false وanon=false للأربعة، authenticated للثلاثة فقط،
  service_role للأربعة.

## 6. يحتاج موافقة منفصلة

1. تطبيق `db/167` على Staging (الملف كامل بالأجسام الحية — جاهز).
2. تنفيذ فحوص `db/167-permission-tests.sql` على Staging ثم Production.
3. ربط الاستوديو بالـLedger + ترحيل عدّاد `consumeServiceQuota` إلى RPC.
4. جولة تزامن C1–C7 على Staging.
5. Reconciliation للـ649 حجزًا (فئات B1/B2/B3).
6. أي Commit/Push/Deploy للتغييرات المحلية الحالية.

## 7. حالة خطط المالك الأربع (إغلاق إصلاح المشروع الأساسي)

| # | الخطة | الحالة |
|---|---|---|
| 1 | إكمال Migration 167 بالجسم الحي + مراجعة الدوال والصلاحيات | **منجزة** — أجسام حية حرفيًا + حرس PUBLIC + 29/29 على Postgres حقيقي |
| 2 | اختبار قاعدة بيانات فعلي (anon/authenticated/service_role) | **منجزة محليًا** — 29/29 embedded؛ إعادة نفس الفحوص على Staging بقيت لموافقة منفصلة |
| 3 | مراجعة النظام كاملًا (حجز/خصم/استرجاع/حدود) | معلّقة على موافقة (Staging + تزامن C1–C7) |
| 4 | إغلاق المحاسبة (Image Studio + Reconciliation) | خطط معدة، دون تنفيذ |
