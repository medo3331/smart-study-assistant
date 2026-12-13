# MAGICLY — Credit & Usage Integrity Audit
## READ-ONLY — تقرير التدقيق الشامل لنظام الكريديت والاستهلاك

**التاريخ:** 2026-12-05 · **المنهجية:** 6 وكلاء تدقيق متوازين + فحوصات مباشرة على Production (تعريفات RPC عبر `pg_get_functiondef`، `pg_policies`، `pg_indexes`، أرقام حية مجهولة الهوية) — قراءة فقط بالكامل. لم يُعدَّل أي ملف، ولا SQL تغييري، ولا Push/Deploy.

---

## 1. Executive Summary

### الحُكم النهائي المطلوب

> **هل يمكن الوثوق بأرقام الكريديت والاستهلاك في Magicly حاليًا؟**
>
> **الرصيد المعروض: نعم — VERIFIED.** رقم الكريديت المتاح للمستخدم (صفحة الرصيد، الشات، `/api/me/plan-quota`، `/api/me/credit-status`) يُحسب حيًا وبلا كاش من `sum(delta)` في `ai_credit_ledger`، وهو نفسه حساب `ai_credit_balance` RPC حرفيًا. الدفاتر متسقة داخليًا 100% (معادلة التوازن تُغلق بفارق صفري — §3).
>
> **الاستهلاك والحدود: لا — NOT ENFORCED في معظمها.** الأرقام اليومية/الأسبوعية/الشهرية المعروضة إما عدادات لا يغذيها المسار الرئيسي، أو معطلة بتجربة مفتوحة، أو مضخمة 12×، أو شبحية لا يكتبها أحد. والأخطر: **بوابة الرصيد نفسها ميتة** — `reserve_ai_credit` ترجع `success=false` عند نقص الرصيد والكود لا يقرأها، فأي مستخدم رصيده صفر يستخدم كل مسارات AI المحاسَبة مجانًا (§4).

### أرقام حاكمة من Production (قراءة فقط)

| المؤشر | القيمة |
|---|---|
| `ai_credit_ledger` | 1,638 صفًا · رصيد إجمالي +32,404 |
| توزيع reasons | monthly_grant +34,000 (123) · admin_grant +7,078 (93) · ai_reserve −750 (730) · owner_usage −557 (556) · expire −7,486 (54) · ai_refund +99 (81) · exchange +20 (1) |
| حجوزات معلقة (بلا refund وبلا تسوية) | **649 حجزًا = 651 كريدت مخصومة من 22 مستخدمًا** (553 منها أقدم من 30 يومًا) |
| أرصدة سالبة | 0 (من 121 مستخدمًا) |
| `ai_usage_events` | 1,593 حدثًا — **صفر ربط** مع ref_id في الـledger |
| `ai_service_usage_daily` | 8 صفوف فقط (مع سياسة كتابة مفتوحة للعملاء — CRITICAL) |
| `subscription_quotas.messages_monthly` | 0 في كل الصفوف الـ79 (العدّاد الشهري ميت بنيويًا) |

---

## 2. Credit Architecture الحالي

```
المنح: grant_credits (admin/شراء) ─┐
       grant_monthly_credits (cron) ├─→ credit_grants (FEFO: amount/consumed/remaining/expires_at)
       exchange_coins_to_credits  ──┘         │
                                              ▼
الحجز: reserve_ai_credit (SECURITY DEFINER) ─→ ai_credit_ledger(reason=ai_reserve, −amount)
       • قفل coin_wallets FOR UPDATE (نقطة تسلسل)        ▲
       • فحص الرصيد من sum(ledger)                        │ refund_ai_credit (+استعادة FEFO)
       • سقف داخلي مخفي: 10 حجوزات/3h (success=false)     │ (عند فشل المزود — best-effort)
                                                          │
الخصم الفعلي = صف الحجز نفسه (reserve-as-charge) ────────┘
settle_ai_credit + confirm_ai_credit: موجودة في القاعدة، صفر استدعاء في الكود (dead code)
الرصيد = ai_credit_balance = sum(delta) — مصدر وحيد، لا رصيد مخزّن منفصل

نظام موازٍ منفصل: consume_service_quota/ai_service_usage_daily (حدود خدمات يومية)
                  consume_subscription_quota/subscription_quotas (حدود رسائل/رفع/صفحات)
                  coin_wallets/coin_ledger (عملات — مفصولة تمامًا، تبادل خاسر الاتجاهين)
```

**نماذج الحساب الثلاثة المتوازية غير المتقية:** (1) عدد طلبات (quota RPCs) · (2) عدد حجوزات في نافذة منزلقة (rate-limit يعدّ صفوف `ai_reserve` حتى المستردة منها) · (3) وحدات كريديت (`reserve_ai_credit`). لا تلتقي في أي مكان.

---

## 3. Audit A — Credit Source of Truth

