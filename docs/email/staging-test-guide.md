# دليل اختبار Send Email Hook في Staging

> **نطاق:** Supabase Auth → Send Email Hook → Edge Function (`send-email`) → **Resend (المزود الوحيد — قرار v2)**.
> **لا يُنفَّذ أي شيء هنا على Production.** كل الخطوات على مشروع Staging منفصل.

## ١) المتطلبات (مسؤولية المستخدم)

| المتطلب | التفاصيل |
|---|---|
| مشروع Supabase Staging منفصل | Magiclly-Staging (`dhtzygcsylbetggamppe`) — مربوط محليًا |
| حساب Resend | مفتاح API + نطاق موثّق (`magiclly.com` بحالة `Verified` في لوحة Resend) |
| Domain مُهيَّأ | Site URL + Redirect URLs في لوحة مشروع Staging (`https://<staging-domain>/**`) |

> لا يوجد Brevo في هذه المرحلة إطلاقًا — لا حساب ولا مفتاح ولا ذكر في الأسرار.

## ٢) الخطوات بالترتيب

### ١. قاعدة البيانات
`db/153-email-delivery-events.sql` **منفَّذة بالفعل** على Staging (Phase 2A — تم التحقق).
ثم عند إذنك: `db/156-resend-only-schema.sql` (إسقاط `email_provider_health` وتضييق قيد المزود إلى `resend` — idempotent).

### ٢. الربط والأسرار (محليًا — تم الربط بالفعل)
```bash
npx supabase login                      # تم
npx supabase link --project-ref dhtzygcsylbetggamppe   # تم — Magiclly-Staging

# أنشئ الملف محليًا (لا يُرفع إلى Git):
cat > .env.send-email <<'EOF'
SEND_EMAIL_HOOK_SECRET=v1,whsec_...   # يُولَّد من Dashboard → Authentication → Hooks → Create hook (معطّلًا) → Copy secret
RESEND_API_KEY=...                    # مفتاح Staging منفصل — لا تُعِد استخدام مفتاح الإنتاج
EMAIL_SENDER_ADDRESS=no-reply@magiclly.com   # عنوان موثّق على النطاق
EMAIL_SENDER_NAME=ماجيكلي
EOF

npx supabase secrets set --env-file .env.send-email
rm .env.send-email                      # لا يبقى الملف على القرص
```
تحقق بالأسماء فقط: `npx supabase secrets list`.

### ٣. النشر
```bash
npx supabase functions deploy send-email --no-verify-jwt
```

### ٤. تفعيل الـHook (Dashboard → Authentication → Hooks)
- Hook type: **Send Email** → HTTPS → اختر `send-email`.
- الصق `SEND_EMAIL_HOOK_SECRET` (نفس القيمة في الأسرار — حرفيًا).
- **اتركه مفعّلًا على Staging فقط.** Production يظل معطلًا حتى موافقة صريحة.

## ٣) مصفوفة الاختبار (Staging فقط)

| # | السيناريو | كيف | المتوقع |
|---|---|---|---|
| 1 | تسجيل ناجح عبر Resend | `/register` بإيميل حقيقي | رسالة ≤5s + صف `email_delivery_events` بـ`accepted/resend` |
| 2 | رفض API Key | ضع `RESEND_API_KEY` غلطًا مؤقتًا | `credentials` → 503 + Retry-After → صف `retryable_failed` — ثم أصلح المفتاح |
| 3 | عطل Resend (5xx) | مراقبة السجلات إن حدث، أو مفاتيح معطلة | 503 + Retry-After → إعادة محاولة Supabase الوحيدة |
| 4 | مهلة Resend (غامضة) | لا يمكن تحفيزها بسهولة — راقب `unknown` إن حدثت | **لا إرسال مكرر غير متحكم**: state `unknown` + 503، إعادة محاولة Supabase تُدار بالـlease |
| 5 | حد Resend (429) | حمل صغير يصعب تحفيزه — تجاهل يدويًا | 503 + Retry-After |
| 6 | نداء مكرر (نفس webhook-id) | إعادة إرسال نفس الطلب بـcurl بتوقيع صحيح | رد 200 بدون إرسال جديد (`duplicate_skipped` في اللوج) |
| 7 | تكرار أثناء المعالجة | نفس الطلب خلال الـlease (10s) | 503 + Retry-After — ليس 200 أبدًا |
| 8 | Crash recovery | صف processing بـlease منتهية (محاكاة: تحديث الـlease يدويًا للماضي ثم إعادة النداء) | استحواذ CAS وإعادة إرسال |
| 9 | تأكيد التسجيل | رابط الرسالة ثم الكود 6 أرقام | كلاهما يعمل؛ `/auth/callback` يكمل للـonboarding |
| 10 | استعادة كلمة المرور | «نسيت كلمة المرور» | رابط + كود؛ ثم تعيين كلمة جديدة |
| 11 | Magic Link (MAG ID) | `/login/mag` | كود يصل ويعمل |
| 12 | تغيير البريد (ترقية زائر) | guest ثم ترقية | وضع غير آمن: رسالة واحدة للبريد الجديد؛ وضع آمن: رسالتان (العنوانان بـhash الصحيح لكل منهما) |
| 13 | توكن منتهي/خاطئ | كود غلط عمدًا | رسالة خطأ واضحة، لا معلومات تسريب |
| 14 | قالب عربي | افتراضي | RTL، هوية Magicly، كود + زر — يشمل أنواع الإشعارات |
| 15 | مستلم غير صالح | `@example.invalid` | `permanent_failed` — رد 200 بدون إعادة محاولة |
| 16 | لا تسريب أسرار | `supabase functions logs send-email` | لا token/hash/روابط/مفاتيح في أي سطر |

## ٤) التراجع (Rollback)
Dashboard → Authentication → Hooks → **عطّل** الـhook. يعود الإرسال إلى مزود Supabase الافتراضي فورًا (ثوانٍ). الجداول تبقى بلا ضرر.

## ٥) حدود معروفة (تصريح صريح)
- **at-least-once فقط**: حالة "Resend قبل الرسالة وضاع الرد" قد تنتج رسالة مكررة بعد إعادة محاولة Supabase — غير قابلة للإلغاء عبر مزود خارجي.
- **مزود وحيد = نقطة فشل واحدة**: عطل Resend الكامل يوقف رسائل Auth حتى إعادة محاولة Supabase أو زر «إعادة الإرسال» في الواجهة. إضافة مزود ثانٍ قرار مستقبلي منفصل.
- ميزانية الـHook: 5 ثوانٍ إجمالية شاملة إعادة المحاولة — تسجيل الحالة النهائية inline قبل الرد، والـtelemetry بعده فقط.
- تفعيل الـHook في Production وتغيير إعدادات Auth عن بعد يتطلبان **موافقة صريحة منفصلة**.
