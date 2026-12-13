# Magicly Coding Lab Audit — الوثيقة 4 من 10
## تدقيق مختبر الكود (Audit C — Read-Only)

**النطاق:** `app/api/lab/*`, `components/lab/*`, `lib/lab/*`, `db/164-166`, `tests/phase8-9-migration-security.test.ts`.
**الحكم الإجمالي:** **BLOCKED — المختبر معطّل بالكامل حاليًا، وهو أسوأ من Mock: لا provider مضبوط أصلًا. البنية التحتية المحيطة (أمان/كريدت/تقييم/اختبارات) READY بجودة عالية وتنتظر محوّلًا واحدًا فقط.**

---

## 1. Lab UI — READY كمكون، مغلق داخل الشات

- `components/lab/LabPanel.tsx` (225 سطرًا): محرر + تشغيل + نتائج pass/fail + تلميحات متدرجة (`:37-95`, `:145-225`).
- `CodeEditor.tsx`: محرر نصي فقط — لا eval/Function/child_process (grep سلبي — لا تنفيذ من العميل).
- **نقطة التركيب الوحيدة:** `AgentArtifacts.tsx:501-522` — يُركَّب فقط عند artifact `kind === "lab_open"` (`lib/agent/actions.ts:21,34,361`). لا مسار `/lab` مستقل؛ `app/programming/page.tsx` تسويقية فقط.

## 2. Exercise Registry — PARTIAL

- Schema كامل: `db/164-lab-exercises.sql:18-42` — `domain_id, topic_name, difficulty(1-5 CHECK), language(CHECK python/javascript/java/cpp/c), title, brief, starter_code, test_cases JSONB, hints JSONB, source, version` + فريد `(topic_name, language, difficulty)`.
- Seed: 5 تمارين Loops (Python) بصعوبة 1→3، اختبار مخفي واحد على الأقل، 3 تلميحات، idempotent (`db/165:104`).
- القراءة: `lib/lab/exercises.ts:146-181` بفلاتر allowlist.
- **⚠️ ترويسة الملفين صراحةً: «PROPOSED, NOT APPLIED»** (`db/164:3-5`, `db/165:3`) — وجود الجدولين في قاعدة الإنتاج NEEDS VERIFICATION. إن لم تُطبقا: المختبر كله 404.

## 3. مسار `/api/lab/run` — التدفق الكامل (187 سطرًا)

1. **Validation** (`:46-70`): `requireUser` → burst rate limit → UUID regex → رفض كود فارغ → حد 20KB بالبايت.
2. **السقف اليومي** (`:71-78`): 20 مجاني / 100 مدفوع (`limits.ts:22-26`)، العد عبر `lab_attempts`، **فشل العد يغلق لا يفتح** (`exercises.ts:259`).
3. **Credits reserve** (`:80-84`): `guardAiAccessAndReserve` بسعر سيرفري `lab-run = 1` (`credit-pricing.ts:54`) — العميل لا يرسل cost.
4. **Exercise fetch** (`:87-94`): سيرفر-فقط مع test_cases/hints — فشل ⇒ refund + 404.
5. **Provider** (`:97-103`): `getExecutionProvider()` = `null` في كل البيئات ⇒ **refund + 503 `EXECUTION_NOT_CONFIGURED`** (`execution-provider.ts:122-131`).
6. **Execution + Evaluation** (`:105-133`): حلقة على test_cases (≤20)، تنفيذ مستقل لكل اختبار بstdin خاص، مهلة 5s، `gradeRun` + `mergeGrades`. provider_error ⇒ refund + 502.
7. **Persistence** (`:136-160`): كتابة `lab_attempts` عبر **`createServiceClient()` حصرًا**. فشل ⇒ refund + 500.
8. **Safe response** (`:162-170`): `buildClientRunSummary` — بلا expectedStdout/stdin/تفاصيل المخفي، stdout مقصوص 8000/4000 حرفًا (`grade.ts:196-209`).
9. **Catch-all** (`:172-177`): أي استثناء ⇒ refund + 500.

## 4. Provider Architecture — **MOCK ONLY ولا mock مضبوط**

| Provider | الحالة | الدليل |
|---|---|---|
| Mock | الوحيد الموجود — **لا ينفذ الكود إطلاقًا**: يعيد `stdout: "MOCK_EXECUTION_OUTPUT"` ثابتًا | `execution-provider.ts:62-93` |
| Piston/Judge0/self-hosted | **غير موجود إطلاقًا** — تأجيل موثق «يحتاج موافقة المستخدم» | `:10,112-115,127-129` |
| **`LAB_EXECUTION_PROVIDER` في env** | **صفر ظهور** في كل `.env*` و`vercel.json` | grep سلبي |