| النقطة | النتيجة | الدليل |
|---|---|---|
| مكان الرصيد الحقيقي | **VERIFIED** — `sum(delta)` في `ai_credit_ledger`، لا قيمة مخزنة | `pg_get_functiondef(ai_credit_balance)`: `select coalesce(sum(delta),0) ...` |
| Ledger يسجل كل شيء | **VERIFIED** مع استثناءين موثقين | كل الكتّاب (§2) يكتبون صف ledger |
| استثناء 1: settle جزئي لا يعكس `credit_grants.consumed` | **NOT ENFORCED (كامن)** — الدالة غير مستدعاة | تعريف `settle_ai_credit` |
| استثناء 2: منح `forgive_*` بلا صف `credit_grants` | **PARTIAL** — 548 كريدت في الأرصدة بلا صف منحة (لا تدخل FEFO) | فرق admin_grant (7,078) عن manual+bonus (6,530) |
| الاشتراكي مقابل المشترى | **DISPLAY ONLY** — الفصل موجود في `credit_grants.source` لكن FEFO يستهلك بالأقرب انتهاءً بلا تفضيل مصدر، والعرض رقم واحد مجمع | تعريف `reserve_ai_credit` (ORDER BY expires_at ASC) |
| Rollover | **VERIFIED** — شهري ينتهي نهاية الشهر +3 أيام فقط؛ شراء/تبديل 90 يومًا؛ `expire_old_grants` idempotent (ref فريد لكل تشغيل) | تعريف `grant_monthly_credits`/`expire_old_grants` |
| Pro→Ultra | **VERIFIED** — الرصيد يبقى، المدة المتبقية تهدر بلا pro-rate، العدادات تُصفَّر؛ **PARTIAL**: المنحة الشهرية idempotent على `monthly:<uid>:<YYYY-MM>` ⇒ ترقية وسط الشهر لا تمنح فرق Ultra حتى الشهر القادم | تعريف `admin_activate_subscription` |
| انتهاء الاشتراك | المنح تتوقف صحيحًا (`expires_at > now()` في grant_monthly_credits) — لكن خفض الخطة نفسها معطّل (F-6 في §8) | — |
| Grant→Balance→Usage→Refund→Reconciliation | الحلقة الأخيرة **MISSING**: لا reconciler، لا TTL على الحجوزات، لا ربط ledger↔usage_events | `daily-maintenance` (expire + منح + تنظيف رفع فقط) |

**معادلة التوازن (تُغلق بالضبط — الدفاتر متسقة حسابيًا):**
```
ledger_total 32,404 = منح 41,098 − expire 7,486 − reserves 750 − owner_usage 557 + refunds 99 ✓
grants_ever 40,550 = 41,098 − 548 (forgive ledger-only) ✓
grants_remaining 32,961 − ledger_total 32,404 = 557 = owner_usage (ملاك بلا منح grants) ✓
```
الخلل ليس محاسبيًا بل **تشغيلي**: 649 حجزًا غير قابل للتفريق (ناجح مُحصَّل؟ أم مهجور؟) لأن الخصم الكامل لا يترك أي أثر غير الحجز نفسه، ولا توجد تسوية.

---

## 4. Audit B — Complete AI Cost Registry

### 4.1 الاكتشاف المحوري: بوابة الرصيد ميتة — BYPASS شامل (CRITICAL)

**مؤكد بثلاثة مصادر مستقلة** (تعريف الدالة الحي + قراءة الكود مباشرة + وكيلان):

- **القاعدة:** `reserve_ai_credit` عند نقص الرصيد وعند تجاوز سقف 10 حجوزات/3h **ترجع `success=false` بلا أي exception** (`IF v_ledger_total < p_amount THEN RETURN QUERY SELECT false, false, v_ledger_total`).
- **الكود:** `lib/ai/ai-credit-guard.ts:300` و`app/api/unified-ai/route.ts:705` يقرآن `.error` فقط؛ **`grep success` في الملفين = صفر**. فرع الـ402 (`route.ts:762`) والـ429 مبنيان على رسائل استثناء لا ينتجهما الـRPC أبدًا = **كود ميت**.
- **الأثر:** أي مستخدم غير مالك برصيد 0 — وأي مستخدم تجاوز السقف الخفي — يمر عبر **كل** المسارات المحاسَبة (chat, diagram, slides, exam-plan, generate-plan, lab, ...) بلا خصم وبلا حجب، ضمن حدود rate-limit فقط. السقف الداخلي 10/3h (الذي يخنق المدفوعين نظريًا) غير مطبَّق أيضًا.

> ملاحظة تصحيحية: ادعاء وكيل الجرد بغياب قيد الـidempotency **مرفوض** — الفهرس الفريد الجزئي `ai_credit_ledger_user_reason_ref_unique (user_id, reason, ref_id) WHERE ref_id IS NOT NULL` موجود في `pg_indexes` (فهرس لا constraint، ولهذا لم يظهر في pg_constraint). الـidempotency على مستوى القاعدة سليمة، وفرع 23505 في الـguard حيّ.

### 4.2 جدول الجرد الكامل

Expected = `CREDIT_COSTS` (`lib/ai/credit-pricing.ts`) · Actual = ما يُمرَّر فعليًا للحجز (الافتراضي 1 عند غياب `opts.cost` — `ai-credit-guard.ts:77`). مع ثغرة §4.1: "Actual" يعني *يُخصم إن وُجد رصيد، وإلا مجاني*.

