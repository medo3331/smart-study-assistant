# MAGICLY — Credit & Usage Test Matrix
## مصفوفة اختبارات نزاهة الكريديت والاستهلاك

**التاريخ:** 2026-12-05 · **الإطار:** Vitest (كل الاختبارات المالية الحالية على mocks) · **الحالة:** مصفوفة تصميمية — READ-ONLY، لم تُنفَّذ أي اختبار على Production.

**الخلاصة الرقمية:** من 18 سيناريو: 0 مغطاة بالكامل · 7 جزئية · **11 MISSING**. والاختبارات الجزئية الموجودة تختبر أشكال أخطاء **لا تنتجها الدوال الحية** (تزيّف `{error:{message:"insufficient credits"}}` بينما الدالة ترجع `success=false`) ⇒ ثقة زائفة في مسار 402/429 الميت.

---

## 1. مصفوفة السيناريوهات الثمانية عشر

| # | السيناريو | النتيجة المتوقعة | اختبار موجود | التصنيف |
|---|---|---|---|---|
| 1 | رصيد إنشاء الحساب | 0 أو حزمة signup عبر `grant_credits(source='trial')` — صف ledger واحد، بلا تكرار عند إعادة المحاولة | لا شيء | **MISSING (HIGH)** |
| 2 | منح اشتراك (monthly grant) | `grant_monthly_credits` مرة/شهر (idempotent عبر `UNIQUE(grant_ref)`) بقيمة الخطة النشطة فقط | لا شيء سلوكيًا | **MISSING (CRITICAL)** |
| 3 | شراء credits (pack) | موافقة أدمن ⇒ `grant_credits(source='bonus')` + صف ledger + idempotency عند إعادة الموافقة | لا شيء (`lib/store/purchase-requests.ts` بلا اختبارات) | **MISSING (CRITICAL)** |
| 4 | خصم أداة | صف `ai_reserve` بقيمة `CREDIT_COSTS[tool]` الموثقة | جزئي: `phase7-runimage-credit-gate.test.ts:36` (image=2, mock)، `lecture-intensive-guard.test.ts:295`. **لا اختبار يمسك diagram=1 مقابل المعلن 2** | PARTIAL (HIGH) |
| 5 | refund | فشل ⇒ `refund_ai_credit` بنفس ref_id ⇒ صف واحد + استعادة FEFO + لا مكرر | جزئي: `billing-lifecycle.test.ts` (D/L/N — mock شكل `{refunded:true}` لا يطابق التوقيع)، `worship-quiz-chat-route.test.ts:204,220`. لا يفحص حالة ledger الناتجة | PARTIAL (HIGH) |
| 6 | إعادة إرسال الطلب (retry) | نفس ref_id ⇒ `already_existed`؛ 23505 ⇒ يُعامل نجاحًا | الأفضل موجودًا: `ai-credit-guard-idempotency.test.ts:62-135` (عقد refId + 23505) — لكن mock بالكامل | PARTIAL |
| 7 | طلبات متزامنة | قفل `coin_wallets FOR UPDATE` + فهرس فريد ⇒ خصم واحد | **MISSING** — `billing-lifecycle` H تدّعي التزامن وهي طلب واحد تسلسلي | **MISSING (HIGH)** |
| 8 | Daily limit | `consume_subscription_quota` ⇒ 429 fail-closed؛ إعادة ضبط UTC | `quota-check.test.ts` (عقد الغلاف فقط — RPC الحي غير مختبر) | PARTIAL (MEDIUM) |
| 9 | Weekly limit | — | **غير موجود في الكود إطلاقًا** — أي عرض أسبوعي = بلا أساس | NOT ENFORCED / **MISSING** |
| 10 | انتهاء فترة وتجديد الحد | انقضاء النافذة ⇒ عدّاد ينخفض؛ الشهر الجديد ⇒ منحة جديدة | **MISSING** — لا fake timers لأي نافذة | **MISSING (HIGH)** |
| 11 | ترقية اشتراك | حدود أعلى + منحة بقيمة الخطة الأعلى (أو قرار توثيق under-grant) | **MISSING** سلوكيًا (`upsell.test.ts` عرضي فقط) | **MISSING (HIGH)** |
| 12 | انتهاء اشتراك | `expires_at` منقضي ⇒ خطة free + لا منحة مدفوعة | **MISSING** — فلتر الانتهاء غير مختبر (والRPC الحي بلا فلتر أصلًا) | **MISSING (HIGH)** |
| 13 | تجاوز Guest limit | 5/24h ثم 429؛ صورة الزائر ⇒ حجب | **MISSING** — `rate-limit.ts` بلا ملف اختبار؛ guard tests توكّ الزائر دائمًا allowed | **MISSING (CRITICAL)** |
| 14 | فشل مزود AI | صفوف failed + refund كامل + الطلب لا يكسر | الأقوى: `c5-unified-ai-usage.test.ts`، `attempt-accounting.test.ts` (usage فقط) — **مبلغ refund غير مُثبَت**، وفشل الrefund نفسه غير مختبر | PARTIAL/VERIFIED (usage) |
| 15 | Timeout | فشل مسجّل + refund بلا تعليق | **MISSING** — لا AbortController test | **MISSING (MEDIUM)** |
| 16 | اختلاف ledger/dashboard | `Σ delta` = المعروض في كل نقاط العرض | **MISSING** — `upsell.test.ts` على بيانات موكّة؛ `lib/admin/user-consumption.ts` بلا اختبار | **MISSING (CRITICAL)** |
| 17 | جميع مسارات AI المدفوعة | كل مسار عبر guard مسعّر صحيح | جزئي: slides/lecture-intensive/worship/agent-image (mock). **الثغرات الحرجة الثلاث (زائر unified-ai، فرع وسائط /api/ai، image-gen بلا isAnonymous) لم يمسكها أي اختبار** — `phase7:70-76` يوثق الثغرة كـ«سلوك قائم» | PARTIAL (CRITICAL) |
| 18 | تجاوز حدود السيرفر | التلاعب من العميل (cost/ref_id/headers) لا يغيّر الخصم | **MISSING** — لا اختبار يثبت "client never sends cost" | **MISSING (HIGH)** |

