# Magicly Database & Security Audit — الوثيقة 6 من 10
## تدقيق قاعدة البيانات والأمان (Audit G) + الإنتاج والعمليات (Audit H — Read-Only)

**المنهجية:** قراءة كود فقط — **لا اتصال بأي قاعدة بيانات**. كل تصريح «غير مطبق» مبني على ترويسات الملفات والبنية؛ حالة القاعدة الحية NEEDS VERIFICATION صراحةً حيث لم تثبت ترويسة.

---

## القسم الأول — Migrations

### 1. الواقع التنظيمي المهم
- المigrations اليدوية في `db/` — **298 ملفًا**؛ `supabase/migrations/` يحتوي ملفًا واحدًا فقط. **لا يوجد نظام تطبيق آلي**؛ `run-migration.js` لا ينفذ SQL (يطبع التعليمات فقط).
- آخر 10: 157 (أعمدة onboarding حرّة)، 158 (seed مواد)، 159 (منح كوينز الكويز)، 160 (RLS للكويز كاش)، 161 (كاش بحث الويب)، 162 (Phase 5 معرفة)، 163 (مرئيات)، 164 (مختبر)، 165 (seed المختبر)، 166 (أدلة إتقان).

### 2. حالة 161–166 (بالأدلة الحرفية)

| # | الملف | دليل عدم التطبيق |
|---|---|---|
| 161 كاش البحث | `web_search_cache` + RLS deny-all | لا ترويسة صريحة ⇒ **NEEDS VERIFICATION** (غير مباشر: خارج supabase/migrations + لا آلية تطبيق) |
| 162 المعرفة | 5 جداول | **صريح: سطر 4 «PROPOSED, NOT APPLIED. REVIEW BEFORE RUNNING.»** |
| 163 المرئيات | `visual_assets` | **صريح: سطر 17 «لا يُنفَّذ على أي قاعدة حقيقية في هذه الجولة»** |
| 164 المختبر | `lab_exercises` + `lab_attempts` | **صريح: سطر 4 «PROPOSED, NOT APPLIED»** |
| 165 seed | 5 تمارين Loops | **صريح: سطر 4 «PROPOSED, NOT APPLIED»** |
| 166 الأدلة | `skill_evidence` + RPCs | لا ترويسة صريحة ⇒ **NEEDS VERIFICATION** (نفس الدلالات غير المباشرة لـ 161) |

## القسم الثاني — RLS وGrants

### 3. RLS في 160–166 (كلها READY في الملفات)

| الجدول | السياسات | Evidence |
|---|---|---|
| `lesson_quiz_cache` | 4 سياسات ملكية كاملة | `db/160:9-22` |
| `web_search_cache` | **لا سياسات عمدًا (deny-all)** — service_role فقط | `db/161:38-52` |
| `knowledge_*` (5 جداول) | SELECT للإداريين فقط؛ **لا سياسة كتابة لأي دور عميل** | `db/162:171-175,216-259` |
| `visual_assets` | select/insert/delete للمالك؛ **بلا update (immutability)** | `db/163:43-56` |
| `lab_exercises` | SELECT للمسجلين؛ كتابة رفض افتراضي | `db/164:49-52` |
| `lab_attempts` | select_owner فقط؛ **insert/update مُسقطة صراحةً** | `db/164:89-101` |
| `skill_evidence` | owner-read فقط؛ **لا أي سياسة كتابة** | `db/166:70-78` |

### 4. إصلاحا M1/M2 — السطور الدالة (مثبتة)

**M1 — `record_skill_evidence` (db/166):**
```sql
148: revoke all on function ... from public;
154: revoke execute ... from authenticated;
157: revoke execute ... from anon;
158: grant execute ... to service_role;
```
التعليق الموثق (`:149-153`): المنح السابق كان يسمح لأي طالب بتزوير الأدلة (`correct=attempts` + source_id عشوائي).

**M2 — visual_assets (db/163:63-65)، lab_exercises (db/164:59-61)، lab_attempts (db/164:106-108):** `REVOKE ALL FROM anon/authenticated` ثم `GRANT SELECT` (أو select/insert/delete للمرئيات) — بلا update ولا truncate.

### 5. RPC Permissions — **PARTIAL / ثغرة نمطية HIGH**

- 371 سطر `GRANT EXECUTE` مقابل **10 أسطر REVOKE صريحة فقط** في المشروع كله.
- **الاستنتاج الموثق:** Postgres يمنح EXECUTE لـ PUBLIC افتراضيًا عند `CREATE FUNCTION` — أي دالة SECURITY DEFINER بلا revoke صريح تبقى قابلة للاستدعاء من أي دور؛ الوقاية الوحيدة هي فحص الملكية داخل الدالة (موجود في بعضها مثل `ai_credit_balance`).
- **توصية:** جرد شامل للدوال SECURITY DEFINER بلا revoke — **لم يُنجز** (خارج نطاق قراءة هذا التدقيق).

### 6. Service-role usage — READY (بالعينة)

`lib/supabase/admin.ts:116` معلَّم `server-only`. عينة 6 مسارات كتابة: exam-sessions، lesson-quiz، lab/run، knowledge/search، announcements، tickets — **كلها تتحقق من الملكية/الصلاحية قبل الكتابة عبر service client**. المسح الشامل لكل راوت: NEEDS VERIFICATION.

### 7. Storage Policies — READY

`community` (public read + مجلد ملكية)، `lecture-uploads` (private تمامًا + حذف سياسات العملاء + تذاكر موقعة)، `profile-avatar`، `store-assets` — كلها سليمة. **لا bucket للمرئيات** (انظر وثيقة F).

### 8. Credit Ledger — READY (تصميمًا)