| Tool / Operation | API Route | Expected | Actual | Refund | Status | Evidence |
|---|---|---:|---:|---|---|---|
| Chat stream / غير stream | `/api/ai` | 1 | 1 | نعم | VERIFIED* | `route.ts:265/318`, refund `:285/:367` |
| **مهام الوسائط (image/edit/video)** | `/api/ai` | — | **0 — يرجع قبل guard** | لا | **BYPASS CRITICAL** | `route.ts:146,183-191` قبل `:265/:318` |
| Chat موحّد | `/api/unified-ai` | 1 | 1 (بلا `p_amount`) | نعم ×8 | VERIFIED* | `route.ts:687,705` |
| صورة داخل الشات (مسجّل) | unified-ai | 2 | 2 | نعم | VERIFIED* | `action-runner.ts:155-160` |
| **صورة داخل الشات (زائر)** | unified-ai | 2 | **0 — `credits: undefined`** | لا | **BYPASS CRITICAL** | `route.ts:1513`, `action-runner.ts:186-191` |
| توليد صورة | `/api/ai/image-gen` | 1 | 1 (حتى لو سقط على Pollinations المجاني) | نعم | PARTIAL — بلا `isAnonymous` | `image-gen/route.ts:45-49` |
| استوديو الصور | `/api/ai/image` | (مفاتيح غير مستخدمة) | **0 كريدت** — tier gate فقط (DALL-E $0.04–0.08) | لا | **NOT ENFORCED** | `image/route.ts:41-60` |
| Diagram | `/api/ai/diagram` | 2 | **1** | نعم | MISMATCH | `diagram/route.ts:94-98` بلا cost |
| Diagram داخل agent | unified-ai | 2 | 0 إضافي (مغطى بكريدت الشات) | — | MISMATCH (سعر حسب المسار) | `action-runner.ts:109-134` |
| Web research deep | unified-ai | 2 | 2 (cache-miss فقط) | نعم | VERIFIED* | `web-research-server.ts:203-207` |
| **web_search كأداة agent** | unified-ai | 2 | **0 — Tavily deep بلا guard** | لا | **BYPASS** | `action-runner.ts:97-100` |
| Web search basic | unified-ai | 0 موثّق | 0 | — | BY DESIGN | `credit-pricing.ts:39-45` |
| OCR (ocr.space) | 5 مسارات | — | **0** (rate limit + ميزانية عامة فقط) | — | **NOT ENFORCED** | `extract-text.ts:206` |
| STT voice | `/api/voice/transcribe` | — | **0** (10/دقيقة) | — | **NOT ENFORCED** | `transcribe/route.ts:54` |
| STT محاضرات | lecture-transcription | — | **0** (ميزانية يومية **عامة**؛ deepgram/assemblyai/elevenlabs) | — | **NOT ENFORCED** | `transcription.ts:127-189` |
| TTS ElevenLabs | `/api/voice/speak` | — | **0** — موثّق «NOT deducted yet» | — | NOT ENFORCED (موثّق) | `speak/route.ts:15-17` |
| generate-plan | `/api/generate-plan` | 5 | 5 | نعم ×3 | VERIFIED | `route.ts:53-55` |
| generate-day | `.../generate_day` | 2 | **1** | نعم | MISMATCH | `generate_day/route.ts:35` |
| add-day | `.../add-day` | 2 | 2 | نعم ×2 | VERIFIED | `:25-27` |
| generate-slides | `/api/generate-slides` | 5 | **1** | نعم ×3 | MISMATCH | `:119` بلا cost |
| slides (مستند/محاضرة) | slides-service | 5 | **1** (ref ثابت للأبد — §5-C7) | quota فقط | MISMATCH | `slides-service.ts:182-184` |
| exam-plan | `/api/exam-plan` | 3 | 3 | نعم ×3 | VERIFIED (سعر hardcoded لا getCreditCost) | `route.ts:52` |
| game questions | `/api/generate-game-questions` | 2 | **1** | نعم | MISMATCH | `:28` |
| agents generate | `/api/agents/generate` | 3 | **1** | نعم | MISMATCH | `:36` |
| file generate / file-analysis / image-analysis | `/api/ai/*` | 2 | **1** | نعم | MISMATCH ×3 | `:130-134/:79/:23` |
| notebook-write | `/api/ai/notebook-write` | 1 (ضمني) | 1 | نعم | VERIFIED | `:63-67` |
| lesson-quiz / worship / chat / lectures ask/process | مسارات مختلفة | 1 | 1 | نعم | VERIFIED | — |
| lectures intensive | `.../intensive` | 1 | 1/محاضرة للأبد (ref ثابت) | نعم | PARTIAL | `intensive/route.ts:218` |
| curriculum | `/api/curriculum/*` | 1/10 دروس | مطابق | نعم | VERIFIED | `generate/route.ts:184-188` |
| **lab-run** | `/api/lab/run` | 1 | **1 — على تنفيذ MOCK** (`"MOCK_EXECUTION_OUTPUT"`) | نعم | **OVERCHARGE (MOCK)** | `execution-provider.ts:9,98` |
| lab-hint | `/api/lab/hint` | 1 (محجوز) | 0 موثّق مؤجل | — | BY DESIGN | `hint/route.ts:10` |
| Demo chat | `/api/demo` | — | 0 (Groq — ميزانية عامة + IP) | — | NOT ENFORCED (تصميم تجريبي) | `demo/route.ts:198` |
| **Chat بديل** | `/api/ai/generate` | 1 | **0 — لا guard إطلاقًا** | — | **BYPASS** | `generate/route.ts:29` (rate limit فقط) |

\* VERIFIED = التسعير والـrefund سليمان **شرط وجود رصيد** — مع ثغرة §4.1 يصبح «يُخصم إن أمكن».

### 4.3 إجابات الأسئلة الدقيقة

1. **CREDIT_COSTS هو المصدر الفعلي؟ لا.** 9 عمليات لا تستشيره إطلاقًا وتخصم الافتراضي 1؛ `exam-plan` يكرر سعره hardcoded (3)؛ سجل ثانٍ خامل `lib/ai/pricing-config.ts` (كل المعدلات null، لا كتابة ledger — «phase 4 handles ledger» ولم تصل).
2. **المعروض = المخصوم؟ لا في 9 عمليات** — `/api/ai/costs` يعرض الأسعار الأعلى للمستخدم بينما الخصم 1.
3. **حسب الخطة؟ لا** — التمييز عبر tier gates فقط؛ `image-gen-sd:3` و`image-gen-premium:5` معرّفان وغير مستخدمين.
4. **مسارات بلا guard: 10** (الجدول أعلاه) — أخطرها مهام الوسائط في `/api/ai` (مدفوع حتى للمسجّلين) و`/api/ai/generate`.
5. **مجاني بالخطأ:** الوسائط، صورة الزائر، `/api/ai/generate`. **خصم زائد:** lab-run على mock، وimage-gen 1 حتى على مزود مجاني. **نقص تحصيل:** 8 عمليات.

---

## 5. Audit C — Reservation / Deduction / Refund Integrity

### 5.1 الذرّية والـIdempotency — القاعدة سليمة

| الخاصية | الحالة | الدليل |
|---|---|---|
| قفل التسلسل | **VERIFIED** | `INSERT coin_wallets ON CONFLICT` + `FOR UPDATE` قبل فحص الرصيد والإدخال — طلبان متزامنان يتسلسلان |
| Idempotency (نفس ref_id) | **VERIFIED** | فحص SELECT + فهرس فريد جزئي؛ سباق ⇒ 23505 يعالَجه الـguard كنجاح |
| refund مكرر | **VERIFIED** | `already_refunded` + الفهرس الفريد |
| الرصيد السالب | **VERIFIED (لا يحدث عبر reserve)** — نظريًا فقط عبر `consume_ai_credits` (dead code) ومسار owner (مقصود) | صفر أرصدة سالبة حيًا |
| فشل DB أثناء reserve | **VERIFIED** — معاملة ضمنية واحدة | تعريف الدالة |

