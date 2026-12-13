# Magicly Owner Command Center — Phase 0 Audit (Read-only)

التاريخ: فحص شامل للنظام الموجود قبل بناء Owner Command Center.
النطاق: صفحات الأدمن، الصلاحيات، قاعدة البيانات، APIs، التتبع، الاشتراكات، الكريدت.

---

## 1. الخلاصة التنفيذية

النظام **جاهز بنسبة كبيرة** للمرحلة: فيه RBAC كامل، فيه ملف طالب تفصيلي، فيه
إجراءات إدارية (حظر/منح كريدت/تفعيل اشتراك/هدايا/رسائل) وكلها مسجّلة في
Audit Log. الفجوة الحقيقية مش في الصلاحيات ولا الإجراءات — الفجوة في
**البيانات السلوكية**: مفيش last_seen موثوق، مفيش تغطية Events لكل Features،
مفيش DAU/WAU/MAU، وقائمة الطلاب مش بتعرض الصورة ولا الخطة ولا الرصيد.

---

## 2. الصلاحيات (جاهزة — مفيش بناء جديد مطلوب)

- `lib/auth-roles.ts`: `AdminPermissionKey` + `site_admins` table + صلاحيات صريحة لكل دور.
- **Owner منفصل فعلاً**: عبر env allowlist (`OWNER_EMAIL`) → `actor.isOwner`
  (`lib/policy.ts` → `resolveActor`)، والأدمنز من `site_admins` بصلاحيات محدودة.
- كل صفحة بتحمّل نفسها بـ `requireAdminPermission(permission)` — server-side.
- التنقل موحّد في `lib/admin/nav.ts` (28 صفحة) مع فلترة بالصلاحيات.
- **القرار الثابت**: Owner Command Center هيتحكم بـ `isOwner` فقط. الأدمن العادي
  يفضل على الواجهات الموجودة بصلاحيات دوره. ده بيتنفذ بمفتاح صلاحية Owner-only
  (مثلاً `owner.command_center`) مش بباب جديد.

## 3. الوضع الحالي للصفحات (المشكلة: تشرّب)

28 صفحة تحت `/admin/*`، أبرزها:
users, users/[id], users/analytics, subscriptions, subscription-requests,
purchase-requests, payments, plans, grants, models, rewards, economy,
football, store-items, audit-log, files, settings, ai-usage, ai-overview,
ai-costs, ai-telemetry, runtime-errors, announcements, testimonials,
announcement-emails, support, tickets, messaging, analytics, alerts,
community/moderation, db-backup.

**الخطة**: الواجهة الجديدة 3 صفحات (Overview / Students / Admin AI) هتبقى طبقة
توحيد فوق الموجود — الصفحات المتخصصة تفضل موجودة كـ drill-down، ومش بنمسحها
في Phase 1.

## 4. ملف الطالب الحالي (`/admin/users/[id]`)

موجود فعلاً:
- بيانات الحساب: الاسم، الإيميل، MAG code، المرحلة/الصف، تاريخ الإنشاء،
  الحالة (is_banned / banned_at / ban_reason / restriction_until / warning_count).
- استهلاك (`lib/admin/user-consumption.ts`): عدد وحجم الملفات، رسائل AI،
  **رصيد الكريدت = مجموع `ai_credit_ledger.delta`**، الاشتراك النشط من
  `subscription_activations`، الخطة من `entitlements(kind='plan')`، الكوتا.
- رؤى (`lib/admin/user-profile-insights.ts`): المواد، تقدم الدروس، المحاضرات،
  جلسات الامتحانات، عمليات AI (إجمالي/مكتمل/فاشل + آخر 8).
- إجراءات: حظر/فك حظر، إعادة توليد الكود، Moderation Panel.

**مفقود في الملف وقائمته**:
1. **الصورة** — `profiles.avatar_url` موجود في الداتابيز (db/profile-avatar.sql)
   لكنه مش متجلب ولا معروض في قائمة الطلاب ولا في ملف الطالب. إصلاح سطري.
2. **آخر ظهور** — مفيش `last_seen` على profiles. المتاح فقط:
   `auth.users.last_sign_in_at` (عبر admin API) و`user_known_ips.last_seen`
   (آخر IP). مش كفاية لـ DAU/أيام الغياب الموثوقة.
3. **عدد مرات الدخول والجلسات** — غير متاح. أقرب مصدر: `study_day_sessions`
   (وقت مذاكرة حقيقي server-computed بالـheartbeats — ممتاز لكن مقتصر على
   جلسات المذاكرة).
4. **Feature usage لكل طالب** — `ai_usage_events.feature` يغطي الـAI فقط.
5. سجل الاشتراكات كامل (موجود: activeSubscription واحدة فقط — محتاج history).

## 5. مصادر البيانات الموجودة (مبنية فوقها، مش بنكررها)

| المصدر | المحتوى | حالته |
|---|---|---|
| `profiles` | الحساب + الحالة + avatar_url + MAG code | جاهز |
| `ai_credit_ledger` | دفتر الكريدت (delta-based) + RPC منح | جاهز — مصدر الحقيقة |
| `ai_usage_events` | feature/provider/model/status/attempt لكل طلب AI | جاهز — AI فقط |
| `ai_operations` | عمليات AI + الحالة | جاهز |
| `subscription_activations` / `subscription_plans` | تفعيلات الاشتراك | جاهز |
| `entitlements` | الخطة الحالية (kind='plan') | جاهز |
| `admin_audit_log` | actor/action/resource/result (PASS/FAIL/BLOCKED) | جاهز |
| `engagement_events` + `record_engagement_event` RPC | سجل أحداث append-only موثوق (verified_by, rate cap, registry) | **البنية جاهزة والتغطية شبه معدومة** — مستخدم في مسار واحد فقط (exam answers) |
| `study_day_sessions` | وقت المذاكرة الفعلي (heartbeats) | جاهز — نطاق ضيق |
| `user_known_ips` | آخر IP + last_seen | جاهز |
| `user_inbox` / `email_deliveries` / `admin_announcements` | الرسائل والحملات | جاهز |