**فجوات ملفات كاملة:** `rate-limit.ts` (نوافذ 5/24h، 10/3h، 6/5h، MODEL/AGENT_LIMITS) · `credit-pricing.ts` · دورة حياة الاشتراك (منح/ترقية/انتهاء/تجديد) · `purchase_requests`/`subscription_activations`/`credit_packs` · `expire_old_grants` · التبديل سلوكيًا · أي Reconciliation.

---

## 2. اختبارات Reconciliation الثلاثة (SQL نصي — لم يُنفَّذ على الإنتاج)

### R1 — Displayed Balance = Actual Available

**تعريف:** المعروض (`/api/me/plan-quota`, `/api/me/credit-status`, `ai_credit_balance`) ≡ `Σ(delta)` في `ai_credit_ledger`. في نموذج reserve-as-charge، `Σ(delta)` هو أيضًا المتاح. يُحتسب كل الـreasons. يرصّد: (أ) أرصدة سالبة لغير المالكين = خرق عقد، (ب) حجوزات > 24h بلا refund = قائمة مراجعة (لا يمكن تمييزها عن ناجحة — عيب التصميم نفسه).

```sql
WITH per_user AS (
  SELECT user_id,
         COALESCE(SUM(delta), 0)::int AS ledger_balance,
         COUNT(*) FILTER (WHERE reason = 'owner_usage') AS owner_rows
  FROM public.ai_credit_ledger
  GROUP BY user_id
),
stale_reserves AS (
  SELECT l.user_id, COUNT(*) AS stale_count
  FROM public.ai_credit_ledger l
  WHERE l.reason = 'ai_reserve'
    AND l.created_at < now() - interval '24 hours'
    AND NOT EXISTS (
      SELECT 1 FROM public.ai_credit_ledger r
      WHERE r.user_id = l.user_id AND r.ref_id = l.ref_id AND r.reason = 'ai_refund'
    )
  GROUP BY l.user_id
)
SELECT
  p.user_id,
  p.ledger_balance AS actual_available,
  (SELECT COALESCE(SUM(g.remaining),0) FROM public.credit_grants g
    WHERE g.user_id = p.user_id AND g.expires_at > now()) AS grants_remaining,
  COALESCE(s.stale_count, 0) AS stale_reserves_24h,
  p.owner_rows
FROM per_user p
LEFT JOIN stale_reserves s ON s.user_id = p.user_id
WHERE (p.ledger_balance < 0 AND p.owner_rows = 0)
   OR COALESCE(s.stale_count, 0) > 0;
-- العقد: صفر صفوف. (حاليًا على الإنتاج: صفر سالب، لكن stale_reserves_24h ≈ 649 صفًا عبر 22 مستخدمًا — الفشل متوقع حتى إصلاح P0-6)
```