### 5.2 جدول حالات الاختبار

| Scenario | Expected | Actual | Evidence | التصنيف |
|---|---|---|---|---|
| نجاح العملية | خصم مرة واحدة + أثر تسوية | الحجز = الخصم؛ **لا أثر تسوية أبدًا** (settle غير مستدعاة، grep=0) | `pg_proc` + grep | PARTIAL |
| فشل المزود | refund مرة واحدة موثوق | refund يُستدعى لكنه best-effort بصمت: `catch {}` فارغ (`route.ts:903`) و`console.error` في الguard — فشل الrefund = خسارة صامتة بلا retry | `route.ts:903` | **BROKEN** |
| Timeout/crash بعد الحجز قبل الrefund | تحرير آلي لاحقًا | الحجز عالق للأبد؛ لا reconciler ولا TTL | 649 حجزًا معلقًا حيًا | **MISSING/CRITICAL** |
| إعادة إرسال الطلب | لا خصم مكرر | `already_existed` + الفهرس الفريد | VERIFIED | VERIFIED |
| طلبان متزامنان (رصيد 1) | واحد فقط ينجح | القفل يمنع التجاوز — لكن الثاني يمر **مجانًا** عبر §4.1 | §4.1 | NOT ENFORCED |
| انقطاع العميل بعد نجاح المزود | خصم عادي | stream يكمل بأمان، الحجز موقوت | VERIFIED | VERIFIED |
| Refund مكرر | الثانية مرفوضة | `already_refunded=true` | VERIFIED | VERIFIED |
| settle بعد refund / العكس | no-op | فحص وجود `ai_refund` (نظريًا — كلاهما dead code) | VERIFIED | VERIFIED |

### 5.3 الخصم الفعلي لا يُسجَّل أبدًا (الجذر البنيوي)

`settle_ai_credit` عند الخصم الكامل يكتب **صفر صفوف** (`if v_release > 0 then insert` فقط). لا توجد reason منفصلة (`ai_settle`/`ai_charge`). النتيجة: **لا يمكن تمييز حجز ناجح مُحصَّل من حجز مهجور** في البيانات — وهذه هي آلية تراكم الـ649 الحجز المعلق (651 كريدت). الدليل الظرفي: حملة تسامح يدوية `forgive_2026-11-04` (19 صفًا، +548 كريدت) — أي أن المشكلة عولجت يدويًا من قبل واستمرت.

وأيضًا: `ai_usage_events.operation_id` (uuid خام) **لا يطابق** `ai_reserve.ref_id` (`ai_req:<uuid>` مختلف) — JOIN يعيد 0 صفوف. سجل الاستخدام وسجل الفوترة منفصلان بلا مفتاح ربط ⇒ أي reconciliation مستقبلي مستحيل من البيانات الحالية.

### 5.4 نتائج إضافية

- **C6:** السقف الداخلي 10/3h يطبَّق على كل غير المالكين (بما فيهم Pro/Ultra المدفوعون) ويَعُدّ الحجوزات المستردة — مع §4.1 هو معطل؛ لو فعُل لكان خنقًا للمدفوعين. **NOT ENFORCED.**
- **C7:** مراجع ثابتة بلا انتهاء: `lecture_intensive:<user>:<lecture>` وslides ref ثابت لكل مصدر — إعادة التوليد بعد شهور مجانية للأبد. **PARTIAL.**
- **C8:** آلية `getCreditCost` تعيد 1 لأي مفتاح غائب — تفسير كل الـMISMATCHات.

---

## 6. Audit D — Daily & Weekly Limits (أولوية قصوى)

### 6.1 جدول الخطط

| Plan | Daily Limit | Weekly Limit | Metric | Enforcement Location | Verified |
|---|---|---|---|---|---|
| **Guest** | 5/24h (sliding) + حدود خدمات Map في الذاكرة | لا يوجد | عدد حجوزات ledger | `checkGuestRateLimit` (rate-limit.ts:372-421) — مشروط بتمرير `isAnonymous` (image-gen لا يمرره) + BYPASS صور الزوار؛ fail-open على خطأ DB | **PARTIAL** |
| **Free/Basic** | رسائل 20/يوم (DB) — فعليًا 30/2h عبر rate-limit؛ رفع 5/10 يوم؛ صفحات بلا حد؛ خدمات 3-10/يوم (كود) | **لا يوجد — MISSING** | عدد طلبات (RPC) + عدد حجوزات (ledger) — نوعان متوازيان | `consume_subscription_quota` (ذرّي، DB) من 7 راوتات فقط — **معطّل بالتجربة المفتوحة حتى 2026-12-21** و**unified-ai لا يستدعيه إطلاقًا** | **PARTIAL / معطل حاليًا** |
| **Pro** | رسائل 100/يوم، رفع 30، image 5، diagram 20 | لا يوجد | عدد طلبات | نفس ما سبق + `SERVICE_REGISTRY.dailyLimits.pro` (كود). تحفظان: entitlement `plan:pro` لا يرقّي rate-limit (يُعامل free في 30/2h — يتطلب `plan:premium`)؛ والسقف الخفي 10/3h يطأن 100/يوم | **PARTIAL** |
| **Ultra** | رسائل 200/يوم، رفع 60، خدمات 1000 (UNLIMITED ثابت كود) | لا يوجد | عدد طلبات | نفس ما سبق | **PARTIAL** |

### 6.2 الاكتشافات الحاكمة

