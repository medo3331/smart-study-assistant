# Magicly — دليل Secrets الـStaging (v2 — Resend-only)

المشروع المستهدف: **Magiclly-Staging** — ref: `dhtzygcsylbetggamppe`

> القرار المعماري v2: **Resend هو المزود الوحيد** — لا Brevo ولا مفتاح له ولا primary/fallback.
> هذا دليل إدخال يدوي فقط. لا تُرفع قيم هنا ولا تُطبع في أي مكان.

---

## ١. جدول الأسرار المطلوبة (أسماء فقط)

| Secret | الغرض | المصدر | حالة التوفر المحلي |
|---|---|---|---|
| `SEND_EMAIL_HOOK_SECRET` | توقيع Standard Webhooks بين Supabase Auth والـEdge Function | يتولّد عند إنشاء الـHook في الـDashboard | غير موجود (يتولّد جديدًا) |
| `RESEND_API_KEY` | المزود الوحيد | لوحة Resend → API Keys | القيم في `.env.local` وملفات Vercel المسحوبة **placeholder** (`[SECRET]`) وليست مفاتيح حقيقية |
| `EMAIL_SENDER_ADDRESS` | عنوان المرسل لرسائل Auth | عنوان موثّق على نطاق `magiclly.com` | غير موجود كمتغير — في الإنتاج يُدار عبر `app_settings.email_sender_address` في قاعدة البيانات |
| `EMAIL_SENDER_NAME` | اسم المرسل (اختياري) | نص حر | غير موجود — الافتراضي «ماجيكلي» مبني في الكود |

## ٢. ملاحظات التوفر المحلي (فحص الأسماء فقط — بلا قيم)

- `.env.local` و`.env.example`: فيهما `RESEND_API_KEY` لكن **بقيمة placeholder** (طول 11، تُبدأ بـ`[SE`) — الاختبار الحي ضد Resend API ردّ `API key is invalid`. أي استدعاء فعلي سيستخدم مفاتيح Vercel الحية، وليس هذه.
- `FEEDBACK_EMAIL_FROM` موجود في `.env.local` لكنه **فارغ/بلا `@`** — لا يصلح عنوان مرسل.
- ملفات `.env.vercel.*` المحلية قديمة (Aug 31) وتحمل نفس الـplaceholder.
- **الخلاصة**: لا يمكن اشتقاق أي قيمة حقيقية من هذا المستودع. كل القيم تأتي منك مباشرة من لوحة Resend/Supabase.

## ٣. هل مفتاح Resend الحالي صالح للاستخدام على Staging؟

**الأفضل: مفتاح Staging منفصل.** الأسباب:
- عزل حدود الـrate limit والإحصاءات بين الإنتاج والاختبار.
- سهولة الإبطال دون التماس إرسال الإنتاج (feedback/إعلانات/الحملات تستخدم مفتاح الإنتاج ولا يجوز تعطيلها).
- النطاق `magiclly.com` موثّق على مستوى الحساب، فيخدم المفتاحين معًا.

**مطلوب منك قبل تفعيل الـHook**:
1. Resend → Domains → تأكد أن `magiclly.com` حالتها `Verified` (وليس Pending). إن كانت Pending فأكمل سجلات DKIM المطلوبة في Hostinger.
2. Resend → API Keys → أنشئ مفتاحًا باسم `magicly-staging` واستخدمه حصريًا في secrets الـStaging.

## ٤. توليد ومطابقة `SEND_EMAIL_HOOK_SECRET` (تنسيق Standard Webhooks)

المفتاح يجب أن يكون **نفس القيمة تمامًا** في مكانين:
1. Supabase Dashboard → Authentication → Hooks → Send Email (حقل السر المعروض).
2. Edge Function secret `SEND_EMAIL_HOOK_SECRET`.

تنسيق Standard Webhooks: `v1,whsec_<base64-of-32-random-bytes>`.

طريقتان متكافئتان:

- **الأسلوب الموصى به**: أنشئ الـHook من الـDashboard أولًا → انسخ السر المعروض (يبدأ `v1,whsec_`) → استخدمه كما هو في الخطوة ٥. الكود يزيل البادئتين `v1,` و`whsec_` تلقائيًا ويفكّ base64 (`supabase/functions/send-email/verify.ts`).
- **بديل**: ولّد السر بنفسك ثم أعلنه في الـDashboard بنفس القيمة:
  ```bash
  openssl rand -base64 32   # خذ الناتج وضَع قبله v1,whsec_
  ```

⚠️ لا تولّد السر ولا تنسخه إلى ملفات المستودع، ولا تلصقه في أي Chat/تذكرة.

## ٥. أين تُدخل كل قيمة وكيف تُرفع (يدويًا من طرفك)

كل الأوامر على المشروع: `dhtzygcsylbetggamppe` فقط.

```bash
# من جذر المستودع (المشروع مربوط بالفعل بهذا الـref):
npx supabase secrets set \
  SEND_EMAIL_HOOK_SECRET='<السر المنسوخ من الـDashboard كما هو>' \
  RESEND_API_KEY='<مفتاح Staging منفصل>' \
  EMAIL_SENDER_ADDRESS='no-reply@magiclly.com' \
  EMAIL_SENDER_NAME='ماجيكلي'
```

- القيم تُلصق في الطرفية فقط — لا تُكتب في أي ملف.
- بعد الرفع تحقق بالأسماء فقط: `npx supabase secrets list` (يعرض الأسماء دون قيم).

## ٦. خطوات ما بعد رفع الأسرار (خارج نطاق هذه المرحلة)

1. `npx supabase db query --file db/156-resend-only-schema.sql --remote` (بإذنك — schema الـResend-only).
2. `npx supabase functions deploy send-email --no-verify-jwt` (على ref الـStaging).
3. تفعيل الـHook من الـDashboard على Staging + لصق نفس السر.
4. مصفوفة اختبار Staging: `docs/email/staging-test-guide.md`.

## ٧. Rollback

- إبطال الـHook من الـDashboard يعيد النظام فورًا لمزود Supabase الافتراضي.
- `npx supabase secrets unset RESEND_API_KEY EMAIL_SENDER_ADDRESS` يعطّل الإرسال (الـHook سيأخذ 503 فيعيد Supabase المحاولة/يفشل بأمان).
- حذف جدول `email_delivery_events` (تعليمة ROLLBACK في `db/153`).
