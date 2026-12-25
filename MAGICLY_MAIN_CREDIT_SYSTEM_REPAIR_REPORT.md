# MAGICLY — Main Project Credit System Repair Report

**التاريخ:** 2026-12-06
**النطاق:** إغلاق نظام AI Credits في المشروع الأساسي (`C:/Desktop/smart-study-assistant`)
**الفرع:** `feat/community-c1-discovery` — **لا Commit، لا Push، لا SQL على أي قاعدة فعلية**
**النتيجة النهائية:** النظام المحاسبي الأساسي (حجز → خصم → استرجاع → حدود) سليم ومثبت بالاختبارات على PostgreSQL حقيقي؛ **بقيت تكلفة AI غير محاسبة في مسارات محددة** (قائمة أدناه) ولا يُعلن النظام «مكتمل 100%» قبل ربطها أو اتخاذ قرار سياسة بشأنها.

---

## 1. Executive Summary

| المحور | الحالة | الدليل |
|---|---|---|
| حجز ذري قبل المزود + منع التنفيذ عند فشل الحجز | ✅ VERIFIED | `interpretReserveResult` + 90+ اختبار credit guard + billing-lifecycle |
| Idempotency (خصم/refund مرة واحدة، ref_id واضح) | ✅ VERIFIED | `reserve-refund-idempotency.test.ts` (12) + `ai-credit-guard-idempotency.test.ts` |
| Rate limits (Ai/Model/Agent/Guest) fail-closed | ✅ VERIFIED | متغير `degraded` ⇒ 503 RATE_LIMIT_UNAVAILABLE، صفر نداءات للمزود |
| حدود الحصص اليومية من قاعدة البيانات (consume_service_quota) | ✅ VERIFIED (كود) / ⏳ Staging | 29/29 على PostgreSQL حقيقي + advisory lock ذري |
| Migration 167 (أجسام حية + حرس ملكية + حرس PUBLIC) | ✅ جاهزة، **غير مطبقة** | مطابقة حرفية للقطة `pg_get_functiondef` + 29/29 |
| الرصيد المعروض = المصدر الحقيقي | ✅ VERIFIED | `SUM(delta)` على `ai_credit_ledger`، بلا Cache (`no-store`) |
| فصل AI Credits عن Magic Coins | ✅ VERIFIED | `coin_ledger`/`coin_balance()` مقابل `ai_credit_ledger` — مساران مستقلان |
| حدود الحصص مركزية عبر Vercel instances | ✅ VERIFIED | Upstash Redis (INCR/PEXPIRE) في `lib/api-guard.ts`؛ ذاكرة محلية للتطوير فقط |
| **تكلفة AI غير محاسبة** | ⚠️ P1 — 5 مسارات | §5 أدناه — تحتاج قرار سياسة، لا إصلاحًا أحاديًا |
| الحجوزات المعلقة (649) | ⏳ تصميم جاهز | `MAGICLY_RECONCILIATION_DESIGN.md` — لا تعديل بيانات |

---

## 2. المشاكل المكتشفة (بالأولوية)

### P0 — مغلقة (إصلاحات سابقة في هذا الفرع، مُعاد التحقق منها اليوم)

| # | المشكلة | الإصلاح | إعادة التحقق اليوم |
|---|---|---|---|
| P0-1 | `reserve_ai_credit` قد يرجع `success=false` بلا `error` ⇒ المستهلكون يمرون بالحجز المرفوض | `interpretReserveResult` — كل استجابة لا تثبت النجاح تمنع المزود | ✅ 1474/1474 |
| P0-2 | بوابات الصور مفتوحة للزوار/متجاوزة للحجز | Guest guard + حجز قبل أي مزود + الاختبار يثبت عدم استدعاء المزود | ✅ |
| P0-3 | التجربة المفتوحة حتى 2026-12-21 | قرار سياسة معلق للمالك (تقليص مقترح معتمد مبدئيًا) | — |
| P0-5 | `ai_service_usage_daily` قابلة للكتابة من العملاء | Migration 167: إسقاط `service_all` + صفر كتابة + RLS مالك فقط | ✅ 29/29 |
| — | RPC الحصص بلا حرس ملكية (anon يستنزف حصة أي مستخدم — **الثغرة مفتوحة حاليًا في الإنتاج**) | Migration 167 | ✅ الـharness يثبت الثغرة ثم إغلاقها |

### P1 — قائمة (تحتاج قرار سياسة، ليس إصلاحًا تقنيًا مستقلًا)