| # | الاكتشاف | التصنيف | الخطورة |
|---|---|---|---|
| D-0 | **التجربة المفتوحة تُبطل كل حدود الاشتراك الآن**: `AI_OPEN_TRIAL_END_DEFAULT = "2026-12-21T00:00:00+02:00"` (`lib/ai/trial.ts:15`)، و`quota-check.ts:107` يرجع `{allowed: true, limit: -1}` طول التجربة، والـrefund معطّل أيضًا (`:225`). لا env override ⇒ نشطة فعلًا | **VERIFIED / NOT ENFORCED** | **CRITICAL** (سياق زمني) |
| D-1 | سقف 10 حجوزات/3h مخفي داخل `reserve_ai_credit` — Backend حقيقي لكن غير معلن ولا يظهر في الداشبورد، ومع §4.1 معطل | VERIFIED | HIGH |
| D-2 | **الحد الشهري ميت بنيويًا**: `consume_subscription_quotas` (النسخة الشهرية) موجودة في Production **بلا أي مستدعي** — `messages_monthly=0` في كل الصفوف الـ79 | **NOT ENFORCED** | HIGH |
| D-3 | مفتاح idempotency الكوتة وهمي: `quota:${userId}:${kind}:${crypto.randomUUID()}` — UUID جديد كل طلب ⇒ retry يستهلك مرتين والـrefund لا يطابق شيئًا (`quota-check.ts:48-50`) | VERIFIED / BROKEN | MEDIUM |
| D-4 | **الحد الأسبوعي غير موجود في أي طبقة** (لا كود ولا أعمدة) | **MISSING** | — |
| D-5 | **unified-ai (المسار الرئيسي للشات) لا يستدعي `checkSubscriptionQuota` إطلاقًا** — حدود الرسائل المعلنة لا تشمل المسار الأكثر استخدامًا | **NOT ENFORCED** | HIGH |
| D-6 | **«حد 20 بحث Basic يومي» وهمي**: `WEB_RESEARCH_BASIC_DAILY_LIMIT=20` يُفحص بعدّاد يقرأ ledger بـ`metadata.agent='web_research_basic'` — **لا كود يكتب هذه القيمة** (حيًا: صفر صفوف basic) والفحص fail-open | **NOT ENFORCED (شبحي)** | HIGH |
| D-7 | توقيت اليوم: كل العدادات UTC متسقة (يوم المستخدم المصري ينتهي 02:00) — عدّادات التبديل تستخدم يوم القاهرة (تضارب تعريف اليوم بين الأنظمة) | VERIFIED / LOW | LOW |
| D-8 | الحدود: رسائل/رفع/صفحات من DB (`subscription_plans`)، الخدمات وrate-limits من الكود (تغييرها يتطلب deploy)؛ الاستهلاك يُحتسب عند الحجز مع refund | VERIFIED | — |
| D-9 | `refund_subscription_quota` لا يعمل عمليًا (مفتاح UUID — D-3)؛ `refund_service_quota` يعمل بلا مفتاح | PARTIAL | MEDIUM |
| D-10 | حدود تُتجاوز بالتزامن؟ RPCs ذرّية (FOR UPDATE/advisory lock) — لكن عدّاد خدمات الزوار Map في الذاكرة مشترك غير ذرّي ويُصفَّر عند restart (`MAX_TRACKED_KEYS=5000`) | PARTIAL | MEDIUM |
| D-11 | مسارات خارج كل العدادات: صور الزوار (BYPASS)، `/api/ai` وسائط (رسائل بلا كريديت)، `/api/ai/image` (خدمة بلا كريديت)، `/api/ai/generate` (لا شيء) | NOT ENFORCED | CRITICAL–HIGH |

---

## 7. Audit E — Dashboard Accuracy

| الرقم المعروض | المصدر | التصنيف |
|---|---|---|
| **Available Credits** (صفحة الرصيد، البروفايل) | `/api/me/plan-quota` → sum(delta) من ledger بعميل الجلسة — حي، no-store، تحديث عند focus وحدث `ai-credits-changed` | **VERIFIED** |
| رصيد الكريدت في الشات | `ai_credit_balance` RPC مباشرة (`route.ts:1694`) | **VERIFIED** |
| **«استهلاك اليوم: X/Y credit»** في الشات | `/api/usage` → `messages_24h`/`messages_daily` — عدّاد رسائل اشتراك **وليس كريديت**، لا يغذّيه المسار الرئيسي (شبه صفر دائمًا) | **DISPLAY ONLY + MISLEADING** |
| **بطاقة «رسائل المساعد»** (الحد) | `plan-quota/route.ts:45-46`: `messages_per_2h × 12` ⇒ free = 240 معروض مقابل 20 مفروض، pro = 1200 مقابل 100 | **BROKEN — تضخيم 12×** |
| **«استخدمت X من Y»** (نفس البطاقة) | تقرأ `subscription_quotas` بعميل الجلسة — الجدول RLS بلا سياسات ⇒ deny-all ⇒ **used = 0 دائمًا** | **BROKEN** |
| Daily/Monthly usage في `/api/usage` | منطق سليم لكنه يعرض عدّادًا لا يغذّيه المسار الرئيسي؛ الشهري ميت بنيويًا (D-2) | PARTIAL |
| **AI Usage card** | `/api/ai/usage` يعدّ صفوف `ai_reserve` في نوافذ 2h/5h/24h — مصدر حقيقي بلا كاش، لكنه نافذة منزلقة لا "يومية" ويحتسب المستردة، ويعرض «غير محدود ✨» لـpremium بينما `plan:pro` يظهر له 30/2h (فجوة entitlement) | VERIFIED / PARTIAL |
| **Subscription vs Purchased** | غير موجود — لا تفريق معروض للمستخدم | **MISSING** |
| **Usage History للمستخدم** | غير موجود (أدمن فقط) | **MISSING** |
| استهلاك الخدمات | `peek_service_quota` RPC — سليم؛ للزائر Map ذاكرة مشتركة | VERIFIED/PARTIAL |
| LowCreditsBanner | `/api/me/credit-status` — حساب نسبة سليم | VERIFIED |
| AiCostBadge | `CREDIT_COSTS` المعلنة — لا تطابق الخصم في 9 عمليات | DISPLAY ONLY |

