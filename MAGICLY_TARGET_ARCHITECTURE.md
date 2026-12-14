# Magicly Target Architecture — الوثيقة 9 من 10
## المعمارية المستهدفة (مبنية على الواقع المدقق، لا على الرغبات)

**المبدأ الحاكم:** نبني على الموجود المؤكد (وثيقتا 1-2)، نصل ما هو مكسور (وثيقة 8)، ولا نعيد بناء ما يعمل.

---

## 1. الطبقات المستهدفة — ورathing كل طبقة إلى الواقع

### A. Experience Layer — إعادة استخدام + توحيد
**الموجود:** Studio موحد داخل الدرس + UnifiedChat في 7 أسطح + 13 أداة.
**الهدف:** Workspace موحد على مستوى المنتج حيث تظهر الأدوات حسب التخصص والمهمة.
**القرارات:**
- `LessonStudioProvider` + `StudioShell` + `DockPanel` هي أساس التجربة (READY — لا إعادة بناء).
- نقطة التكامل مع `/workspace/lesson/[id]` و`/dashboard/workspace`: توحيد عرض الملفات والمحادثات عبر مصدر واحد (`/api/files`) — موجود بالفعل.
- إضافة Error Boundaries على مستوى كل لوحة أدوات (فجوة G8).
- `UnifiedChat (compact)` يبقى السطح التعليمي الموحد داخل أي workspace.

### B. Intent & Intelligence Layer — إعادة استخدام + إكمال
**الموجود (READY):** فهم طبقتين، domain detection محافظ، adaptive teaching مختبر، continuity، استراتيجيات وحرارة.
**الفجوات المطلوب سدها:** Hint Behavior في الشات (G10)، Output Verification (G11)، إغلاق F5 (G5).
**القرارات:**
- الفهم يبقى regex-first + تصعيد LLM مشروط — النمط الحالي صحيح اقتصاديًا.
- Tool Selection يتطور من الحقن الكلي إلى **Tool Registry بعقد موحد** (انظر §2) — التدريجي: حقن شرطي حسب نية الطالب أولًا، ثم اختيار ديناميكي لاحقًا.
- عدم إدخال function-calling قبل إثبات الحاجة — الحقن الموجه أرخص وأسهل اختبارًا.

### C. Workspace Orchestration Layer — البناء الجديد الوحيد الجوهري
**الموجود:** لا شيء بمعنى الطبقة (الأقرب: `lib/agent/action-runner.ts` + ports).
**الهدف:** Workspace Manager + Tool Registry + Task Manager + Assessment Dispatcher + Event Manager.
**القرارات:**
- **التوسعة من `MAGIC_ACTION_TOOLS` لا من الصفر:** 11 أداة حقيقية بعقد validate/execute موجود (`actions.ts:23-33,244-450`) — Registry الجديد يعمم هذا النمط: tool_id, execution_type, permissions, schemas, limits, credit_cost, security_level.
- `routerSelectAgent` يُدمج في الـ Registry كقياس، لا كمُوجِّه.
- Tool Registry يستهلك `CREDIT_COSTS` كمصدر وحيد للسعر — إغلاق فجوة التفاوت (G17).
- كل أداة قابلة للتعطيل المستقل دون تأثير البقية (نمط `getExecutionProvider` الحالي: غياب الإعداد = 503 لطيف + refund — صحيح ويُعمم).

### D. Practical Tools Layer — نمو تدريجي فوق الموجود
**الموجود:** LabPanel + CodeEditor + NotebookEditor (يحتاج تفكيكًا) + Mermaid + file/slide generators.
**القرارات:**
- الأداة الأولى للتوسعة: **Math Workspace** (Equation + Plotter) — لا يتطلب sandbox، يستخدم مكتبات محلية، أرخص تخصص جديد.
- محرر الدفاتر يُفكك على وحدات `lib/notes` الموجودة (30 وحدة) قبل أي إضافة.
- تخصصات الطب/الهندسة/المحاكاة: بعد المعمل الحقيقي فقط — كل واحد Tool Entry جديد في الـ Registry.

