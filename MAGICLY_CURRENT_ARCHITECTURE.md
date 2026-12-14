# Magicly Current Architecture — الوثيقة 1 من 10
## المعمارية الحالية الفعلية (Read-Only Audit — Phase 0)

**الإصدار:** 1.0 | **الحالة:** مدققة بالكود | **المنهجية:** كل ادعاء مسند إلى `path:line` من 7 وكلاء تدقيق متوازيين. ما لا يوجد له دليل معلَّم NEEDS VERIFICATION صراحةً.

---

## 1. الأساس التقني

| البند | القيمة | الدليل |
|---|---|---|
| Framework | Next.js App Router (`next ^16.2.10`) + React 19 + Tailwind 4 | `package.json:39-79` |
| البيانات | Supabase (`@supabase/ssr ^0.12.3`, `supabase-js ^2.117.2`) | `lib/supabase/*` |
| الاختبارات | Vitest — 318 ملف اختبار، 4,021 ناجح / 36 skipped | `vitest.config.ts`، آخر تشغيل كامل بعد الدمج |
| الحجم | ~153 صفحة `page.tsx` + **223 مسار API** | `ls app/`، `find app/api -name route.ts` |
| النشر | Vercel — مشروع `smart-study-assistant` يخدم magiclly.com (تحقق حي HTTP 200) | `.vercel/`، `vercel domains inspect` |

## 2. الطبقات الفعلية (كما هي في الكود، لا كما هي مخططة)

### A. Experience Layer (الأقوى — READY)
- **صفحة الدرس:** `app/lesson/[dayId]/page.tsx` (259 سطرًا) → `LessonStudioProvider` (955 سطرًا، Context وحيد) → `StudioShell` (رحلة 5 خطوات keep-mounted) + Dock لوحات 60/40.
- **UnifiedChat** (1252 سطرًا): يعمل في 7 أسطح عبر props (`compact`, `quickPrompts`, `externalPrompt`, `onOpenSlide`, `activeSource`).
- **الأدوات داخل الدرس:** 13 أداة معلنة في `StudyToolsDock.tsx:41-59` + Tutor + VoiceTutor + Slides Explorer + Video.
- **مساحات عمل موازية غير مدمجة:** `/workspace/lesson/[id]` (محاضرات) و`/dashboard/workspace` (files/chats/lectures) — عالمان منفصلان عن `studio`.

### B. Intelligence Layer (READY مع فجوات موثقة)
- **فهم الطبقتين:** regex صفري التكلفة (`fastUnderstand` — `understanding.ts:242-283`) + تصعيد LLM رخيص للرسائل الغامضة فقط (بوابة `shouldEscalateToLlm`، مهلة 6s).
- **Domain Detection:** 10 مجالات، حسم ثلاثي (سيرفر أولًا، رسالة بشروط ≥2 إشارة، تعارض بوزن)، STEP 3.6.4 للربط المحافظ.
- **Adaptive Teaching:** `DOMAIN_DIRECTIVE_FRAME` (إصلاح F1) + تكييف مستوى/استراتيجية/حرارة، مختبرة.
- **فجوات:** لا Hint Behavior في الشات، لا Output Verification دلالي، 6 مسارات حقن side-channel لبيانات عميل في Zone 1 (F5 باقية).

### C. Orchestration Layer (PARTIAL)
- لا Workspace Manager ولا Tool Registry ديناميكي. الأدوات تُحقن كليًا في الـ prompt (`AGENT_ACTION_INSTRUCTIONS`)، والتنفيذ عبر `validateMagicAction` + `runAgentActions` (11 أداة حقيقية — `lib/agent/actions.ts:23-33`).
- `routerSelectAgent` (`lib/unified-ai/router.ts:18-80`) logging فقط — لا يختار شيئًا.

### D. Practical Tools Layer (جزئي جدًا)
- **الموجود فعليًا:** محرر كود + LabPanel (معلّق على provider)، محرر دفاتر كامل (`NotebookEditor` — وحش 4,632 سطرًا)، Mermaid (8 أنواع)، بناء ملفات PDF/Word/Excel/PPTX، عارض شرائح.
- **غير موجود إطلاقًا (MISSING):** تنفيذ كود حقيقي (لا Piston/Judge0 — تأجيل موثق)، محاكاة (شبكات/دوائر/فيزياء)، تشريح/3D، Equation Workspace، CAD.