لا Hardcoded/mock مباشر في مسارات العرض، ولا كاش خادم — لكن ثلاث بطاقات رئيسية تعرض أرقامًا لا تمثل أي إنفورسمنت.

---

## 8. Audit F — Purchases & Subscriptions

| # | النتيجة | التصنيف | الخطورة |
|---|---|---|---|
| F-1 | **لا بوابة دفع ولا webhook إطلاقًا** — دفع يدوي (vodafone_cash/instapay/...) + مراجعة أدمن؛ `payment_reference` نص حر | MISSING (تصميمي) | منخفضة تقنيًا |
| F-2 | إنشاء الطلب: السعر من القاعدة (snapshot) — سليم؛ منع التكرار read-then-insert بلا قيد (سباق تشغيلي فقط) | PARTIAL | LOW |
| F-3 | **منح مزدوج في موافقة الأدمن**: `grant_credits`/`admin_activate_subscription`/`add_coins_grant` تُنفَّذ **قبل** انتقال الحالة الذرّي (`purchase-requests.ts:102/131/154` قبل `:182`)؛ `grant_credits` يولّد `grant_ref` عشوائي ⇒ لا dedup قاعدي. أدمنان أو retry بعد فشل شبكة = **كريدتان ×2 أو تمديد اشتراك كامل**. Coins وحدها محمية (`ref='pr:<id>'` + فهرس فريد) | VERIFIED | **HIGH–CRITICAL** |
| F-4 | **المبلغ لا يرتبط بمدة الاشتراك**: `amount = price_monthly` دائمًا بينما `plan_duration_days` حتى 365 من اختيار المستخدم، بلا validation آلي (ultra سنة = 399 EGP) | PARTIAL | HIGH |
| F-5 | لا رابط idempotent بين activation وpurchase_request (الربط نص حر في note) | PARTIAL | MEDIUM |
| F-6 | **انتهاء الاشتراك غير مفروض**: `consume_subscription_quota` يأخذ آخر entitlement **بلا فلتر expires_at**؛ cron `downgrade-expired` غير مجدول في `vercel.json` ولا يُستدعى من أي مكان؛ **9 entitlements منتهية حيًا ما زالت pro/premium/ultra** (و5 منها في quotas) | **NOT ENFORCED** | **HIGH** |
| F-7 | **لا منح كريدتس عند تفعيل الاشتراك** — المنحة الشهرية فقط أيام 1–3 من الشهر (نافذة cron) ⇒ دافع يوم 15 ينتظر ~16 يومًا بلا رصيد؛ وسقف 5000 مستخدم/تشغيل = منح صامت ناقص عند التجاوز | MISSING/PARTIAL | HIGH |
| F-8 | عدم اتساق فرض الانتهاء: `/api/upload` يقرأ plan بلا فلتر انتهاء (منتهٍ يحصل على 150MB) بينما `credit-status` يفلتر صحيحًا | NOT ENFORCED | MEDIUM |
| F-9 | **الفصل coins/credits كامل — VERIFIED**: شراء coins لا يمنح credits والعكس؛ التبديل خاسر الاتجاهين (10 داخل/8 خارج؛ round-trip يخسر 20%)؛ لا ربح | VERIFIED | — |
| F-9.1 | `add_coins_grant`: daily_cap يُفسَّر **عدد معاملات لا مبالغ** (`count(*) >= cap` مع p_amount ≤ 10,000) | PARTIAL | MEDIUM |
| F-9.2 | TOCTOU في سقف التبديل اليومي (الفحص قبل قفل المحفظة)؛ تعليق idempotency مضلل (`ref` عشوائي)؛ قياس رصيد التبديل يتجاهل انتهاء المنح؛ حرق كسر floor | VERIFIED | LOW |
| F-9.3 | تناقض تسعيري داخلي: 1 credit عبر coins = 1 EGP مقابل 1.5 EGP مباشرة — المسار الرشيد شراء coins ثم تبديل | VERIFIED | LOW (business) |
| F-10 | ترقية Pro→Ultra: الرصيد يبقى، المدة المتبقية تهدر بلا pro-rate، العدادات تُصفَّر | VERIFIED (قرار يجب توثيقه) | LOW |
| F-11 | الإلغاء الإداري `admin_revoke_subscription` ذرّي وصحيح (service_role + FOR UPDATE) | VERIFIED GOOD | — |
| F-12 | فشل الدفع = رفض إداري (لا refund داخلي — لا حاجة بغياب البوابات)؛ `subscription_activations`: 90 صفًا كلها بلا revoked_at رغم 9 منتهية ⇒ إحصاءات الأدمن منتفخة | DISPLAY ONLY | LOW |
| F-13 | RLS المالية: purchase_requests (insert مشروط + لا update)؛ coin_wallets/coin_ledger (لا كتابة عميل)؛ entitlements/credit_grants (قراءة مالك)؛ subscription_activations deny-all | VERIFIED GOOD | — |

**الاستثناء الأمني (من Audit G):** `purchase_requests` يقبل إدخال REST بقيم مالية مزوّرة (`credits:99999, amount:1`) — الـwith_check لا يقيد أعمدة المبلغ، والموافقة الإدارية تمنح قيم الصف دون مطابقة الحزم — الموافقة البشرية خط الدفاع الوحيد. **HIGH.**

---

## 9. Audit G — Security & Abuse Resistance

