# Magicly Component Inventory — الوثيقة 2 من 10
## مخزون المكونات مع حالة الجاهزية (Read-Only Audit)

**مقياس الحالة:** READY / PARTIAL / MOCK / BLOCKED / MISSING / NEEDS VERIFICATION. لا READY بلا أدلة.

---

## 1. Experience Layer

| Component | Status | Evidence | Security | Cost | Gap | Recommendation | Priority |
|---|---|---|---|---|---|---|---|
| صفحة الدرس + LessonStudioProvider | READY | `app/lesson/[dayId]/page.tsx`، Provider 955 سطرًا، Context وحيد | فلتر user_id صريح + قفل تسلسلي | — | ملف ضخم؛ `any` typing معلن | تقسيم لـ slices | Medium |
| StudioShell + DockPanel | READY | `StudioShell.tsx:291-323`، keep-mounted tabs، ARIA | — | — | — | — | — |
| StudyToolsDock (13 أداة) | READY | `StudyToolsDock.tsx:41-59,110-148` | استعلام bookmarks بفلتر user_id | توليد «ولّد مرة وخزّن» | حالة اللعب المؤقت تضيع عند التبديل | keep-mounted أو localStorage | Medium |
| UnifiedChat | READY | 1252 سطرًا، 7 مستهلكين | تكلفة من السيرفر فقط | كريدت/طلب | Markdown مباشر بدل MarkdownRenderer | توحيد العرض | Medium |
| NotebookEditor | PARTIAL | `NotebookEditor.tsx` 4,632 سطرًا + `lib/notes` (30 وحدة) قوي | DOMPurify موجود | — | وحيد ضخم غير قابل للصيانة | تفكيك على وحدات lib/notes | Medium |
| Dashboard Workspace (files/chats/lectures) | READY | `app/dashboard/workspace/page.tsx:55,447-487` | فلاتر user_id + RLS | quota snapshot | غير مرتبط بالـ Studio | نقطة تكامل وحيدة تكفي حاليًا | Low |
| File Manager داخل الدرس | PARTIAL | `LearnTab.tsx:193,709,1179-1214` (قراءة فقط) | — | — | لا رفع/حذف من الـ Studio | — | Low |
| Project Manager | **MISSING** | grep شامل صفر نتائج | — | — | الميزة غير موجودة كليًا | جدول projects عند الحاجة | Low |
| Task-scoped AI Sessions | PARTIAL/MISSING | `db/chat.sql:6-12` — لا ربط بالدرس/المهمة | ملكية محادثة سيرفرية | — | جلسات عامة بلا عزل سياقي | عمود day_id | Medium |
| Error Boundaries داخل Studio | **MISSING** | `find app/lesson -name error.tsx` فارغ | — | — | انهيار أداة = سقوط الصفحة كلها | `app/lesson/[dayId]/error.tsx` + boundary حول Dock | **High** |
| اختبارات الـ Studio | **MISSING** | 105 ملفات في tests/ — صفر تغطية للـ studio | — | — | — | اختبارات provider | Medium |
| تجربة الهاتف | READY | `DockPanel.tsx:6-10,34-40` (ملء شاشة `100dvh`)، `StudioTabs.tsx:98-120` | — | — | — | — | — |

## 2. Intelligence Layer