## 6. الإجراءات الإدارية (معظمها جاهز)

جاهز ومرتبط بالـAudit Log:
- حظر/فك حظر (`users-ban.ts`) ✅
- منح كريدت (`add-credits` route → RPC + `grants-manage`) ✅
- تفعيل اشتراك (`subscription-activate.ts`) ✅
- إدارة الخطط، الهدايا (`rewards-issue`)، الرسائل/الإعلانات (`messaging.ts` →
  user_inbox + email)، طلبات الشراء والدفعات اليدوية ✅

مفقود ويحتاج إضافة (كل واحد يمر على نفس الـguard + audit):
- **خصم كريدت يدوي** (delta سالب بنفس الـRPC).
- **تمديد/إلغاء اشتراك** (Extend = تحديث expires_at مع audit؛ Cancel = revoke).
- **Reset Access** (تعريفه: إعادة توليد كود + إلغاء الجلسات).

## 7. التتبع — أهم فجوة في المشروع

- **Login history / visits / DAU-WAU-MAU**: غير موجودة. الحل المقترح (Phase 2):
  - عمود `profiles.last_seen_at` + `profiles.visit_count` يُحدَّث server-side
    من layout/middleware heartbeat (مرة كل جلسة، مش كل طلب)، أو
  - إدخال أحداث `session_heartbeat` في `engagement_events` (البنية موجودة
    وموثوقة ومصممة بالظبط للغرض ده).
  - **التوصية**: `engagement_events` — مفيش migration على profiles، وinjest
    موثوق جاهز، والاستعلامات (DAU/WAU/MAU/أيام الغياب/رحلة الطالب) كلها
    تتعمل منه بفهارس موجودة (user_id, occurred_at DESC).
- **تغطية Features**: تسجيل event لكل feature رئيسية عند الاستخدام (server-side
  في نفس المسارات الموجودة) — نفس نمط exam-answers.
- **Journey**: ممكن يُشتق من events + subscription_activations + study progress
  بدون جدول جديد.

## 8. المساعد الذكي — فيه سابقة ناجحة في الريبو

`/api/admin/community/security-chat` (C24): دردشة LLM بيدخل في سياقه بيانات
حقيقية (مخالفات، عقوبات، IPs)، guard بصلاحية، timeout، تسجيل كل سؤال في
audit. **نفس النمط بالظبط** للـAdmin AI لكن:
- صلاحية Owner-only.
- أدوات قراءة آمنة (read-only queries معرفة مسبقاً — مش SQL حر من الموديل):
  بحث طالب، إحصائيات نشاط، top/bottom features، قوائم غائبين، حالة اشتراك.
- الموديل مش بيكتب ولا يعدّل — أي إجراء بيقترحه بيفتح على موافقة صريحة
  (زر ينفذ server action موجود أصلاً + audit).
- منع الهلوسة: كل رقم بييجي من نتيجة query فعلية؛ لو مفيش بيانات → "غير متاح".

## 9. خطة التنفيذ المحدَّثة بناءً على الواقع

- **Phase 1 — Owner Command Center** (بدون أي migration):
  1. صفحة `/owner` (Overview) تجمع الأرقام من `overview.ts` + `ai-overview` + analytics الحالية.
  2. Student Directory مع avatar_url + plan + credits + حالة — كلها أعمدة موجودة.
  3. Student Full Profile يطوّر `/admin/users/[id]` (إضافة الصورة، سجل اشتراكات كامل، feature usage من ai_usage_events).
  4. صلاحية `owner.command_center` (owner-only) في auth-roles + nav.
  5. الإجراءات الناقصة: خصم كريدت + extend/cancel subscription (+ audit).
- **Phase 2 — Analytics Intelligence**: أحداث sessions/feature usage عبر
  `engagement_events` (registry + ingest جاهزين)، DAU/WAU/MAU، تحليلات الرجوع
  والغياب، Student Journey.
- **Phase 3 — Admin AI**: بأسلوب security-chat + أدوات read-only + اقتراح
  إجراءات بموافقة صريحة.
- **Phase 4 — Advanced Controls**: تجميع الإجراءات، تنبيهات (alerts موجودة
  جزئياً)، تقارير دورية.

## 10. إجابات أسئلة الفحص المباشرة

- Login history حقيقي؟ ❌ (بديل جزئي: last_sign_in_at + known_ips)
- Sessions/Last Seen؟ ❌ — هيُبنوا في Phase 2 فوق engagement_events
- كل Feature بتسجل events؟ ❌ — AI فقط (ai_usage_events) + exam answers (engagement)
- نقدر نربط الأحداث بالطالب؟ ✅ — كل الجداول عليها user_id
- Aggregated analytics؟ جزئي — overview.ts + analytics pages (أرقام مجمّعة يدوية، مش analytics engine)
- Owner منفصل عن Admin؟ ✅ — isOwner عبر env + site_admins RBAC
- عمليات الاشتراك/الكريدت/الهدايا متصلة بالـAPIs والـLedger؟ ✅ — كلها RPC/ledger-based مع audit