| # | النتيجة | التصنيف | الخطورة |
|---|---|---|---|
| G-1 | **`ai_service_usage_daily` مفتوحة للكتابة للجميع**: سياسة `ALL=true` لـpublic + grants كاملة (arwdDxtm) لأدوار العملاء ⇒ أي anon يستطيع تصفير حصته، ضخ عدّاد ضحية (DoS)، أو محو سجل الاستهلاك (يفسّر صفوفه الثمانية) | **NOT ENFORCED** | **CRITICAL** (مؤكد من pg_policies/relacl في Production) |
| G-2 | نمط anon-bypass معطوب في 5 RPCs مالية (`reserve/settle/refund_ai_credit`, `consume/refund_service_quota`): الشرط `if auth.uid() IS NOT NULL AND ...` يسمح بكل شيء عندما auth.uid() NULL. **مطيف حاليًا بطبقة ACL فقط** — أي GRANT مستقبلي بلا REVOKE يفتحه فورًا (تصفير رصيد ضحية بحجز ضخم) | PARTIAL (منطق BROKEN) | HIGH |
| G-3 | `grant_monthly_credits` متاحة لـauthenticated بلا فحص هوية — استدعاء ذاتي ممكن (محدود سقف شهري بالـgrant_ref) | MISSING (تحقق) | MEDIUM |
| G-4 | Guest limits قابلة للالتفاف بجلسات anonymous متجددة (الحد بـuser_id فقط، لا IP)؛ `requireUser` لا يفحص `is_anonymous` ولا يمررها | **NOT ENFORCED** | HIGH |
| G-5 | `confirm_ai_credit`/`peek_service_quota` بلا فحص هوية (تسريب معلومات/استطلاع) | MISSING | LOW |
| G-6 | مصدر الهوية: الجلسة فقط في كل المسارات المالية — لا user_id من الجسم/الهيدر | **VERIFIED** | — |
| G-7 | التكلفة لا تُقرأ من العميل؛ ref_id سيرفري (`ai_req:<uuid>`) | **VERIFIED** | — |
| G-8 | REST المباشر على الدفاتر محصّن (RLS SELECT-only مالك / deny-all) — الاستثناء G-1 وحده | **VERIFIED** | — |
| G-9 | service_role خلف `guardAction(requireAdminActor)` + audit logs | VERIFIED | — |

---

## 10. Audit H — Test Coverage

من 18 سيناريو ماليًا: **0 مغطاة بالكامل، 7 جزئية، 11 MISSING** (المصفوفة الكاملة في `MAGICLY_CREDIT_USAGE_TEST_MATRIX.md`).

أخطر ما كشفه: **الاختبارات الموجودة تختبر سلوكًا لا تنتجه الدالة الحية** — الـmocks تصنع `{error: {message: "insufficient credits"}}` (شكل لا ينتجه `reserve_ai_credit` أبدًا، فهي ترجع `success=false`)، و`billing-lifecycle` يوّك `{reserved: true}` (لا يطابق التوقيع `(success, already_existed, balance)`). النتيجة: مسار الـ402/429 الميت (§4.1) «مغطى باختبارات ناجحة» ضد نظام خيالي. كما أن `settle_ai_credit` ومحرك `unified-ai-billing` يُختباران وكأنهما سلطة الفوترة وهما غير مربوطين بالإنتاج.

فجوات كاملة: rate-limit (كل النوافذ)، دورة حياة الاشتراك كاملة، الشراء، الزائر، التزامن، expire_old_grants، التبديل السلوكي، أي Reconciliation.

---

## 11. قائمة الثغرات والفجوات (مرتبة)

### P0 — Critical
| # | الثغرة | الحالة |
|---|---|---|
| P0-1 | **بوابة الرصيد ميتة**: `success=false` من `reserve_ai_credit` مُتجاهَلة في كل مسارات الحجز — رصيد 0 = استخدام مجاني لكل المسارات المحاسَبة؛ فرعا 402/429 كود ميت؛ السقف 10/3h غير مطبَّق | NOT ENFORCED — نشطة |
| P0-2 | زائر بلا جلسة يولد صور OpenRouter مدفوعة بلا بوابة/حد/سجل (unified-ai) | NOT ENFORCED — نشطة |
| P0-3 | فرع الوسائط في `/api/ai` يرجع قبل credit guard (صور/فيديو مدفوعة حتى للمسجّلين) | NOT ENFORCED — نشطة |
| P0-4 | `ai_service_usage_daily` قابلة للكتابة من أي عميل (تصفير/DoS حصص/محو سجل) | NOT ENFORCED — نشطة |
| P0-5 | التجربة المفتوحة تُبطل كل حدود الاشتراك حتى 2026-12-21 (بلا env override) | NOT ENFORCED — نشطة مؤقتًا |
| P0-6 | 649 حجزًا معلقًا (651 كريدت) غير قابل للتفريق أو الاسترجاع الآلي — لا تسوية ولا reconciler ولا ربط usage↔ledger | MISSING — تراكمي |
| P0-7 | منح مزدوج في موافقة الأدمن (grant قبل انتقال الحالة + grant_ref عشوائي) | VERIFIED — HIGH–CRITICAL |

### P1 — High
| # | الثغرة |
|---|---|
| P1-1 | انتهاء الاشتراك غير مفروض (RPC بلا فلتر expires_at + cron غير مجدول + 9 حالات حية) |
| P1-2 | 9 تفاوتات تسعير (نقص تحصيل) معروضة للمستخدم بالسعر الأعلى (diagram 1/2، slides 1/5، agents 1/3، ...) |
| P1-3 | unified-ai (المسار الرئيسي) خارج عدّاد الرسائل تمامًا؛ الحد الشهري بلا مستدعين؛ «20 بحث Basic» عدّاد شبحي |
| P1-4 | refund عند فشل المزود best-effort بصمت (`catch {}`) — خسارة صامتة |
| P1-5 | Guest limits تُدار بجلسات anonymous متجددة (لا IP/captcha) |
| P1-6 | STT/TTS/OCR/demo بلا فوترة، محمية بميزانيات عامة مشتركة |
| P1-7 | الداشبورد: حد مضخم 12×، used ≡ 0 (RLS deny-all على القراءة)، «رصيد اليوم» مضلل، لا Subscription-vs-Purchased ولا History |
| P1-8 | purchase_requests: إدخال REST بقيم مزوّرة + الموافقة تمنح دون مطابقة + المبلغ غير مرتبط بالمدة |
| P1-9 | لا منح كريدتس عند تفعيل الاشتراك (دافع يوم 15 ينتظر الشهر القادم) |