| Component | Status | Evidence | Gap | Priority |
|---|---|---|---|---|
| Understanding Engine (regex + LLM) | READY | `understanding.ts:60-560`، تصعيد مشروط، مهلة 6s، fallback | — | — |
| Intent Classification | READY | `chat-intent.ts:58-170` (4 أنواع) | حواف regex | Low |
| Domain Detection + STEP 3.6.4 | READY | `teaching-domains.ts:247-341,415-462`، ≥2 إشارة، تعادل ⇒ null | بلا تصريفات (مقصود) | Low |
| Adaptive Teaching + F1 | READY | `prompt-architecture.ts:221-226,337-351` + 4 اختبارات F1 | — | — |
| Continuity + wantsContinue (F2/F4) | READY | `understanding.ts:111-114,255-297` | — | — |
| Hint Behavior (شات) | **MISSING** | بحث شامل صفر — موجود فقط في المختبر | السلوك الافتراضي يكشف الحل كاملًا | **High** |
| Code Review Behavior | PARTIAL | `prompt-architecture.ts:131-136` directive فقط | لا معايير/تصنيف خطورة | Medium |
| Tool Selection | PARTIAL | 11 أداة حقيقية `actions.ts:23-33`؛ اختيار داخل prompt فقط (حقن كلي) | لا function-calling؛ تكلفة توكنز ثابتة | Medium |
| Output Verification | PARTIAL | فحص فراغ + validateMagicAction + fence filter | لا تحقق دلالي للردود التعليمية | **High** |
| Model Routing | PARTIAL | `routing.ts:167-240,380-433` + اختبارات | مسار unified-ai يمر دائمًا عبر Groq حتى لموديل NVIDIA (NEEDS VERIFICATION سلوكيًا) | Medium |
| Prompt Injection (F5) | PARTIAL | نواة قوية (envelope + sanitize + Zone 1/2) | 6 مسارات side-channel (lessonPrefix، OCR، page، previousTail، systemInstruction، persona.mode) | **High** |

## 3. Practical Tools / Execution Layer

| Component | Status | Evidence | Gap | Priority |
|---|---|---|---|---|
| Lab UI (LabPanel + CodeEditor) | READY كمكون | `components/lab/LabPanel.tsx` — لكن يُفتح فقط عبر artifact شات | لا مسار `/lab` مستقل | Medium |
| Exercise Registry | PARTIAL | `db/164:18-42` + seed 5 تمارين (`db/165`) — **غير مطبق على قاعدة** | 404 إن لم تُطبق | **High** |
| `/api/lab/run` flow | READY كود / BLOCKED فعليًا | 187 سطرًا، 6 نقاط refund | provider null ⇒ 503 | **High** |
| Execution Provider | **MOCK ONLY** | `execution-provider.ts:62-98` — لا يشغل شيئًا (`MOCK_EXECUTION_OUTPUT`)، ولا mock مضبوط في أي env | لا قيمة تعليمية حتى بmock | **High** |
| External Sandbox (Piston/Judge0) | **MISSING** | تأجيل موثق `execution-provider.ts:10,114` | — | High |
| Evaluation (test cases) | READY منطقيًا | `grade.ts:143-150` — مطابقة exitCode + stdout مطبّع، غير مُشغَّل على كود حقيقي يومًا | exact-match قاسٍ على المبتدئين | Medium |
| Attempt Persistence | READY تصميمًا | service_role حصرًا (`run/route.ts:143`)، DROP POLICY عمدًا | وجود الجدول NEEDS VERIFICATION | High |
| Credits (reserve/refund) | READY | idempotent، 6 نقاط refund، فشل الطالب بلا refund (سياسة موثقة) | — | — |
| Lab Rate Limits | READY | burst 8/5 د + daily 20/100 (`limits.ts`)، فشل العد يغلق | — | — |
| Execution Logs | PARTIAL | `lab_attempts` فقط | لا telemetry تشخيصية | Medium |

## 4. Knowledge & Mastery Layer

| Component | Status | Evidence | Gap | Priority |
|---|---|---|---|---|
| `knowledge_base` (قديم) | PARTIAL | drift 7 أعمدة (`docs/TECH_DEBT.md:266-293` N-011) | تعارض RLS بين ملفين — قراءة عامة محتملة | **High** |
| جداول Phase 5 | تصميم READY / غير مطبق | `db/162:4` «PROPOSED, NOT APPLIED» | — | **High** |
| Approval Workflow | READY تصميمًا | draft→approved + قيد reviewer + سجل تحقق إلزامي (`kb-admin-actions.ts:100-130`) | NEEDS VERIFICATION تطبيقًا | High |
| Source Provenance | READY (جيل 2) | `knowledge_sources` مجردة + versions snapshot | — | — |
| Retrieval | PARTIAL | approved-only موصول في الشات (`route.ts:1152`, `kb-server.ts:65-72`) | **لا RAG متجهي** — match_knowledge بلا مستدعٍ؛ استخراج kb-extraction بلا مستدعٍ | High |
| Deduplication | PARTIAL/MISSING | جيل 2: جزئي (topic_key)؛ جيل 1: معدوم (إعادة رفع = تكرار) | — | High |
| Student Learning Profile | READY أساسيات | `ai_memories` + `user_weaknesses` (فهرس فريد مطبَّع) | الإثراء draft غير منفذ | Medium |
| Skill Evidence + Mastery | READY | M1 مثبت (سحب EXECUTE ثلاثي)، إتقان تراكمي من أدلة أداء فقط | chat_quiz/coding_exercise بلا كاتب | — |
| Data Retention | **MISSING** | تعليقات توثيقية فقط؛ لا cron يلمس المعرفة | — | Medium |
| Ownership | READY | كل مسار الكتابة المفحوص يثبت الملكية قبل service client | مسح شامل NEEDS VERIFICATION | Medium |
| Learning Insights | PARTIAL | `knowledge_use_stats` بلا كاتب؛ عدادات in-memory تفقد عند restart | — | Medium |