### R2 — Displayed Daily Usage = Verified Daily Usage

**تعريف:** `VerifiedAttemptDaily` = عدد الحجوزات المميزة بـref_id في يوم UTC؛ `VerifiedChargedDaily` = نفسها ناقص ما لها `ai_refund`. أي عرض يعتمد `ai_service_usage_daily` يُطابق ضده (الجدول شبه فارغ — 8 صفوف — مع وجود استهلاك في الledger = مسار كوتا معطّل).

```sql
WITH reserves AS (
  SELECT user_id, ref_id, MIN(created_at) AS first_at
  FROM public.ai_credit_ledger
  WHERE reason = 'ai_reserve'
    AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc')
  GROUP BY user_id, ref_id
),
verified AS (
  SELECT r.user_id,
         COUNT(*) AS attempt_daily,
         COUNT(*) FILTER (WHERE NOT EXISTS (
           SELECT 1 FROM public.ai_credit_ledger rf
           WHERE rf.user_id = r.user_id AND rf.ref_id = r.ref_id
             AND rf.reason = 'ai_refund'
         )) AS charged_daily
  FROM reserves r GROUP BY r.user_id
),
displayed AS (
  SELECT user_id, COUNT(*) AS displayed_daily
  FROM public.ai_credit_ledger
  WHERE reason = 'ai_reserve'
    AND created_at >= date_trunc('day', now() AT TIME ZONE 'utc')
  GROUP BY user_id
)
SELECT v.user_id, d.displayed_daily, v.attempt_daily, v.charged_daily
FROM verified v JOIN displayed d ON d.user_id = v.user_id
WHERE d.displayed_daily <> v.attempt_daily;
-- العقد: صفر صفوف.
```

### R3 — Displayed Weekly Usage = Verified Weekly Usage

**تعريف:** لا يوجد حد أو عرض أسبوعي في السيرفر (grep شامل: لا `weekly` في `lib/ai`، لا أعمدة weekly في `subscription_quotas`). العقد الحالي: **أي رقم «أسبوعي» معروض = DISPLAY ONLY بلا مصدر سيرفي**. الاختبار توثيقي/عقد مستقبلي.

```sql
WITH reserves AS (
  SELECT user_id, ref_id, MIN(created_at) AS first_at
  FROM public.ai_credit_ledger
  WHERE reason = 'ai_reserve'
    AND created_at >= now() - interval '7 days'
  GROUP BY user_id, ref_id
)
SELECT r.user_id,
       COUNT(*) AS verified_weekly_attempts,
       COUNT(*) FILTER (WHERE NOT EXISTS (
         SELECT 1 FROM public.ai_credit_ledger rf
         WHERE rf.user_id = r.user_id AND rf.ref_id = r.ref_id
           AND rf.reason = 'ai_refund'
       )) AS verified_weekly_charged
FROM reserves r
GROUP BY r.user_id
HAVING COUNT(*) > 200;  -- عتبة شاذة فقط؛ التقرير الكامل بلا HAVING
```

**التشغيل اللاحق (بعد الموافقة):** عبر سكربت القراءة `node .scratch-dbq.cjs "SQL"` أو أي عميل psql — SELECT فقط، على أي بيئة.

---

## 3. أول اختبارين يُكتبان بعد الموافقة على الإصلاح

1. **اختبار شكل الدالة الحي:** mock يرجع `{success:false, already_existed:false, balance:0}` (لا `{error}`) ⇒ المتوقع بعد الإصلاح: 402. وحاليًا يفشل — وهذا هو الاختبار الذي يثبت P0-1.
2. **اختبار rate-limit الزائر الحقيقي:** `checkGuestRateLimit` بعد 5 حجوزات في 24h ⇒ `allowed=false` ⇒ 429 (وليس mock دائمًا allowed).