1. **خمس مسارات مزود مدفوع بلا خصم Credits** — تفصيلها في §5.
2. **`grant_monthly_credits` الحية متاحة لأي authenticated بلا حارس** (لا ملكية ولا service_role) — أي مستخدم مسجل يستطيع استدعاء منح شهري لنفسه أو لغيره حتى حدود الـidempotency (`monthly:<uid>:<month>`). **يُغلقها تطبيق 167 فورًا** — أرفع أولوية تطبيقها.
3. `refundServiceQuota` لا يُستدعى عند فشل مزود الصور في `/api/ai/image` ⇒ الطالب يخسر خانة حصته اليومية على فشل لم يذنبه (موثق كمقصود في تعليق الكود «الخدمات الغالية ما بنعملهاش استرجاع عن قصد») — قرار سياسة مقترح: استرجاع الخانة عند فشل المزود، إبقاء الخصم عند النجاح.

### P2 — ملاحظات

1. `credit-status` يجمع `SUM(delta)` بقراءة كل صفوف ledger للمستخدم — صحيح محاسبيًا لكنه سيتأخر مع آلاف الصفوف (اقتراح: RPC `ai_credit_balance()` موجود وموثق في `economy.ts` لكن غير مستخدم هنا).
2. `checkDailyBudget`/`checkRateLimit` تعود للذاكرة المحلية لو Upstash غير مضبوط (تطوير فقط) — في الإنتاج يجب التأكد من ضبط المتغيرين (فحص بيئة، §8).
3. خدمة الاستوديو ترجع `cost` في الاستجابة دون خصمها — مربك للواجهة قبل قرار المحاسبة.

---

## 3. Migration 167 — الإغلاق الكامل (تم اليوم)

### 3.1 مطابقة الأجسام الحية (تحقق آلي جديد)

فحص دالة-بدالة بين `db/167-quota-rpc-ownership-hardening.sql` واللقطة الحية `scripts/db/quota-167-live-bodies-snapshot.sql` (من `pg_get_functiondef`، 2026-12-05):

| الدالة | أسطر محذوفة من الحي | أسطر مضافة |
|---|---|---|
| `consume_service_quota` | الحارس القديم فقط (`auth.uid() IS NOT NULL AND …` — الثغرة) | الحارس المتداخل الجديد (سطران) |
| `refund_service_quota` | الحارس القديم فقط | الحارس المتداخل الجديد (سطران) |
| `peek_service_quota` | لا شيء (كان بلا فحص) | الحارس الجديد (3 أسطر) |
| `grant_monthly_credits` | لا شيء | حارس service_role (سطران) — **الجسم الحي كاملًا** (entitlements → subscription_plans → credit_grants `ON CONFLICT (grant_ref)` → ledger `monthly_grant`) |

**لا يوجد أي سطر آخر محذوف أو مضاف.** هذا الفحص صار اختبارًا دائمًا: `rate-limit-fail-closed-and-quota-security.test.ts` → «لا يعدّل الأجسام الحية إلا بأسطر حارس الملكية» (يمنع انحراف مستقبلي بين الـmigration واللقطة).

### 3.2 Overloads

استعلام قراءة فقط على القاعدة الحية: كل دالة من السبع (`consume/refund/peek/grant_service_quota` + `reserve/settle/refund_ai_credit`) لها **توقيع واحد بالضبط** — عبارات REVOKE/GRANT في 167 تصيب الدوال الفعلية، لا يوجد overload يتجاوزها.

### 3.3 صلاحيات PUBLIC — درس مثبت

الحالة الحية اليوم (قراءة فقط): `anon=true` على الدوال الثلاث (الثغرة مفتوحة)، `grant_monthly_credits`: `anon=false, authenticated=true`. حرس `REVOKE … FROM PUBLIC` في 157 يضمن أن `CREATE OR REPLACE FUNCTION` عند التطبيق لن يعيد فتح PUBLIC (اكتُشف عمليًا في الجولة السابقة: `has_function_privilege('public')` ظل true بعد REVOKE من anon وحده).

### 3.4 الاختبار الحي — 29/29 على PostgreSQL حقيقي

`scripts/db/test-quota-167-embedded.cjs` (embedded-postgres، محاكاة Supabase بأدوار حقيقية + `request.jwt.claims`):
- **قبل:** anon يستهلك حصة مستخدم آخر بنجاح (إثبات الثغرة).
- **بعد:** anon مرفوض (42501/forbidden) على الدوال الأربع وINSERT/TRUNCATE؛ authenticated حصته فقط؛ الحد اليومي الداخلي يعمل؛ RLS عزل ملكية؛ service_role ومسار cron يعملان؛ grant idempotent (صف ledger واحد، 2000)؛ EXECUTE: PUBLIC/anon ممنوعان، authenticated للثلاثة، service_role للأربعة.

### 3.5 فحوص ما بعد التطبيق