## 5. Visual & Simulation Layer

| Component | Status | Evidence | Gap | Priority |
|---|---|---|---|---|
| visual_assets (Phase 7) | PARTIAL | عقد + hash + M2 مختبرة — **لا استدعاء إنتاجي واحد** | عقد بلا تنفيذ | Medium |
| Diagram Rendering (Mermaid) | READY | 8 أنواع، strict + DOMPurify في عارضين | لا parse check سيرفري | Low |
| Interactive Slides («شريحة N») | PARTIAL | `UnifiedChat.tsx:899-918` + توصيل كامل | لا نقر عناصر المخطط | Low |
| Medical 3D / Anatomy | **MISSING** | لا three/babylon في package.json؛ `MedicalTools.tsx` يصرّح بلا محتوى طبي | — | Low |
| Simulation (شبكات/دوائر/فيزياء) | **MISSING** | بحث شامل — لا محرك تعليمي | — | Low–Med |
| Source Attribution | PARTIAL | شرائح نعم؛ مرئيات مولّدة بلا إسناد | disclaimerRequired لا يُمرر فعليًا | Medium |
| Asset Storage | PARTIAL | لا bucket للمرئيات؛ الصور URLs مزود مؤقتة بلا cache | روابط تنتهي = إعادة دفع | Med–High |
| Image Gates + ctx.credits | READY (مع ثغرة) | بوابة الشات مربوطة؛ **الزوار يولدون صورًا بلا بوابة** | تسريب تكلفة | **High** |
| Image Pricing (2 credits) | PARTIAL | مطبق في الشات فقط؛ diagram/image-gen = 1 رغم الثابت الموثق 2 | خلاف مبدأ «السيرفر وحده المرجع» | Medium |

## 6. Database & Operations

| Component | Status | Evidence | Gap | Priority |
|---|---|---|---|---|
| Migrations 162–165 | غير مطبقة (Git فقط) | ترويسات صريحة «NOT APPLIED» | — | **High** |
| Migrations 161/166 | حالة القاعدة NEEDS VERIFICATION | خارج supabase/migrations، لا آلية تطبيق آلي | — | **High** |
| RLS (160-166) | READY | 7 جداول بسياسات صارمة + deny-all للكاش المشترك | الملفات الأقدم غير مفحوصة كليًا | Medium |
| RPC Permissions | PARTIAL | 371 GRANT مقابل 10 REVOKE صريحة | ثغرة EXECUTE-lt-PUBLIC الافتراضي للدوال بلا revoke | **High** |
| Service-role usage | READY (عينة 6) | ملكية قبل كتابة في كل العينات | مسح شامل NEEDS VERIFICATION | Medium |
| Credit Ledger | READY | فهرس جزئي فريد `(user_id,reason,ref_id)` + refund idempotent + settlement جزئي | الإفراج الجزئي لا يعكس grants (موثق ذاتيًا) | Medium |
| Vercel Crons | PARTIAL | 4 crons مسجلة | `downgrade-expired` غير مسجل + **fail-open إذا غاب CRON_SECRET** | **High** |
| Error Monitoring | PARTIAL | admin_alerts داخلي فقط | لا Sentry/APM | Medium |
| Backup/Recovery | **NEEDS VERIFICATION** | لا كود/توثيق | سياسة Supabase PITR غير مؤكدة | **High** |