- `ai_credit_ledger` + **فهرس جزئي فريد `(user_id, reason, ref_id) WHERE ref_id IS NOT NULL`** (`economy-phase-d.sql:172-174`) = idempotency على مستوى القاعدة.
- `reserve_ai_credit` / `refund_ai_credit` / `settle_ai_credit` كلها idempotent مع منح محدود.
- **قيد موثق ذاتيًا:** الإفراج الجزئي ledger-only ولا يعكس استهلاك `credit_grants` FEFO (`economy-phase-f2-settlement.sql:16-17`).

## القسم الثالث — ثغرات الأمان المكتشفة

| # | الثغرة | الدليل | الخطورة |
|---|---|---|---|
| S1 | **قراءة عامة محتملة لصفحات مستندات الطلاب**: تعارض سياسات الجدول القديم `knowledge_base` بين `db/knowledge-base-rls.sql:8-12` (`USING (true)` — public read شامل anon) و`db/39-knowledge-base-owner-policies.sql:30-56` (owner-scoped) — أي سياسة على الإنتاج NEEDS VERIFICATION | Audit E §2 | **CRITICAL (إن صحّت)** |
| S2 | **Cron fail-open**: `downgrade-expired/route.ts:9-11` — الشرط `if (secret && ...)` يعني أن غياب `CRON_SECRET` يلغي الحماية كليًا (كتابة entitlements عبر service client)؛ بينما `daily-maintenance` يرفض عند غياب السر بتوقيت آمن | `route.ts:9-11` مقابل `lib/cron/daily-maintenance.ts:34-46` | **HIGH** |
| S3 | **Cron غير مسجل**: `downgrade-expired` موجود في الكود وغير موجود في `vercel.json` | `vercel.json` | Medium |
| S4 | **EXECUTE-lt-PUBLIC الافتراضي** لمئات الدوال بلا revoke صريح (فوق) | 371 GRANT / 10 REVOKE | **HIGH** |
| S5 | **`NEXT_PUBLIC_OCR_SPACE_API_KEY`** — مفتاح مكشوف للمتصفح | grep env في `lib/ai` | **HIGH** |
| S6 | **الزوار يولّدون صورًا بلا بوابة كريدت** في الشات الموحد (by design موثق — لكن OpenRouter flux مدفوع) | `unified-ai/route.ts:1509-1513`, `action-runner.ts:186-192` | **HIGH** (تسريب تكلفة) |
| S7 | 6 مسارات حقن side-channel لبيانات عميل في Zone 1 (F5 — تفصيلها في وثيقة الذكاء §9) | — | **HIGH** |
| S8 | schema drift في `knowledge_base` — 7 أعمدة في الإنتاج بلا migration + قيد `kb_source_type_kind_check` غير مثبت في أي ملف SQL | `docs/TECH_DEBT.md:266-293` | Medium–High |

## القسم الرابع — Production & Operations (Audit H)

| البند | الحالة | الأدلة |
|---|---|---|
| النشر | Vercel — `smart-study-assistant` يخدم magiclly.com + www (verified حيًا HTTP 200 بعد الدمج)؛ `.vercel/project.json` المحلي مرتبط بـ **magicly-staging** (انتبه لأي `vercel deploy` يدوي من هذا المجلد) | `vercel domains inspect`, `vercel ls` |
| Crons | 4 مسجلة: daily-maintenance 22:00، streak-reminder 17:00، magic-proactive 07:00، weekly-champions الأحد | `vercel.json` |
| Env vars | موثقة بالأسماء: 20+ مفتاح AI (Groq/Gemini/OpenRouter/NVIDIA/OpenAI/Tavily/AssemblyAI/Deepgram/ElevenLabs/Stability/Replicate/Pollinations/OCR)، Supabase، Upstash Redis، Resend، VAPID، CRON_SECRET، ALERT_EVAL_SECRET، Feature flags (QUOTA_FAIL_OPEN, GATE_STRICT, AI_ALLOW_PAID_MODELS, LAB_EXECUTION_PROVIDER...) | grep `process.env` |
| Monitoring | **لا Sentry/APM** — نظام `admin_alerts` داخلي فقط (`alerts/evaluate/route.ts` ببوابة سر صحيحة ترفض غياب السر ✅) | grep صفر لـ Sentry |
| Rate Limits | Upstash Redis مركزي + fallback (`api-guard.ts:45-80`)؛ حدود AI لكل مهمة/موديل/وكيل/زائر مع fail-open موثق؛ MAG limiter in-memory فقط (موثق نقصه) | `lib/ai/rate-limit.ts` |
| Feature Flags | env-only — لا flags ديناميكية في DB | — |
| **Backup/Recovery** | **NEEDS VERIFICATION** — لا كود ولا توثيق؛ الاعتماد الضمني على نسخ Supabase المدارة (يتطلب تأكيدًا من لوحة Supabase + اختبار استرجاع) | فحص docs/scripts/db |

## الخلاصة

أمان الطبقات الجديدة (160–166) **ممتاز ومثبت نصيًا وباختبارات بنيوية** (RLS صارمة، deny-all للكاش المشترك، service_role مع إثبات ملكية). المخاطر الحقيقية في **القديم والمُشغَّل**: تعارض سياسات `knowledge_base` (S1)، الإفلات الافتراضي لـ EXECUTE على PUBLIC (S4)، fail-open في cron (S2)، مفتاح OCR العام (S5)، وتسريب تكلفة صور الزوار (S6). وأهم بند غير محسوم: **حالة تطبيق 161/166 على القاعدة الحية + سياسة `knowledge_base` الفعلية** — كلاهما يتطلب فحصًا مباشرًا للقاعدة قبل أي اعتماد.