### P2 — Medium
سقف 10/3h خفي يخنق المدفوعين نظريًا · مفتاح idempotency الكوتة UUID وهمي · مراجع ref ثابتة مجانية للأبد · under-grant عند الترقية · `/api/upload` بلا فلتر انتهاء · grant_monthly_credits متاحة ذاتيًا · anon-bypass منطقي في 5 RPCs (مطيف بـACL) · daily_cap عملات يُعدّ معاملات · lab-run يخصم على mock · عدّاد خدمات الزوار Map ذاكرة · فجوة entitlement `plan:basic`/`plan:pro` في rate-limit · تضارب UTC/Cairo في تعريف اليوم.

### P3 — Low
سياسات مكررة على جداول الكوينز · confirm/peek بلا فحص هوية · expire_old_grants لـauthenticated · حرق كسر floor · تناقض تسعير coins↔credits · activations بلا إغلاق عند الانتهاء.

### إيجابيات مثبتة (لا تُكسر أثناء الإصلاح)
الرصيد المعروض = الرصيد الحقيقي (مصدر وحيد، حي، بلا كاش) · الدفاتر متسقة 100% · ذرّية الحجز والقفل والـidempotency القاعدي · لا أرصدة سالبة · refund مكرر مستحيل · RLS على الدفاتر صلبة · الهوية والتكلفة من السيرفر · فصل العملات عن الكريديت كامل وتبديل بلا ربح · الإلغاء الإداري ذرّي.

---

## 12. الإصلاحات المقترحة (بترتيب الأولوية — دون تنفيذ)

| # | الإصلاح | النطاق | الجهد |
|---|---|---|---|
| 1 | **إحياء بوابة الرصيد**: فحص `data[0]?.success === false` ⇒ 402 (نقص رصيد) / 429 (سقف) في `ai-credit-guard.ts` و`unified-ai/route.ts` (تغيير سطرين ×2) + تحديث الاختبارات لتزيّف شكل الدالة الحي | كود | صغير |
| 2 | بوابة الزائر على `/api/unified-ai` + نقل guard قبل فرع الوسائط في `/api/ai` + تمرير `isAnonymous` في كل راوتات `requireUser` | كود | متوسط |
| 3 | migration أمنية: DROP سياسة ALL على `ai_service_usage_daily` + REVOKE/GRANT دقيق + تحصين شرط anon في الدوال الخمس + سحب EXECUTE عن `grant_monthly_credits` من authenticated | SQL | متوسط |
| 4 | إصلاح الموافقة الإدارية: transition (claim) قبل المنح أو `grant_ref` حتمي `pr:<id>` + مطابقة snapshot الحزم عند الموافقة + قيد with_check على أعمدة المبلغ | كود+SQL | متوسط |
| 5 | فرض انتهاء الاشتراك: فلتر `expires_at` في `consume_subscription_quota` + جدولة `downgrade-expired` في vercel.json (مع إصلاح fail-open أصلًا) | SQL+config | صغير |
| 6 | توحيد التسعير: تمرير `getCreditCost(...)` في الـ9 راوتات + حذف hardcoded exam-plan + ربط lab-run بوضع mock (خصم 0 أو إعلان) | كود | صغير |
| 7 | تسوية الحجوزات: استدعاء `settle_ai_credit` عند النجاح (أو reason `ai_settle`) + reconciler في daily-maintenance للحجوزات > 24h بلا refund (تحرير تلقائي أو قائمة مراجعة) + ربط usage_events بالـref | كود+SQL | متوسط |
| 8 | refund موثوق: retry لـrefund_ai_credit بدل `catch {}` + تسجيل الفشل في جدول مراجعة | كود | صغير |
| 9 | إصلاح الداشبورد: حد حقيقي من `subscription_plans` بدل ×12، مصدر used سيرفري، إعادة تسمية «رصيد اليوم»، إضافة Subscription-vs-Purchased | كود | متوسط |
| 10 | قرار تجربة: تقليص/إنهاء `AI_OPEN_TRIAL` أو توثيقها كقرار متعمد قبل Pilot | config | صغير |
| 11 | مفتاح idempotency الكوتة من `X-Request-Id` فعليًا + منح اشتراك فوري عند التفعيل + إغلاق activations المنتهية | كود+SQL | متوسط |

## 13. خطة التنفيذ المقترحة (منفصلة — تنتظر موافقة)

1. **دفعة P0-كودية** (1+2+10): بلا migrations — أكبر أثر مالي بأصغر نطاق، مع تحديث الاختبارات الزائفة.
2. **دفعة SQL أمنية** (3+5): migration واحدة مراجَعة بـRLS وgrants، تُطبَّق على Staging أولًا.
3. **دفعة المحاسبة** (4+7+8): تسوية + موافقة إدارية — تتطلب قرارًا عن الـ649 المعلقة (تحرير تلقائي أم مراجعة يدوية).
4. **دفعة العرض** (9+11+6).
كل دفعة: اختبارات وحدة + مصفوفة `MAGICLY_CREDIT_USAGE_TEST_MATRIX.md` + إعادة تشغيل اختبارات Reconciliation SQL على Staging.

---

## 14. ما لم يُثبت (صراحة)

- لا يمكن إثبات أن الـ651 كريدت المعلقة «خسارة مستخدمين» أم «استهلاك مشروع» — البيانات لا تفرّق (هذا عيب P0-6 نفسه).
- لم يُفحص سجل تشغيل `cron_runs` التاريخي (توافر نافذة المنح الشهرية).
- `GEMINI_API_KEY` و`OPENROUTER_API_KEY` مضبوطان في Production (فحص Vercel) لكن لم تُقَس تكلفة الدولار الفعلية المستهلكة من المزودين (خارج نطاق READ-ONLY — يتطلب لوحات المزودين).
- لم تُنفَّذ أي محاولة استغلال فعلية — كل السيناريوهات تحليل كود + بنية قاعدة.