### E. Execution & Simulation Layer — أكبر فجوة وأوضحها
**القرارات:**
- **Real Execution:** محوّل Piston أو Judge0 داخل `LabExecutionProvider` (الواجهة جاهزة ~40 سطرًا) + قرار عزل وميزانية + `LAB_EXECUTION_PROVIDER` env. لا تنفيذ على Next.js server — مبدأ قائم أصلاً في الكود.
- **Simulation:** كل محاكاة تُعلن `execution_type: SIMULATION` في الـ Registry وتُعرض بشارة صريحة — القاعدة الأخلاقية «لا محاكاة تُقدَّم كتنفيذ حقيقي» تُفرض في عقد الأداة نفسه.
- Output Verification يبدأ هنا: تنفيذ حقيقي = التقييم من test cases، لا من ادعاء النموذج.

### F. Data & Knowledge Layer — حسم الجيلين
**القرارات:**
- **الجيل 2 (Phase 5) هو المستقبل** — تطبيق 162 + ربط kb-extraction وuse_stats.
- **الجيل 1 (`knowledge_base`) يُقلص لدوره الفعلي**: مخزن صفحات مستندات الطالب — مع حسم سياسة RLS (G2) وdedup (G14) وdrift (S8) فورًا.
- فصل الذاكرة الثلاثي قائم فعليًا (`ai_memories` / `knowledge_*` / `use_stats`) — يُحترم ويُوثق، ولا تخزين تلقائي لمحتوى غير متحقق منه.
- الإتقان من الأداء فقط (`skill_evidence`) — لا تغيير؛ الأنواع المعلقة (chat_quiz, coding_exercise) تُفعَّل عند توفر مصادرها.

## 2. Tool Registry — العقد الموحد (تطبيق توصية الخطة على نمط قائم)

```ts
type ToolEntry = {
  toolId: string;                    // "code_run" | "diagram" | "math_plot" | ...
  category: string;                  // programming | math | medicine | ...
  supportedDomains: string[];        // من teaching-domains.ts الحالي
  supportedTasks: TaskHint[];        // من understanding.ts الحالي
  executionType: "REAL_EXECUTION" | "SIMULATION" | "INTERACTIVE_VISUALIZATION"
               | "DOCUMENT_PROCESSING" | "AI_ASSISTED" | "HYBRID";
  requiredPermissions: string[];     // auth | premium | admin
  inputSchema: ZodSchema;            // بدل validate يدوي لكل أداة
  outputSchema: ZodSchema;
  resourceLimits?: { timeoutMs, maxPayloadKB, ... };
  creditCost: keyof typeof CREDIT_COSTS;  // مصدر وحيد
  availability: () => boolean;       // نمط getExecutionProvider
  securityLevel: "trusted" | "sandboxed" | "client_visual";
};
```
**الانتقال:** كل أداة من الـ 11 تهاجر تدريجيًا لعملة العقد هذا؛ الأدوات الجديدة لا تُكتب إلا به.

## 3. تدفق الطالب المستهدف (كما سيعمل بعد التنفيذ)

```
طالب: «عايز أتعلم C++ عمليًا»
  → Understanding: taskHint=teaching, domain=programming
  → Registry: أداة code_run (REAL_EXECUTION, sandboxed, lab-run=1 credit)
  → LabPanel يفتح داخل الـ Studio (artifact lab_open — موجود)
  → الطالب يكتب → /api/lab/run → sandbox حقيقي → gradeRun → lab_attempts
  → skill_evidence (coding_exercise) → refresh_user_skill_mastery
  → Progress Panel يقرأ الإتقان التراكمي — من أدلة أداء فقط
```

## 4. ما نرفضه صراحة

- إعادة بناء Studio أو UnifiedChat أو نظام Credits.
- تنفيذ كود على خادم Next.js.
- وظائف تعلن إتقانًا من المشاهدة أو تنفيذًا من ادعاء النموذج.
- Tool Registry يقرأ الأسعار من العميل.
- تخزين محادثات الطلاب كمعرفة معتمدة دون سير اعتماد.
- Prompt جديد موازٍ خامس — أي مسار دردشة جديد يُبنى فوق unified-ai فقط.