**النتيجة العملية:** حتى لو ضُبط `LAB_EXECUTION_PROVIDER=mock`، أي حل صحيح يكتبه الطالب سيرسب (المزود لا يشغّل شيئًا). كل ضغطة «شغّل» اليوم = 503 لطيف + refund.

## 5. Sandbox خارجي — MISSING (بقرار معماري موثق)

لا تكامل، لا مفاتيح env، لا SDK. الواجهة `LabExecutionProvider` (`:32-36`) نظيفة وجاهزة لاستقبال محوّل (~40 سطرًا).

## 6. Test Cases / Evaluation — READY منطقيًا، غير مُشغَّل على كود حقيقي يومًا

- تقييم **حقيقي وليس فحص نصي**: مطابقة `exitCode` + `stdout` بعد تطبيع (CRLF، فراغ ذيلي، أسطر فارغة طرفية؛ حفظ المسافات الداخلية) — `grade.ts:61-75,143-150`.
- يدعم stdin لكل اختبار، expectExitCode مخصص، اختبارات hidden (pass/fail فقط)، سقف 20، حالات timeout/compile/runtime/provider_error.
- **حدود صادقة:** exact-match على stdout — صارم لكنه عادل وموثق؛ قد يكون قاسيًا على المبتدئين (قرار تربوي مطلوب).

## 7. Attempt Persistence — READY تصميمًا

- Schema: `db/164:66-82` + DROP POLICY عمدًا لمنع insert/update من العملاء (`:87-92`) + `REVOKE ALL ... GRANT SELECT` (`:98-101`).
- الكتابة service_role حصرًا (`run/route.ts:143`, `hint/route.ts:92-97`)؛ قراءة الطالب RLS مالك فقط.
- **لا حقل درجات يُقبل من العميل في أي مسار** — النتائج من السيرفر حصرًا.
- تحصين: `tests/phase8-9-migration-security.test.ts:100-133`.

## 8. Credits — READY (idempotent)

- Reserve: `reserve_ai_credit` idempotent على `p_ref_id`؛ entitlement/limits قبل الحجز.
- **Refund في 6 مواضع** (`run/route.ts:93,101,117,131,156,175`) — لا refund مزدوج.
- سياسة موثقة: فشل الطالب نفسه = تشغيل مشروع **بلا refund** (`:12-14`) — صحيح تربويًا وتجاريًا.
- التلميح **مجاني فعليًا** (قوالب مخزنة — `hint/route.ts:7-8`)؛ سعر `lab-hint=1` مخصص لـ LLM fallback مؤجل.

## 9. Rate Limits — READY | Logs — PARTIAL

- Burst: 8/5 دقائق (`limits.ts:27-28`) عبر Redis مركزي + fallback؛ تلميحات 12/5د؛ daily 20/100؛ كود ≤20KB؛ مهلة 5s/ترجمة 10s (إملائية على المزود).
- **Execution Logs:** لا سجل تشخيصي مستقل — `lab_attempts` فقط (بلا stdout/provider) + console.warn واحد. تشخيص أعطال المزود في الإنتاج سيكون أعمى.

## 10. Unit Tests — READY (41/41 ناجحة، شُغلت أثناء التدقيق)

| الملف | العدد | التغطية |
|---|---|---|
| `grade.test.ts` | 17 | تطبيع، حالات الفشل كاملة، توقيع MOCK، حدود الحجم |
| `isolation.test.ts` | 4 | عدم تسريب test cases/hints، الدخول عبر untrustedEnvelope |
| `lab-open-port.test.ts` | 9 | منفذ lab.open، لا تسريب، للمسجل حصرًا |
| `phase8-9-migration-security.test.ts` | 11 | تحصين SQL: REVOKE قبل GRANT، service-only، RLS |

**فجوة:** لا integration/E2E لمسار `/api/lab/run` كاملًا.

## 11. الحكم الصريح وما يلزم قبل الإطلاق الطلابي

**بالترتيب:**
1. **التحقق من تطبيق `db/164` + `db/165`** على القاعدة (ترويستهما تقول NOT APPLIED) — بدونهما المختبر 404.
2. **كتابة محوّل تنفيذ حقيقي** (Piston أو Judge0) في `execution-provider.ts` — نقطة الامتداد جاهزة (~40 سطرًا) — مع موافقة على الخدمة المدفوعة وقرار العزل.
3. **قرار تربوي** بشأن exact-match على stdout.
4. سجل تنفيذ تشغيلي بسيط.
5. ضبط `LAB_EXECUTION_PROVIDER` في البيئة.

**ما يعمل فورًا بلا sandbox:** التلميحات المتدرجة المجانية وعرض التمارين (بشرط تطبيق الميجريشن) — قيمة تعليمية جزئية (قراءة وتفكير بلا تشغيل).

**لا يُعتبر المختبر جاهزًا للاستخدام الطلابي الفعلي قبل إثبات تنفيذ حقيقي معزول + اختبارات أمان.**