`db/167-permission-tests.sql` — runbook كتالوجي لـStaging/Production (has_function_privilege للجداول الأربعة + grants + pg_policies + relrowsecurity) بنتائج متوقعة مكتوبة.

### 3.6 المسارات الشرعية بعد سحب الصلاحيات

- `consumeServiceQuota` (`lib/ai/service-registry.ts:239`) تمرر عميل **المستخدم** بـuid = p_user_id ⇒ يمر.
- `grant_monthly_credits` يُستدعى فقط من `app/api/cron/daily-maintenance/route.ts` بعميل service_role ⇒ يمر.
- الفحوص الحية في الـharness تؤكد الاثنين (✅ مسارات الخادم لا تنكسر).

---

## 4. الملفات المعدلة في هذه الجولة

| الملف | التغيير |
|---|---|
| `scripts/db/test-quota-167-embedded.cjs` | حفظ الـharness في المستودع + مسار بيانات بمتغير بيئة `PGTEST_DATA_DIR` (لا يكتب داخل المشروع) |
| `scripts/db/quota-167-live-bodies-snapshot.sql` | حفظ لقطة «قبل» في المستودع |
| `db/167-permission-tests.sql` | **جديد** — runbook فحوص الصلاحيات لما بعد التطبيق |
| `db/167-quota-rpc-ownership-hardening.sql` | تحديث تعليق الخاتمة ليشير للمسارات الفعلية |
| `lib/ai/__tests__/rate-limit-fail-closed-and-quota-security.test.ts` | +اختبار انحراف الأجسام (لقطة ↔ migration) +اختبار حرس PUBLIC/GRANT، −اختبار الـstub القديم (لم يعد منطبقًا) |
| `MAGICLY_MAIN_P0_SECURITY_REPAIR_REPORT.md` | تحديث الأقسام 1/5/6 + جدول خطط المالك |

لا تغييرات على منطق الكود الإنتاجي في هذه الجولة (الإصلاحات الإنتاجية أُنجزت في الجولات السابقة وأعيد التحقق منها).

---

## 5. جرد مسارات AI المدفوعة — Cost Registry

**محاسَبة بالكامل** (حجز → تنفيذ → settle/refund، عبر `guardAiAccessAndReserve`):

| المسار | الحماية |
|---|---|
| `/api/unified-ai` (Chat/Agent/Slides/Vision) | حجز + حدود + guest guard (17 نقطة فحص) |
| `/api/ai/diagram`, `/api/ai/file/generate`, `/api/ai/file-analysis`, `/api/ai/image-analysis`, `/api/ai/image-gen`, `/api/ai/plan`, `/api/ai/notebook-write` | حجز + حدود |
| `/api/agents/generate`, `/api/lesson-quiz`, `/api/generate-slides`, `/api/generate-plan/*`, `/api/generate-game-questions`, `/api/exam-plan`, `/api/worship/quiz`, `/api/lectures/[id]/{ask,intensive,process}` | حجز + حدود |
| `/api/web-research` | حجز عبر `web-research-server.ts` |

**بلا خصم Credits** (حدود استخدام فقط — **تكلفة غير محاسبة**):

| المسار | المزود | الحماية الحالية | الفاتورة |
|---|---|---|---|
| `/api/voice/speak` | ElevenLabs (مدفوع) + Groq Orpheus | Redis 20/ساعة + كاش ذاكرة | ⚠️ صفر — «سياسة TTS pending review» (موثق بالكود) |
| `/api/lecture-transcription/transcribe` | ElevenLabs STT (مدفوع) | IP limit + ميزانية يومية عالمية (Redis) | ⚠️ صفر |
| `/api/ai/image` (الاستوديو) | DALL-E 3 / Flux Pro / Seedream عبر OpenRouter (مدفوع) + Pollinations | premium gate + Redis 3/د + **حصة يومية ذرية من DB** | ⚠️ صفر — حصة عددية فقط |
| `/api/ai/generate`, `/api/magic-assistant/chat`, `/api/lesson-content`, `/api/lectures/[id]/chat` | Groq/OpenRouter | Redis rate limit + تسجيل usage (بلا حجز) | ⚠️ حسب الموديل المُوجه |
| `/api/voice/transcribe` | Groq Whisper (مجاني حاليًا) | Redis 10/د | مجاني الآن — راقب تغير السياسة |

**التوصية:** ربط `/api/ai/image` بالـLedger أولًا (الأغلى، الخطة جاهزة: `MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md`)، ثم TTS/STT، ثم توحيد مسارات `aiRouter` الأربعة الأخيرة على بوابة موحدة. **لم يُنفَّذ أي ربط** — كلها تغيّر سياسة خصم على المستخدمين وتحتاج موافقتك.

---

