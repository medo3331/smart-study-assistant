# MAGICLY — Migration 167 Applied to Production — Application Report

**التاريخ:** 2026-12-06
**المصدر:** `db/167-quota-rpc-ownership-hardening.sql` (النسخة التي اجتازت 29/29 على embedded PostgreSQL)
**الحالة:** ✅ **مطبقة مرة واحدة — كل فحوص الصلاحيات ناجحة**

---

## 1. Preflight (مكتمل قبل التنفيذ — السجل: `.scratch/preflight-167-production.md`)

| الفحص | النتيجة |
|---|---|
| هوية الهدف | Project Ref **`lgaqgkihhmedtdzcgpnc`** — `DATABASE_URL` (pooler `aws-0-eu-west-3`) = `NEXT_PUBLIC_SUPABASE_URL` في `.env.local`؛ دومين الكود `https://magiclly.com` (lib/seo.ts:29) |
| حالة 167 قبل التطبيق | غير مطبقة — آخر إدخال في `supabase_migrations.schema_migrations` هو `20261128035553 messaging_realtime_c13_2`؛ لا migration متعارضة تلامس الدوال الأربع (الأحدث قبلها: db/40) |
| الثغرة قبل التطبيق | حية ومؤكدة: anon EXECUTE=true على consume/refund/peek؛ authenticated EXECUTE=true على grant_monthly_credits؛ anon+authenticated يملكان INSERT/UPDATE/DELETE/TRUNCATE على `ai_service_usage_daily`؛ سياسة `service_all` (ALL, TO public) حية |
| أجسام الدوال | pg_get_functiondef الحي = اللقطة `.scratch/all-defs.sql` حرفيًا للدوال الأربع؛ أجسام 167 تختلف عن الحي **بشرط الملكية فقط** (diff بالأسطر موثق أدناه) |
| `grant_monthly_credits` | الجسم الحي **الكامل** (وليس Stub) — يطابق اللقطة، الفرق الوحيد حارس service_role |
| الأهلية السلوكية | harness `scripts/db/test-quota-167-embedded.cjs` = 29/29 على PostgreSQL حقيقي |

**Diff أجسام 167 مقابل الحي (كل ما تغيّر):**
- `consume_service_quota` / `refund_service_quota`: استبدال شرط `auth.uid() IS NOT NULL AND ...` (الذي يتخطى anon) بشرط `service_role` أو `auth.uid() = p_user_id`.
- `peek_service_quota`: إضافة نفس الفحص + `raise exception 'forbidden'` (كان بلا أي فحص).
- `grant_monthly_credits`: إضافة `RAISE EXCEPTION ... (service_role only)` — لا تغيير آخر في الجسم.

---

## 2. التنفيذ

- طُبّق الملف كاملًا **مرة واحدة** كمعاملة واحدة (BEGIN/COMMIT داخل الملف) — نتيجة: `migration_applied = OK` (`.scratch/apply-167-result.json`).
- لم يُنفَّذ أي SQL آخر، ولم تُعدَّل أرصدة أو اشتراكات أو بيانات مستخدمين، ولم يتغير أي كود أو Environment Variables.

---

## 3. نتائج الفحوص الفعلية على Production (db/167-permission-tests.sql)

### 3.1 EXECUTE على الدوال الأربع — ✅ مطابق للمتوقع

| الدالة | PUBLIC | anon | authenticated | service_role |
|---|---|---|---|---|
| consume_service_quota | false | **false** | true | true |
| refund_service_quota | false | **false** | true | true |
| peek_service_quota | false | **false** | true | true |
| grant_monthly_credits | false | false | **false** | true |

(`public=false` يغلق درس CREATE OR REPLACE الذي يعيد منح PUBLIC افتراضيًا.)

### 3.2 صلاحيات جدول `ai_service_usage_daily` — ✅

- **anon:** لا صفوف إطلاقًا (كانت: كل الصلاحيات بما فيها TRUNCATE).
- **authenticated:** SELECT فقط (سُحبت INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER).
- **service_role:** كامل الصلاحيات (مسار الخدمة سليم).

### 3.3 سياسات RLS — ✅

- `ai_service_usage_daily_owner_select` (SELECT, TO public, `USING (auth.uid() = user_id)`) — الوحيدة الباقية.
- `ai_service_usage_daily_service_all` (ALL, qual=true) — **حُذفت**.
- RLS مفعّل على الجدول (`relrowsecurity = true`).

### 3.4 فحص سلوكي حي (داخل معاملة ROLLBACK كاملة — صفر أثر دائم)

| السيناريو | النتيجة الفعلية |
|---|---|
| anon يستدعي consume_service_quota | ❌ مرفوض: **42501 permission denied for function** — لا يُنفَّذ أصلًا |
| authenticated يستهلك حصته (JWT لمستخدم X) | ✅ `allowed=true, used=1` — المسار الشرعي يعمل |
| authenticated يستدعي لمستخدم آخر (JWT X، p_user_id=Y) | ❌ مرفوض: `consume_service_quota: forbidden` |
| authenticated يستدعي grant_monthly_credits | ❌ مرفوض: **42501 permission denied for function grant_monthly_credits** (فحص نظيف في معاملة مستقلة) |
| service_role: consume ثم peek ثم refund ثم peek | ✅ `used=1 → peek=1 → refund OK → peek=0` — المسار الخادمي والحصة والاسترجاع يعملان |
| service_role يستدعي grant_monthly_credits (مستخدم وهمي) | ✅ EXECUTE مسموح؛ الجسم فشل فقط بـFK (`credit_grants_user_id_fkey`) لأن المستخدم غير موجود — يثبت أن الجسم الكامل يعمل، وidempotency/المنح الفعلي مثبتان في الـharness |
| بقايا الفحص السلوكي | **صفر صفوف** في `ai_service_usage_daily` و`credit_grants` (ROLLBACK كامل) |

---

## 4. نقطة التوقف — الحالة النهائية

**الثغرتان P0 في Production مغلقتان الآن فعليًا:**
1. anon لم يعد قادرًا على استنزاف/تصفير حصص أي مستخدم (سحب EXECUTE + حرمان داخل الجسم — طبقتان).
2. authenticated لم يعد قادرًا على منح Credits لنفسه أو لغيره عبر grant_monthly_credits.
3. العملاء لم يعد لهم أي كتابة مباشرة على عدّادات الحصص اليومية.

**ما لم يُنفَّذ (بحسب القيود):** لا Commit (ملف الـmigration وملفات الفحص ما زالت غير مرصودة في Git)، لا Push/Deploy، لم يُسجَّل 167 في جدول `supabase_migrations` (المشروع يطبق يدويًا — إن أردت إدخال سجل نسخة مستقبلًا فهذا قرار منفصل).

**ملاحظات متبقية:**
- ملف الـmigration لم يُعدَّل بعد التطبيق حتى يبقى مطابقًا لما نُفّذ حرفيًا (رأسه ما زال يقول "لم يُطبَّق" — لا يُصحَّح إلا مع أول Commit).
- ملفات الأدلة المحلية: `.scratch/preflight-167-production.md`، `.scratch/apply-167-result.json`، وسكربتات `.scratch-*.cjs` (غير مرصودة، يمكن حذفها بعد المراجعة).
- الخطوة التالية المنطقية عند موافقتك: جولة تزامن C1–C7 على Staging، ثم تثبيت أسعار TTS/STT/OCR، ثم Reconciliation (B2 آليًا + عينات B1).