### E. Execution Layer (BLOCKED)
- `/api/lab/run` كامل الأركان (validation → limits → credits reserve/refund → evaluation → persistence) لكن `getExecutionProvider()` يعيد `null` في كل البيئات — **كل تشغيل = 503 + refund**.
- التمييز Real vs Simulation: غير موجود عمليًا — لا يوجد أيٌّ منهما.

### F. Data & Knowledge Layer (ثنائية الجيل — أخطر منطقة)
- **جيلان متوازيان:** `knowledge_base` المتجهي القديم (يخزّن فعليًا صفحات مستندات الطلاب، فيه schema drift بـ 7 أعمدة غير موثقة + تعارض سياسات RLS بين ملفين) مقابل جداول Phase 5 (`knowledge_items` + مصادر + إصدارات + تحقق + stats — تصميم ممتاز، **غير مطبق على أي قاعدة**).
- **فصل الذاكرة الثلاثي منفذ فعليًا:** `ai_memories` (طالب) / `knowledge_*` (مشتركة) / `knowledge_use_stats` (مجمعة بلا هوية) — لكن use_stats بلا كاتب، والعدادات الفعلية in-memory.
- **Skill Evidence:** `skill_evidence` append-only + إصلاحا M1/M2 مثبتان بالكود والاختبارات — الإتقان من الأداء فقط، «فهمت» مستثناة صراحةً.

## 3. تدفق الطلب الرئيسي (شات موحّد)

```
UnifiedChat (client)
  → POST /api/unified-ai (maxDuration 60)
    → requireUser / anonymous-guest path
    → model access policy + entitlement (403 قبل أي حجز)
    → understanding (regex → LLM تصعيد اختياري)
    → detectDomain (سيرفر: درس → مادة → رسالة)
    → selectStrategy + temperatureForStrategy
    → assemblePromptV2 (Zone 1 تعليمات موثوقة / Zone 2 dataBlocks داخل untrustedEnvelope / lateDataBlocks)
    → reserve_ai_credit (idempotent)
    → Groq HTTP مباشر (stream/NDJSON) + fallback chain
    → agent loop (validate → execute → grounding جولة ≤2)
    → confirm/refund + usage accounting
```

## 4. الديون المعمارية العشر (من Audit A §6)

1. مكدسان AI متوازيان: `lib/ai` (routing + health + pricing) مقابل `lib/unified-ai` (راوتر keywords + Groq fetch مباشر + تسعير مبسط).
2. **5 مسارات دردشة حية**: `/api/chat`, `/api/unified-ai`, `/api/magic-assistant/chat`, `/api/agents/generate`, `/api/ai`.
3. 3 راوترات بأسماء متشابهة ودلالات مختلفة.
4. نظاما تذاكر كاملان متوازيان.
5. 5 راوتات أهداف مراحل متطابقة البنية.
6. 4 أسطح «مساحة عمل» متداخلة المفاهيم.
7. مكوّنات مزدوجة (Navbar، PersonaPicker، Markdown).
8. ملفات شاذة: 3× `route.ts.quota_marked` + مجلد فارغ `lib/magicly-ai/`.
9. نمطا وصول لـ Groq (SDK مقابل fetch يدوي).
10. `drizzle-orm`+`pg` في مشروع Supabase (راوتات التذاكر فقط) — NEEDS VERIFICATION.

## 5. الخلاصة التنفيذية

المنصة **بنية حقيقية وليست هيكلًا شكليًا**: استدلال AI فعلي، فوترة reserve/refund idempotent مختبرة، 4,021 اختبارًا ناجحًا، صفحة درس موحدة ناضجة، وأمان prompt بنية مركزية قوية. لكن **طبقة التنفيذ العملي (Real Execution/Simulation) غير موجودة إطلاقًا**، وقاعدة المعرفة مشقوقة بين جيلين مع أخطر ثغرة محتملة (قراءة عامة محتملة لصفحات مستندات الطلاب — NEEDS VERIFICATION فوري)، والمكدسان AI المتوازيان هما أكبر دين سيتضخم مع كل phase قادمة.