## 6. الرصيد المعروض — التحقق

- `GET /api/me/credit-status`: يقرأ `SUM(delta)` من `ai_credit_ledger` مباشرة (RLS مالك فقط)، `no-store`، وتعذر القراءة ⇒ 0 (أسوأ حالة، لا أرقام مختلقة).
- `GET /api/ai/usage`: يعلن `degraded: true` صراحة عند تعذر العدّاد — لا يعرض أرقامًا غير موثوقة.
- حدود الداشبورد تُحسب من نفس `ai_credit_ledger` (`reason='ai_reserve'`) — **مصدر واحد** للحدود والرصيد.
- لا Mock ولا Hardcoded في مسارات العرض (تم تتبع كل رقم إلى استعلام).
- فصل العملات: `coin_ledger`/`coin_balance()` للـStore مقابل `ai_credit_ledger` للـAI — لا خلط (تبادل مصحح بـ`db/115-market-money-exchange.sql` بصلاحيات service_role).

---

## 7. العمليات القديمة (649 حجزًا)

لا تعديل بيانات. التصنيف والآلية في `MAGICLY_RECONCILIATION_DESIGN.md`:
- **A — 362** لها دليل استهلاك (usage event/ledger) ⇒ لا استرجاع.
- **B — 287** بلا دليل كافٍ ⇒ B1 (≥30 يومًا) مراجعة بشرية، B2 (48س–30ي) استرجاع آلي بعد موافقتك، B3 (<48س) مؤجل.
- الخطوة التالية عند الموافقة: توليد ملف CSV المراجعة (قراءة فقط) ثم دفعات استرجاع معلنة في ledger بـ`ref_id` مرتبط.

---

## 8. نتائج الفحوص الفعلية (اليوم)

| الفحص | النتيجة |
|---|---|
| `vitest run lib/ai lib/agent app/api` | **1474/1474** ✅ |
| `npx tsc --noEmit` | 0 أخطاء ✅ |
| `eslint` على الملفات المعدلة | نظيف ✅ |
| harness PostgreSQL حقيقي (29 فحصًا) | **29/29** ✅ (من المسار الدائم `scripts/db/`) |
| مطابقة أجسام 167 ↔ اللقطة الحية | تطابق حرفي عدا أسطر الحارس ✅ |
| Overloads على القاعدة الحية | توقيع واحد لكل دالة ✅ |
| صلاحيات الإنتاج الحالية | الثغرة مفتوحة (anon=true) — تُغلق بتطبيق 167 |

## 9. ما لم يُتحقق منه (صراحةً)

1. **التطبيق الفعلي لـ167 على Staging/Production** — كل الإثباتات على PostgreSQL حقيقي محلي يحاكي Supabase؛ فروق بيئة Supabase (إعدادات الأدوار، إضافات على الدوال) تُفحص بـ`db/167-permission-tests.sql` بعد التطبيق.
2. **التزامن تحت ضغط فعلي بين instances** (C1–C7) — خطة جاهزة في `MAGICLY_STAGING_CONCURRENCY_PLAN.md`، لم تُنفَّذ.
3. ضبط `UPSTASH_REDIS_REST_URL/TOKEN` في بيئة الإنتاج — فحص إعدادات Vercel يحتاج موافقة.
4. لم يُختبر استدعاء فعلي لمزود مدفوع (ممنوع في النطاق).

## 10. يحتاج موافقتك المنفصلة

1. **تطبيق `db/167` على Staging** ثم فحوص `db/167-permission-tests.sql` — **أولوية قصوى**: يغلق ثغرتين مفتوحتين حاليًا في الإنتاج (استنزاف الحصص عبر anon + `grant_monthly_credits` لأي authenticated).
2. جولة التزامن C1–C7 على Staging.
3. ربط `/api/ai/image` بالـLedger (خطة جاهزة) + قرار استرجاع خانة الحصة عند فشل المزود.
4. قرار سياسة محاسبة TTS/STT ومسارات `aiRouter` الأربعة.
5. Reconciliation للـ649 (B2 آلي + B1 بشرية).
6. قرار تقليص التجربة المفتوحة (P0-3).
7. أي Commit/Push/Deploy للتغييرات المحلية.

## 11. الحكم النهائي

**هل يمكن الوثوق بأرقام الكريديت؟** نعم للنظام المحاسبي المركزي: الرصيد المعروض = `SUM(delta)` الحقيقي، الحجز ذري مع idempotency مثبت، والحدود من قاعدة البيانات بلا fail-open. **لا** يُعلن الاكتمال قبل: تطبيق 167 (ثغرتان حيتان)، إغلاق مسارات التكلفة غير المحاسبة في §5، وتنفيذ جولة التزامن على Staging.
