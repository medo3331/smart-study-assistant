# Magicly Learning Studio — التصميم المعماري التفصيلي لصفحة الدرس

> **الحالة:** تصميم فقط — مفيش أي تعديل كود. المخرَج companion: `docs/LESSON_STUDIO_P1_CHECKLIST.md`.
> **الأساس:** `LESSON_PAGE_PHASE1_AUDIT.md` + قراءة الكود الفعلي على الفرع ده.
> ⚠️ **ملاحظة حرجة قبل أي حاجة:** التدقيق اتكتب قبل تنفيذ جزء من أطواره. الوضع الفعلي على الكود دلوقتي:
>
> | بند من التدقيق | الحالة الفعلية على الكود |
> |---|---|
> | Phase 1.1 (شكل + LessonChrome) | ✅ **منفّذ** — `app/lesson/[dayId]/components/` موجود بالكامل |
> | G4 (شات مش عارف الدرس) | ✅ **متصلّح** — `lib/magicly-ai.ts:54-76` `shortText()` بيقرا object الدرس |
> | G5 (شاتّين + prompt ميت) | ✅ **متصلّح** — شات «سؤال وجواب» الداخلي اتشال من الصفحة؛ شات واحد بس (`UnifiedChat`) |
> | Phase 1.2 (`lesson_content` + توليد مخزّن) | ✅ **منفّذ** — `db/46-lesson-content.sql` + `app/api/lesson-content/route.ts` (702 سطر: كاش → توليد → حفظ) |
> | Phase 1.3 خطوة 3 (ربط محاضرة T2 + Citations) | ✅ **منفّذ** — `db/47-lesson-content-citations.sql` + `lib/lesson/citations.ts` + `components/lesson/LessonCitations.tsx` + `LectureLinkModal.tsx` |
> | G7 (كاش الاختبار `lesson_quiz_cache` غير مستخدم) | ❌ **لسه مفتوح** — `app/api/lesson-quiz/route.ts` بيولّد كل مرة |
> | G8 (مفيش `enablejsapi` ⇒ مفيش seek/checkpoints موقوتة) | ❌ **لسه مفتوح** — `lib/lesson/video-server.ts:68` embed بدون JS API |
>
> يعني: **المطلوب مش «تنفيذ التدقيق» — المطلوب هو الطبقة اللي فوقه: تحويل الصفحة لـ Learning Studio.**

---

## 0. الرؤية المعتمدة (ملخّص الاتفاق)

صفحة الدرس تتحول من «١٢ قسم مبعثر في عمود واحد» لـ **Learning Studio** بتابات:

| التاب | دوره |
|---|---|
| **Learn** | الشرح الأساسي — مصدر الحقيقة (أوضاع الشرح + الشرح المبني على التفريغ بـ Citations) |
| **Video Center** | الفيديو — **مخفي افتراضيًا** من الشاشة الأساسية، بيتفتح هنا أو كـ Mini Player، مع محرك توصيات |
| **Smart Notes** | النوتة المرتبطة بالدرس (Notebook panel + إضافة محتوى من أي تاب) |
| **Practice Lab** | الاختبار (بوابة الإكمال) + Flashcards — لاحقًا التطبيق العملي |
| **AI Tutor** | الشات الكامل lesson-scoped (نفس UnifiedChat، من غير نسخة تانية) |

**٣ أدوات دائمة في كل التابات:**
1. **Magic AI Tutor** — واعي بالسياق الكامل: المادة، الدرس، القسم الحالي، الفيديو المفتوح وتوقيته، النوتة، مستوى الفهم.
2. **Notebook** — نوتة مرتبطة بالدرس بتفتح كـ panel فوق مساحة العمل، والـ AI يكتب جواها بـ Preview + Undo.
3. **Study Navigator** — أقسام الدرس + تقدّم الطالب + Smart Resume.

**مسار المحتوى:** مصدر الطالب (محاضرة مرفوعة / PDF) هو المرجع الأساسي — مسار T2 من التدقيق هو الأضمن (تفريغ متحقق منه).

**Roadmap:** P1 Unified Workspace → P2 AI Teaching Engine → P3 YouTube Intelligence → P4 Summaries & Notebook → P5 Practice & Assessment → P6 Subject Labs.

---

## 1. نظرة معمارية عامة

### 1.1 مناطق الشاشة (Desktop ≥ lg)

> **⚠️ محدَّث — «شاشة واحدة، طبقة واحدة» (إنهاء التراكب):** قرار المستخدم المقفول:
> **التنقّل = عمود حقيقي ثابت يطوى** (مش overlay) · **المساعد والنوتة = لوحة مقسومة ثابتة**
> (مش نوافذ عائمة) — مفيش أي `fixed` فوق منطقة المحتوى على الديسكتوب.

```
┌────────────────────────────────────────────────────────────────────────┐
│ Studio Header: Breadcrumb · عنوان الدرس (✏️ إعادة تسمية inline) · CTA   │
│ شريط تقدّم الوحدة (LessonUnitProgress الموجود)                          │
├────────────────────────────────────────────────────────────────────────┤
│  شريط الرأس: Studio Tabs (Learn|Video|Notes|Practice|Finish)            │
│              + 💬 المساعد + 📝 النوتة (أزرار الـ Dock) + 🧭 الدرس       │
├───────────────┬────────────────────────────────────────────────────────┤
│  عمود التنقّل  │  منطقة المحتوى — التاب النشط — البطل البصري            │
│  (aside حقيقي │  (لما لوحة Dock تفتح: انقسام 60/40 — المحتوى بيتقلص    │
│  في السيل،     │  مش بيتغطى · «ملء الشاشة» يقلب اللوحة 100% مؤقتًا)     │
│  w-64، يطوى    │                                                        │
│  لشريط رفيع —  │                                                        │
│  localStorage) │                                                        │
└───────────────┴────────────────────────────────────────────────────────┘
│  Mini Player (زي ما هو) + Bottom Action Bar (الموبايل بس)              │
└────────────────────────────────────────────────────────────────────────┘
```

قواعد التخطيط:

- **RTL:** التطبيق كله `dir="rtl"` — عمود التنقّل على **يمين** المحتوى.
- **⚠️ محدَّث — «شاشة واحدة، طبقة واحدة» (قرار مقفول):** الـ Navigator رجع **عمود `aside` حقيقي في السيل** على الديسكتوب (w-64، `sticky`، بياخد عرضًا من الصفحة مش فوقها) مع **زر طي** بيحوله لشريط رفيع (الحالة في `localStorage: lesson-navigator-collapsed`) — الـ overlay العائم `fixed z-62` القديم اتشال. على الموبايل (< lg): drawer بـ overlay زي ما هو. المساعد والنوتة **لوحة Dock مقسومة** (`studio/DockPanel.tsx` — §1.1-b): المحتوى 60% / اللوحة 40% بـ flex — المحتوى مايتغطيش، بيتقلص بس. النوافذ العائمة (FloatingWindow) **اتشالت تمامًا**.
- **اللوحات المقسومة:** تفاصيل المكوّن المشترك في §1.1-b — 60/40، ملء شاشة، إغلاق، والموبايل bottom sheet.
- **الفيديو:** مش قالب ثابت — داخل تاب Video Center، أو Mini Player floating (نفس الـ iframe embed، بحجم مصغّر) لما الطالب يتنقل لتاب تاني وهو بيتفرج. **بدون `enablejsapi`** (شوف §7 قرار 1). Mini Player فاضل زي ما هو (نافذة صغيرة ثابتة الموضع — كافية لدورها).
- **Notebook:** لوحة Dock مقسومة جنب المحتوى (iframe same-origin زي `NotesSplitPanel`) — مش صفحة منفصلة.

### 1.1-b DockPanel — اللوحة المقسومة المشتركة («شاشة واحدة، طبقة واحدة» — منفَّذ)

> **⚠️ محدَّث — بديل FloatingWindow:** النوافذ العائمة (سحب/resize/pill/focus stack) اتشالت
> تمامًا من TutorPanel وNotebookPanel — والمكوّن `studio/FloatingWindow.tsx` اتمسح.
> مفتاح `lesson-float:*` في localStorage بقى يتيم — مش مشكلة (مفيش قارئ له).

مكوّن واحد قابل لإعادة الاستخدام: `studio/DockPanel.tsx` — لوحة مقسومة ثابتة جوه سيل الصفحة:

| القدرة | التفصيل |
|---|---|
| **التقسيم 60/40** | لما اللوحة تفتح، منطقة المحتوى تنقسم flex: المحتوى يمين (60%) / اللوحة شمال (40%) — المحتوى **مايتغطيش، بيتقلص بس** (transition سلس على الـ width). |
| **ملء الشاشة** | زر ⤢ في هيدر اللوحة يقلبها 100% — المحتوى مخفي مؤقتًا بـ CSS `hidden` (بيفضل mounted — صفر فقدان state)، وزر ⧉ يرجّع التقسيم. |
| **الفتح والإغلاق** | زران في شريط رأس الـ Studio («💬 المساعد» / «📝 النوتة») — الزر النشط highlight، وضغطة تانية بتقفل. لوحة واحدة مفتوحة في نفس الوقت (`dockId` في الـ provider: `tutor \| notebook \| null`). |
| **الوضوح** | هيدر لكل لوحة: اسمها + أزرار (ملء الشاشة/إغلاق + headerExtra — زي ↩️ تراجع للنوتة). |
| **الاستمرارية** | الحالة في الـ provider (مش localStorage) — كل زيارة بتبدأ باللوحتين مقفولتين. |
| **الموبايل (< lg)** | bottom sheet ثابت (`fixed inset-x-0 bottom-0 h-[72dvh]`) — نفس سلوك النوافذ القديمة. |

**اللوحات الحالية:** Tutor (`UnifiedChat` — خانة الكتابة ظاهرة دايمًا لأن ارتفاع اللوحة = كامل منطقة المحتوى) + Notebook (iframe نفس الأوريجين — عقد الـ postMessage §4.3 ما اتلمسش). Mini Player فاضل زي ما هو.

**مسار الشات الواحد (§4.1):** تاب «مساعد الدرس» المنفصل اتشال من `StudioTabs` — `TutorChatHost` بيركّب UnifiedChat مرة واحدة وينقل الـ DOM لسلوتة اللوحة (`studio-tutor-dock-slot`)؛ `sendTutorPrompt`/«اسأل عن ده» بيفتحوا اللوحة (`setDockId("tutor")`)، و`setActiveTab("tutor")` من state قديم بيتحوّل لفتح اللوحة برضه — نفس المحادثة ونفس الحالة في الـ provider.

### 1.1-c Lesson Experience Redesign — رحلة الدرس المقاودة (المنفَّذ)

> **⚠️ محدَّث — إعادة تصميم بمنطق الطالب:** إعادة توزيع وتراتب بصري فقط —
> **صفر ميزات جديدة · صفر API جديد · صفر migration** — كل الأنظمة والعقود زي ما هي.

```
┌────────────────────────────────────────────────────────────────────────┐
│ الهيدر البسيط: ← رجوع للمادة · اسم المادة/الدرس (✏️ editable) ·        │
│ نسبة تقدم الدرس (محلية) · «تم حفظ تقدمك ✓» (مؤقت 2.5 ثانية)            │
├────────────────────────────────────────────────────────────────────────┤
│ مخطط الرحلة (StudioTabsBar): ١ ابدأ الدرس – ٢ افهم – ٣ سجّل ملاحظاتك    │
│ – ٤ اختبر فهمك – ٥ أنهِ الدرس  + 🧭 التنقّل · ✨ اسأل Magic · 🧰 الأدوات │
├───────────────┬────────────────────────────────────────────────────────┤
│ عمود التنقّل  │ منطقة الخطوة النشطة (60% لما لوحة تفتح)                │
│ (زي §1.1)     │ + بطاقة الترحيب (أول مرة بس — lesson-tour-done)        │
└───────────────┴────────────────────────────────────────────────────────┘
```

**خريطة الرحلة (5 خطوات — تنقل حر، مع «خطوة مقترحة» من `suggestJourneyStep`):**

| الخطوة | المصدر | ملاحظات |
|---|---|---|
| ١ ابدأ الدرس | `tabs/StartTab.tsx` (جديدة) | أهداف من description + وقت متوقع `estimateLessonMinutes` + CTA «يلا نبدأ الفهم». |
| ٢ افهم | `tabs/LearnTab.tsx` | مساحة الفهم المبسطة: الجزء الحالي + الشرح + split PDF + سابق/تالي + «فهمت الجزء ده ✓» + «مش فاهم، اشرحلي بطريقة أبسط» (Magic). خيارات العرض في شريط مطوي واحد. الفيديو قسم مطوي جواها (`VideoCenter open` — مش تاب مستقل). |
| ٣ سجّل ملاحظاتك | `tabs/NotesTab.tsx` | زي ما هي. |
| ٤ اختبر فهمك | `tabs/PracticeLabTab.tsx` | زي ما هي + زر «امتحان خارجي» الهادئ (`examHref`). |
| ٥ أنهِ الدرس | `tabs/FinishTab.tsx` | زي ما هو بالظبط. |

**أدوات المذاكرة (`tools/StudyToolsDock.tsx` — Dock `id="tools"`):** النوتة ·
الملخصات · كروت المراجعة · خريطة المفاهيم · جلسة مذاكرة (`studySessionNonce`) ·
المحفوظات · الشرح الصوتي · قارن بين مفهومين · التدريب العملي · موارد الدرس —
تفتح داخليًا في نفس اللوحة (ممنوع نافذة عائمة)، والأدوات كانت كروت مبعثرة في
LearnTab اتنقلت هنا (LearnTab بقى فهم + شرائح + Magic بس).

**النسبة والتقدم (`lib/lesson/lesson-progress.ts` — نقّي ومتاخد):**
`lessonProgressPercent` (شرائح 0.5 / checkpoints 0.3 / إكمال 0.2 —
المصدر الغايب وزنه يتوزع) + `estimateLessonMinutes` + `suggestJourneyStep` —
من provider state (`unitsTotal/unitsDoneCount/checkpointStats/lessonCompletion`)
بدون أي endpoint. حالة «فهمت الجزء» لأقسام الشرح في
`lib/lesson/parts-done.ts` (localStorage — نظير units-done).

**Magic المبسّط (TutorPanel):** 4 اقتراحات ثابتة عبر `quickPrompts`
(اشرحلي ببساطة · اديني مثال · عيد الشرح بطريقة تانية · اختبر فهمي — الأخير
`onClick` بينقّل لخطوة الاختبار بدون إرسال — `UnifiedChat inputPlaceholder`
اختياري). السياق التلقائي (tutorContext) وVoiceTutorBar زي ما هما.

**المصطلحات (نصوص المستخدم فقط — أسماء الملفات/الدوال/الـ keys ما اتلمستش):**

| القديم | الجديد |
|---|---|
| AI Teaching / أوضاع الشرح | اشرحلي الدرس |
| AI Assistant / المساعد الشخصي | اسأل Magic |
| Practice Engine / الاختبار | اختبر فهمك |
| Flashcards / فلاش كاردز | كروت المراجعة |
| Knowledge Map | خريطة المفاهيم |
| Labs | التدريب العملي |
| SRS / المراجعة المتباعدة | مراجعة ذكية |
| Compare Mode | قارن بين مفهومين |
| Study with Me / مذاكرة معايا | جلسة مذاكرة |

**Responsive (بند 8):** DockPanel على الموبايل بقى **full screen**
(`fixed inset-0 h-[100dvh]` — مش bottom sheet 72dvh) للنوتة والمساعد
والأدوات · الـ stepper بيلف `flex-wrap` (صفر horizontal scroll) · أزرار
مهمة ≥40px ارتفاع لمس · Sidebar ⇒ drawer على tablet/mobile (زي §1.1) ·
الـ PDF جوه لوحة split بعرض محصور · مسافات موحّدة 8/12/16/24/32.

### 1.2 موبايل (< lg)

- **تابات علوية** (scrollable أفقيًا) تحت الـ Header.
- **Bottom Action Bar** ثابت: ٥ أيقونات = التابات الخمسة + زر AI عائم فوقه.
- أي أداة مساعدة (Citation Peek، معاينة «أضف للنوتة»، Video Recommendations) بتظهر كـ **bottom sheet** — نفس نمط الـ `CitationPeek` اللي بينزل bottom-sheet على الموبايل بـ `createPortal` (الموجود في `components/lectures/LectureIntensive.tsx:528` والـ CSS في `app/globals.css:1639-1810`).
- الـ Navigator بيفتح كـ drawer من اليمين.

### 1.3 Component Tree (أعلى مستويين)

الهيكل المقترح: مجلد `studio/` جوه مجلد الصفحة الحالي — مايلزمش نقل أي حاجة خارج `app/lesson/[dayId]/`.

```
app/lesson/[dayId]/
├── page.tsx                      ← يتقلّص: data-loading shell بس (درس + مادة + بروفايل + تقدم)
│                                    + يركّب <LessonStudioProvider> و <StudioShell>
├── layout.tsx                    ← زي ما هو
├── components/                   ← زي ما هي (LessonChrome / LessonHero / … — هتتقالاد)
└── studio/                       ← ★ كل الـ Studio هنا
    ├── LessonStudioProvider.tsx      ← Context الوحيد (§2) + حالة الـ Dock (dockId/dockFull)
    ├── DockPanel.tsx                 ← ★ اللوحة المقسومة المشتركة (§1.1-b — بديل FloatingWindow الممسوح)
    ├── StudioShell.tsx               ← التخطيط: Header + Tabs + [عمود تنقّل حقيقي يطوى | محتوى + Dock]
    ├── StudioTabs.tsx                ← شريط التابات (التابات الخمسة) + Bottom Action Bar
    ├── navigator/
    │   └── StudyNavigator.tsx        ← أقسام الدرس + التقدم + Smart Resume + نقاط الدخول
    ├── tabs/
    │   ├── LearnTab.tsx              ← يلفّ SmartContentViewer المنقول من page.tsx (§6 م1) — ثلاث مناطق (§3.2-f)
    │   ├── VideoCenterTab.tsx        ← VideoCenter + VideoRecommendations
    │   ├── NotesTab.tsx              ← بوابة النوتة المرتبطة بالدرس (يفتح لوحة الـ Dock)
    │   ├── PracticeLabTab.tsx        ← يلفّ قسم الاختبار الحالي (inline في page.tsx:1318-1462)
    │   └── (تاب Tutor اتشال — المساعد لوحة Dock: §1.1-b)
    ├── tools/
    │   ├── TutorPanel.tsx            ← UnifiedChat جوه لوحة Dock — TutorChatHost بنقل DOM (§4.1)
    │   ├── NotebookPanel.tsx         ← panel الـ Notebook على لوحة Dock المشتركة (iframe نفس الأوريجين زي NotesSplitPanel)
    │   └── AddToNotebookMenu.tsx     ← قائمة «حوّل لـ»: Note / Flashcard / MCQ (P4/P5 stubs في P1)
    ├── video/
    │   ├── VideoCenter.tsx           ← يستضيف LessonVideoPlayer الموجود + اختيار candidates
    │   ├── VideoRecommendations.tsx  ← طبقة التوصيات (Best Match / Quick / Deep / Practical)
    │   └── MiniVideoPlayer.tsx       ← نسخة floating مصغّرة (نفس embedUrl)
    └── practice/
        └── LessonQuiz.tsx            ← منطق الاختبار المنقول من page.tsx (سطر ~690-900) كما هو
```

### 1.4 إيه اللي يتعادة استخدام وإيه اللي يتبني

| المكوّن | الحالة | القرار |
|---|---|---|
| `LessonShell` / `GlassCard` / `Reveal` — `app/lesson/[dayId]/components/LessonChrome.tsx` | موجود | ✅ إعادة استخدام — هوية الصفحة البصرية |
| `LessonBreadcrumb` + `LessonUnitProgress` — `components/LessonBreadcrumb.tsx` | موجود | ✅ إعادة استخدام في الـ Studio Header |
| `LessonHero` | موجود | ✅ إعادة استخدام (يتلخّص: CTA يبدّل تاب بدل scroll) |
| `LessonProgressPanel` | موجود | ⚠️ يتدمج في `StudyNavigator` (الـ Navigator هو ورثته) |
| `SmartContentViewer` — inline في `page.tsx:118-565` | موجود (inline) | 🔄 **ينقل** كوحدة لـ `studio/tabs/LearnTab.tsx` من غير تغيير منطق — هو فعليًا قلب تاب Learn |
| `LessonCitations.tsx` (`LessonCitedExplanationView`) | موجود | ✅ إعادة استخدام جوه LearnTab |
| `LectureLinkModal` + `lib/lesson/citations.ts` | موجود | ✅ إعادة استخدام — عقود الربط جاهزة (§4.3) |
| `lecture-citation-context.tsx` (`LectureCitationProvider`) | موجود | ✅ إعادة استخدام — الـ Studio بيلفّه زي ما هو |
| CSS `.citation-*` — `app/globals.css:1639-1810` | موجود | ✅ زي ما هو |
| `LessonVideoPlayer` | موجود | ✅ إعادة استخدام جوه `VideoCenter` (بياخد candidates + recommended) |
| `lib/lesson/video-server.ts` (fallback chain من ٦ مستويات + كاش ٣٠ دقيقة) | موجود | ✅ إعادة استخدام — طبقة التوصيات بتشتغل **فوق** مخرجه (§4.2) |
| `UnifiedChat` (`components/unified-ai/UnifiedChat.tsx`, 1069 سطر) | موجود | ✅ إعادة استخدام في المكانين (تاب Tutor + Panel مصغّر) — بـ prop `compact` جديد بسيط |
| قسم الاختبار inline في `page.tsx` | موجود | 🔄 **ينقل** لـ `studio/practice/LessonQuiz.tsx` من غير تغيير منطق التصحيح (`lesson_quiz_attempts` + `/api/lesson-quiz/submit`) |
| `SpecializationTools` / `MedicalTools` | موجود | ✅ يتحطوا في تاب Learn أسفل الشرح (slot موجود) |
| `NotesSplitPanel` / `OpenNotesBeside` — `components/notes/` | موجود | ⚠️ إعادة استخدام النمط (iframe same-origin) — الـ Panel الجديد بيلف نفس `/notes` |
| `NotebookEditor` (2648 سطر — IndexedDB `magicly-notes`) | موجود | ✅ **مالناش لمسة** — النوتة بتتفتح عبر الـ iframe القائم (§4.4) |
| `StudyTutorWidget` | موجود | ❌ يتشال من الصفحة — وظيفته بتبقى للـ Tutor الموحد (كان عنصر مبعثر خامس) |
| `feedback` / celebration / resources | موجود | ✅ زي ما هي (Resources تروح لتاب Learn كقسم مطوي) |

---

## 2. نموذج الحالة والسياق (Context Model)

### 2.1 المبدأ

Provider واحد `LessonStudioProvider` بيمسك حالة الـ Studio كلها، وبيتغذى من data-loading بتاع `page.tsx`. أي تاب أو أداة بتقرا/تكتب عبر hooks — مفيش props drilling ومفيش state مكرر. ده نفس نمط `LectureCitationProvider` المجرّب في المحاضرات (`components/lectures/lecture-citation-context.tsx`) بس أوسع، والاتنين يعيشوا مع بعض (الـ Citation provider جوه LearnTab تحت الـ Studio provider).

### 2.2 شكل الـ Context

```ts
// studio/LessonStudioProvider.tsx

type StudioTab = "learn" | "video" | "notes" | "practice" | "tutor";

type LessonStudioContextValue = {
  // ── الدرس (static خلال الزيارة — من page.tsx) ──
  lesson: {
    dayId: string;
    topic: string;
    title: string;
    description: string;
    subject: string;
    category: string;
    learningStyle: "practical" | "visual" | "academic";
    xpReward: number;
    isCompleted: boolean;
    dayNumber: number;
  };
  // ── التنقل ──
  activeTab: StudioTab;
  setActiveTab: (tab: StudioTab) => void;
  navigatorOpen: boolean;
  toggleNavigator: () => void;
  // ── القسم الحالي (داخل الشرح — من headings الشرح المخزّن) ──
  currentSectionId: string | null;
  setCurrentSectionId: (id: string | null) => void;
  // ── الفيديو (مخفي افتراضيًا) ──
  video: {
    open: boolean;                       // ← الفيديو مقفول افتراضيًا
    active: VideoCandidate | null;       // الفيديو المختار من الـ candidates
    candidates: VideoCandidate[];
    loading: boolean;
    miniPlayerOn: boolean;               // لو الطالب ساب التاب وهو شغّال
    lastTimestamp: number | null;        // آخر توقيت معروف (من URL &t= — بدون enablejsapi)
  };
  openVideo: (candidate?: VideoCandidate) => void;
  closeVideo: () => void;
  // ── النوتة ──
  notebook: {
    open: boolean;
    pendingDraft: { title: string; body: string; source: string } | null;
    // pendingDraft = محتوى «جاهز للإضافة» — بيعدي على Preview + Undo قبل الكتابة
  };
  openNotebook: (draft?: NotebookDraft) => void;
  closeNotebook: () => void;
  queueNotebookDraft: (draft: NotebookDraft) => void;
  // ── مستوى الشرح ──
  explanationLevel: ExplanationLevel;    // simplified/standard/deep_dive/practical/exam_focus
  setExplanationLevel: (level: ExplanationLevel) => void;
  // ── التقدم والـ Resume ──
  progress: {
    lastTab: StudioTab | null;
    lastSectionId: string | null;
    lastVideoId: string | null;
    updatedAt: string | null;
  };
  saveResume: () => void;                // debounced — يكتب في lesson_content.resume
  // ── سياق الـ Tutor (اللي بيتبعت للشات) ──
  tutorContext: () => TutorContextPayload; // دالة مش قيمة — تُقرأ لحظة الإرسال
};
```

### 2.3 الـ hooks العامة

| Hook | بيترجّع | بيستخدمه |
|---|---|---|
| `useLessonStudio()` | الـ context كله | الشل والـ Navigator |
| `useStudioTab(tab)` | `{ isActive, open, close }` | أي تاب |
| `useTutorContext()` | `tutorContext()` | UnifiedChat (قبل الإرسال) |
| `useNotebook()` | `{ open, close, queueDraft, pendingDraft }` | أزرار «أضف للنوتة» في أي مكان |
| `useStudioVideo()` | حالة الفيديو + open/close | VideoCenter + MiniPlayer + LearnTab |
| `useStudioResume()` | `progress` + `saveResume` | Navigator + StudioShell |

### 2.4 بناء سياق الـ Tutor

`tutorContext()` بيجمع لحظة الإرسال:

```
{
  lesson: { title, subject, content: currentSectionText ?? description, description },
  // ↑ نفس شكل LessonContext الموجود في UnifiedChat.tsx:75-79 —
  //   يعني السيرفر (/api/unified-ai → lib/magicly-ai.ts) مايتغيرش في P1.
  extraContext: [
    "القسم الحالي: {currentSectionId/heading}",
    "مستوى الشرح المختار: {explanationLevel}",
    "لغة الشرح: {ar | en} — رُد بلغة الشرح المختارة",        // ← جولة UX (M2)
    "الفيديو المفتوح: {video.active.title} عند التوقيت {lastTimestamp}" // لو مفتوح
    "النوتة: آخر {N} سطر من النوتة المرتبطة (لو مفتوحة وموافقة الطالب)"
  ].filter(Boolean).join("\n"),
}
```

- الإرسال من خلال الـ props الموجودة: `UnifiedChat` بياخد `initialContext` و`lesson` — هنعمل **prop جديد واحد** `studioContext?: string` يتبعت جوه `initialContext.preferences` أو كمرفق نصي قصير في أول رسالة — **بدون تعديل عقد السيرفر** في P1.
- **لغة الشرح (جولة UX — M2):** `tutorContext` بيحمل `language: "ar" | "en"` + سطر تعليمات صريح (`tutorLanguageLine` من `lib/lesson/language.ts`) — الـ Tutor يرد بلغة الشرح المختارة للدرس، بدون تعديل عقد السيرفر (الـ UnifiedChat يقرا الحقل ويحطه في الـ prompt من الكلاينت).
- ⚠️ مستوى الفهم: مفيش مصدر بيانات له لسه — في P1 بنبعت `learning_style` + `explanationLevel` كبديل صادق، ومستوى الفهم المحسوب ييجي مع P2 (AI Teaching Engine).

### 2.5 الكتابة في الحالة والاستمرارية

- الحالة كله in-memory React — **مفيش global store جديد** (مش هنضيف zustand/redux).
- الاستمرارية بتحصل في نقطتين بس: `saveResume()` (debounced 3 ثواني — يكتب `lesson_content.resume`) و`video.active` (يكتب `lesson_content.video` عند الاختيار — §3).

---

## 3. مصدر الحقيقة والبيانات

### 3.1 الوضع الحالي

`lesson_content` موجود فعلًا (`db/46` + `db/47`):

```
lesson_content (PK: user_id + day_id)
├─ explanation        jsonb  ← { simple, academic, visual, practical } (markdown لكل وضع)
├─ cited_explanation  jsonb  ← { sections: [{ heading, claims: [{ text, seg, start, quote }] }] }
├─ summary            text
├─ questions          jsonb
├─ transcript         jsonb  ← { segments: [{ index, text, start, end }] } (من المحاضرة المرتبطة)
├─ source_lecture_id  uuid   ← ربط المحاضرة (مسار T2)
├─ status / model / version / generated_at / updated_at
└─ RLS owner-only (select/insert/update/delete بـ auth.uid())
```

### 3.2 التطوير المنفَّذ — `lesson_content` v2 (migration مجمّع واحد: `db/119-lesson-studio.sql`)

> **⚠️ محدَّث في P2 — طريقة الشرح الجديدة (قرار المستخدم):** بدل خطة المستويات الخمسة
> (`simplified / standard / deep_dive / practical / exam_focus`)، الشرح بقى بـ **٣ أوضاع معتمدة
> من المستخدم** — `general` (شرح عام) / `summary` (شرح تلخيصي) / `detailed` (شرح تفصيلي).
> الأوضاع دي مفاتيح نصية جوّه `explanation` jsonb **بدون أي migration**، وإعادة التوليد
> («أعد الشرح») بتحفظ **إصدارًا جديدًا** — القديم بيتنفد لقائمة تحت `<mode>__versions`
> (مش بيتمسح بدون تأكيد). العقود في `lib/lesson/explanations.ts`، والتوليد جوه
> `/api/lesson-content` نفسه (مفيش endpoint جديد).
>
> **الأوضاع الثلاثة فوق التفريغ (P2 — قرار المستخدم):** لما الدرس مربوط بمحاضرة عندها تفريغ،
> التفريغ (cited) بيبقى **المصدر الأساسي** والأوضاع الثلاثة بتشتغل **فوقه**:
>   • `summary` (تلخيصي) — **derivation نصي بدون AI** من الشرح الم citied (`deriveSummaryFromCited`
>     في `lib/lesson/cited-derive.ts`)، بيخزّن جوه `explanation.summary`.
>   • `general` / `detailed` — توليد AI محكم بالاقتباس فوق نفس التفريغ (`buildCitedMessages`
>     بـ `modeHint` من `CITED_MODE_HINTS` + نفس تحقّق `parseCitedExplanation`) — بيخزّنوا كائنات
>     cited تحت `explanation.<mode>__cited` وإصداراتهم تحت `<mode>__cited__versions`.
>   • الـ badge في تاب Learn يوضّح «من التفريغ المرتبط» — والمراجع (seg + quote) محفوظة في
>     كل الأوضاع فوق التفريغ.
>
> **مصادر الدرس (P2):** GET `/api/lesson-content` بيرجّع `workspaceFiles` — ملفات مساحة العمل
> (جدول `files`) اللي `subject` بتاعها يطابق مادة الدرس بعد التطبيع العربي (`subjectMatches`) —
> معروضة في قسم «مصادر الدرس» في تاب Learn جنب المحاضرة المرتبطة، والفتح عبر `POST /api/files`
> الموجود (رابط قراءة موقّع). ربط خفيف بدون migration وبدون تكرار UI مساحة العمل.
>
> الأوضاع القديمة الأربعة (`simple/academic/visual/practical`) لسه صالحة ومتخزّنة، والقراءة بتقبل الاتنين.

> **⚠️ محدَّث — جولة UX (M2) — شرح واعي بلغة المادة:**
> قرار المستخدم: «الشرح مش بس للعربي — المادة بالـ English يشرح بلغتها، ويسأله عايز الشرح إزاي».
> التنفيذ (**migration واحدة additive: `db/134-lesson-content-lang.sql`** —
> `lesson_content.explanation_lang text` + CHECK `null|ar|en`):
>
> - **اكتشاف اللغة:** `detectContentLanguage` (`lib/lesson/language.ts` — نقي ومتختبر):
>   نسبة الحروف العربية مقابل اللاتينية على عيّنة من المحتوى المتاح
>   (بترتيب Content Pipeline: **مادة الطالب source_material.text → التفريغ → الوصف → الموضوع**؛ عتبة 0.5، حد أدنى 20 حرفًا → `null` بصدق).
>   `resolveExplanationLanguage` بيفصل الاختيار: `auto` ⇒ لغة المحتوى المكتشفة، وإلا اختيار الطالب.
> - **اختيار الطالب:** selector في تاب Learn — «لغة الشرح: نفس المادة / العربية / English» —
>   بيتحفظ عبر `action: "set_language"` (الراوت الموجود) في `explanation_lang`.
>   أول ما الشرح يتولّد والمادة مكتشفة إنجليزي ومفيش اختيار ⇒ سؤال صريح:
>   «المادة دي بالإنجليزي — تحب الشرح إزاي؟» بأزرار. تغيير اللغة بيمسح محتوى الأوضاع المعروض
>   ويحفّظ إعادة توليد (إصدار جديد زي نظام الإصدارات الموجود).
> - **التوليد السيرفري:** كل برومبتات `/api/lesson-content` (الأوضاع الثلاثة + cited + summaries +
>   flashcards + convert + lab) بتاخد تعليمة لغة صريحة — `SYSTEM_PROMPT` بيتبنى عبر `systemPromptFor(lang)`
>   و`langPhrase(lang)` للعبارات المدمجة، و`buildCitedMessages` بياخد `languageHint`
>   (citations.ts). **التحقق النصي** (`normalizeForMatch`) بيشتغل في اللغتين — التطبيع
>   بيسقّط التشكيل ويوحّد الحالة والترقيم، فمطابقة الاقتباس الإنجليزي شغالة (متاخدة في
>   `citations.test.ts` بحالات إنجليزي).
> - **تقسيم الموضوع (outline)** بيخضع لنفس اللغة — نفس تعليمة التوليد.
> - **الـ Tutor:** يرد بلغة الشرح المختارة عبر `tutorContext` (شوف §2.4) — بدون تعديل عقد السيرفر.
> - **GET** بيرجّع `explanationLang / detectedLanguage / contentLanguage` عشان الـ UI يبني الـ selector والسؤال.

نضيف أعمدة على **نفس الجدول** (مش جدول جديد — التدقيق أسس ده صح):

```sql
-- db/119-lesson-studio.sql (المنفَّذ فعليًا — الرقم اتحرّك من 48: db/48–51
-- كلها متاخدة بملفات exam-* وآخر رقم متاخد 118 — التفصيل في هيدر الملف نفسه)
alter table public.lesson_content
  -- أقسام الدرس (outline) — مصدر الـ Study Navigator وربط الأقسام بالفيديو
  add column if not exists outline jsonb,
  -- [{ id, heading, source, video_t (ثوانٍ | null) }]

  -- Checkpoints (أسئلة القسم — اختيارية مش بوابة)
  add column if not exists checkpoints jsonb,
  -- [{ section_id, question, options[], correct_index, hint, ref_seg }]

  -- الملخصات بأشكالها (P4)
  add column if not exists summaries jsonb,
  -- { quick, detailed, academic, exam_revision } — كل شكل يولّد ويخزّن مرة

  -- الفيديو المختار (P3) — عشان مايتبحثش كل مرة
  add column if not exists video jsonb,
  -- { videoId, title, channel, embedUrl, watchUrl, thumbnail, pickedAt }

  -- Smart Resume
  add column if not exists resume jsonb,
  -- { last_tab, last_section_id, last_video_id, updated_at }

  -- النوتة المربوطة بالدرس (P4 — بديل دائم لـ localStorage)
  add column if not exists notes jsonb,
  -- { last: { title, body, source }, updatedAt }

  -- جلسات مختبر حل المشكلات (P6 — آخر ٣ جلسات)
  add column if not exists labs jsonb;
  -- [{ id, problem, understanding, steps: [{title, guidance}], attempts: [...], createdAt, updatedAt }]
```

> الأعمدة بتورّث RLS الجدول تلقائيًا (owner-only من db/46) — مفيش policies إضافية.

**مستويات الشرح الخمسة** (Simplified / Standard / Deep Dive / Practical / Exam Focus): بتتجوا جوه `explanation` كمفاتيح إضافية `{ simplified, standard, deep_dive, practical, exam_focus }` مع **مطابقة ترحيل** من المفاتيح الحالية (`simple→simplified`, `academic→standard`, `visual→standard`) — المفاتيح القديمة ما تتمسحش، والقراءة بتقبل الاتنين. التنفيذ الفعلي للمستويين الجداد (deep_dive/exam_focus) في **P2** — P1 بيشتغل بالموجود.

**ربط topics بتوقيت الفيديو:** بيعتمد على `transcript` (المحفوظ من المحاضرة المرتبطة — T2). المحاذاة بتحصل في P3 (YouTube Intelligence): مقارنة نص الـ topic بعناوين المقاطع بعد التطبيع العربي (`normalizeForMatch` الموجود في `lib/ai/lecture-intensive.ts`) ⇒ `video_t`. **قبل** فيه transcript، الـ Navigator بيعرض الأقسام من `explanation` headings بس بدون توقيت — مش بيعطل حاجة.

**ربط اختياري بـ lecture_id:** موجود فعلًا (`source_lecture_id`) — التدقيق اسمه T2 وهو **أضمن مصدر transcript** (٣٣ محاضرة عندها `transcript_data`). مسار الربط UI جاهز (`LectureLinkModal`).

### 3.2-c Content Pipeline + Checkpoints + SRS (migration مجمّع واحد: `db/120-lesson-source-material.sql`)

> **Content Pipeline — مادة الطالب كمصدر أساسي (الأولوية الأعلى):** الطالب يرفع مادة الدرس
> (PDF نصي) أو يلصق نص من تاب Learn («ارفع مادة الدرس») — الرفع عبر `POST /api/files`
> الموجود (upload-ticket → PUT → complete) والاستخراج عبر `extractDocument`
> (`lib/extract-text.ts` — حدود: 30MB ملف / 1MB صورة / 200k حرف). النص المستخرج بيتخزّن في
> `lesson_content.source_material` jsonb (عمود من `db/120`) بصيغة موحّدة من
> `lib/lesson/source-material.ts`:
> `{ kind: "pdf" | "text", units: [{ label, text, unitLabel, index }], uploadedAt, name }`
> — `materialToSegments` بيحوّل الوحدات لـ segments بنفس عقد citations، و`buildMaterialMessages`
> بيولّد شرح **cited من المادة نفسها** (اقتباس متحقَّق نصيًا ≥ 0.6 عبر `parseCitedExplanation` +
> وسم المرجع بـ `unitLabel`: «صفحة X» / «شريحة X» / «فقرة X»).
>   • **الأولوية:** المادة المرفوعة فوق التفريغ فوق description — ومسار التوليد شغال جوّه
>     `/api/lesson-content` بنفس الـ block المشترك مع `source: "material"`، والمراجع بتتخزّن في
>     نفس `cited_explanation` (متجر واحد). الإزالة (`remove_source_material`) بتمسح المادة +
>     cited + مفاتيح cited-mode من `explanation`.
>   • **badge المصدر:** «من مادة الطالب» — والمعلومات الخارجية الإضافية (لو اطلبتها من الـ Tutor)
>     بتتوسم «معلومة إضافية — مش من مادتك».
>   • **stale:** لو المادة اتغيّرت، الشرح بيبقى قديم (مقارنة `generatedAt < uploadedAt` على مستوى
>     الدرس) — تنبيه + زر إعادة توليد. **OCR مش في المرحلة:** لو النص المستخرج فاضي/قصير
>     (PDF ممسوح) تظهر رسالة واضحة.

> **Checkpoints (أسئلة الأقسام — اختيارية مش بوابة، قرار مقفول):** توليد **اقتصادي بنداء مجمّع
> واحد** لكل أقسام `outline` (`MAX_CHECKPOINTS = 8`) عبر `action: "checkpoints"` جوّه
> `/api/lesson-content` — التخزين في `lesson_content.checkpoints` jsonb (عمود من `db/119`)،
> العقود في `lib/lesson/checkpoints.ts`. UI: `CheckpointCard` بعد كل قسم في LearnTab
> (اختياري — اختياري الإجابة مش بوابة إكمال) + التصحيح محلي فوري مع تسجيل best-effort عبر
> `action: "checkpoint_answer"`، والإجابات بتغذّي نقاط الضعف الموجودة (`extractWeakFromCheckpoints`
> + `mergeWeakPoints` في `lib/lesson/weaknesses.ts` → StudyNavigator). إعادة التوليد بتصفّر الإجابات.

> **SRS — المراجعة المتباعدة (Leitner):** حالة بسيطة لكل طالب+درس في `lesson_content.srs` jsonb
> (عمود من **نفس** `db/120` — قرار موثّق: عمود واحد إضافي بدل جدول، بيتورّث RLS تلقائيًا):
>   • **٥ صناديق** بفترات **1/3/7/16/35 يوم** — «عرفتها» يطلّع الصندوق، «معرفتهاش» يرجّعه للصندوق 1
>     (`lib/lesson/srs.ts` — عقود نقية ومختبرة، ٩ اختبارات).
>   • **مفتاح الكارت = `normalizeForMatch(front)`** — ثابت عبر إعادة توليد الفلاش كاردز (مؤشرات
>     الصفيف بتتغير، المفتاح النصي لأ).
>   • UI: `SrsReview.tsx` في تاب Practice (تبويب «مراجعة متباعدة») — الكروت **المستحقة النهاردة
>     بس**، وعداد المستحقات في StudyNavigator مع CTA لتاب التطبيق.
>   • فشل حفظ SRS لا يوقف المراجعة (تحديث محلي فوري — best-effort زي باقي الراوت).

```sql
-- db/120-lesson-source-material.sql (المنفَّذ فعليًا — additive فقط، نفس نمط db/119)
alter table public.lesson_content
  add column if not exists source_material jsonb,
  -- مادة الدرس المرفوعة: { kind, name, units: [{ label, text, unitLabel, index }], uploadedAt }
  add column if not exists srs jsonb;
  -- { cards: { [key: normalizeForMatch(front)]: { box, due, reviewedAt } }, updatedAt }
```

> الأعمدة بتورّث RLS الجدول تلقائيًا (owner-only من db/46) — مفيش policies إضافية.
> **ملاحظة تشغيلية:** `db/119` و`db/120` محتاجين تشغيل يدوي في Supabase (نفس طريقة باقي الـ migrations).

### 3.2-d دفعة الميزات العشر (المنفَّذة — آخر دفعة P2)

| الميزة | التنفيذ |
|---|---|
| **«اسأل عن ده»** | تحديد أي نص في الشرح/الملخص (≥8 حروف) ⇒ زر عائم (`AskSelection`) يفتح الـ Tutor والنص مرسل كسياق — قناة `tutorSelection/tutorAsk` (externalPrompt) — بدون تعديل سيرفر. |
| **Bookmarks** | ماركرات على الأقسام (`lesson_content.bookmarks` jsonb — عمود من `db/121-lesson-bookmarks.sql`): 🔖 على كل قسم في الـ Navigator + قائمة ماركرات بالقفز/الحذف (`lib/lesson/bookmarks.ts`). |
| **Knowledge Map** | `lib/lesson/knowledge-map.ts` نقّي: 🟢 فاهم / 🟡 محتاج مراجعة / ⚪ لسه لكل قسم (checkpoints + أسئلة الاختبار) + «الخطوة المقترحة» — حساب client-side من بيانات weaknesses بدون نداءات. |
| **Compare Mode** | «قارن بين X وY»: `lib/lesson/compare.ts` + action `compare` (كاش in-memory) + جدول تشابه/اختلاف/متى تستخدم قابل للتحويل لنوتة — في LearnTab وزر سريع في الـ Tutor. |
| **Exam Mode** | `practice/ExamMode.tsx`: مراجعة امتحانية من `exam_revision` المخزّن + نقاط الضعف + اختبار 10 أسئلة بمؤقت 15 دقيقة اختياري (`LessonQuiz` بـ props اختيارية — السلوك الأصلي محفوظ). |
| **Study with Me** | `lib/lesson/study-session.ts` + `tools/StudyWithMe.tsx`: بومودورو 25/5 أو وضع حر + هدف جلسة (أقسام) + عداد وقت فعلي بالـ visibility + ملخص نهاية — الحالة localStorage، بدون سيرفر. |
| **Export PDF** | `components/lesson/LessonPrintExport.tsx`: زرّا «تصدير الشرح / تصدير الملخص» ⇒ print root مخفي (`#lesson-print-root` في globals.css) + `window.print()` — بدون مكتبات. الشرح الم citied يتطبع بمراجعه واقتباساته. |
| **Mind Map** | `lib/lesson/mindmap.ts` (نقّي — الجذر = الموضوع، الأقسام على دائرة، أوراق ≤3 مصطلحات bold) + `tools/MindMap.tsx` SVG تفاعلي (تكبير/سحب/ضغطة قسم ⇒ قفز) — بدون AI ولا مكتبات. |
| **Voice Tutor** | `tools/VoiceTutorBar.tsx`: ميكروفون Web Speech API أصلي (SpeechRecognition/webkit، `ar-EG`) ⇒ النص النهائي يتبعت للـ Tutor عبر نفس قناة externalPrompt + سماعة قراءة الشرح عبر `useVoice` الموجود. غير مدعوم ⇒ الميكروفون يختفي برسالة. |
| **Labs تحليلية** | `LabKind` (problem/analytical) في `lib/lesson/lab.ts` + برومبت خطة تحليل وتقييم بمعايير الحجة في route `problem_lab` + اختيار النوع في `ProblemSolvingLab` — نفس البنية، بدون محاكيات. |

```sql
-- db/121-lesson-bookmarks.sql (المنفَّذ فعليًا — additive فقط، نفس نمط db/119 و db/120)
alter table public.lesson_content
  add column if not exists bookmarks jsonb;
-- [{ id, sectionId, heading, note?, createdAt }] — أقصى ٥٠ ماركر للدرس.
```

> **ملاحظة تشغيلية:** `db/121` برضه محتاج تشغيل يدوي في Supabase. الأعمدة بتورّث RLS الجدول تلقائيًا (owner-only من db/46).

### 3.2-e شرح الوحدات لوحدها — إصلاح 500/504 في مسار مادة الطالب (المنفَّذ)

> **⚠️ محدَّث — إصلاح إنتاجي:** المسار القديم كان يولّد شرح **المادة كلها** (46 صفحة مثلًا) في نداء LLM واحد ⇒ تجاوز مهلة الـ serverless (504) وفشل (500) على المواد الكبيرة، والواجهة كانت تعرض «الشرح من نسخة قديمة / لم نتمكن من مادة الطالب».

**القرار:** التوليد بقى **لكل وحدة (صفحة/شريحة/فقرة) على حدة عند الطلب** — نداء صغير لكل وحدة بدل نداء ضخم واحد، بنفس عقود `/api/lesson-content` (بدون endpoint جديد).

| العنصر | التنفيذ |
|---|---|
| **التخزين** | `lesson_content.unit_explanations` jsonb (migration additive واحدة: `db/135-lesson-unit-explanations.sql` — **تم تشغيلها والتحقق منها**): `{ [unitNumber]: { [mode]: { kind, cited, text, summaryLine, generatedAt, model } } }` — stale لكل وحدة (`generatedAt < source_material.uploadedAt`). |
| **العقود** | `lib/lesson/unit-explanations.ts` — أنواع `UnitExplanationStatus/UnitStatusMap` + `withUnitExplanation` (كتابة) + `readUnitExplanations` (قراءة) + `unitStatusesForClient` (خريطة حالة للكلاينت). |
| **السيرفر** | action `explain_unit` جوه الراوت الموجود: يقطّع `source_material` بـ `materialToSegments` (وحدات 1-based مطابقة لأرقام الصفحات/الشرائح)، يبني برومبت **الوحدة فقط** بعقد citations نفسه (اقتباس متحقَّق ≥ 0.6 عبر `attachUnitLabels` — المطابقة بالرقم مش بالموضع)، ويخزّن في `unit_explanations`. GET يرجّع `unitStatuses` (بدون محتوى — خفيف). |
| **الواجهة** | `studio/tools/UnitSlideExplorer.tsx` في تاب Learn: شريط تنقّل «‹ السابق / التالي ›» + قائمة منسدلة بأرقام الوحدات مع ✅ (مشرورة) / ⚪ (لسه) / ⚠️ (stale) — الطالب يختار أي شريحة أو موضوع. «اشرح الكل» = سلسلة نداءات صغيرة واحدة ورا التانية (وحدة ناقصة بس) مع progress وزر إيقاف — كل نداء تحت مهلة السيرفر. آخر مكان محفوظ في `localStorage` لكل درس. |
| **المصادر** | كل وحدة معروضة بـ `LessonCitedExplanationView` بمراجعها «صفحة/شريحة X» — نفس نظام الاقتباسات، بدون أي مسار موازٍ. |
| **اللغة** | شرح الوحدات بيورّث لغة الشرح المختارة (`set_language` ⇒ `reloadNonce` ⇒ إعادة شرح الوحدة الحالية force). |
| **الموبايل** | bottom sheets زي ما هي (§1.1-b) — حقل الإدخال ظاهر دايمًا في لوحة المساعد (ارتفاعها = كامل منطقة المحتوى، مش شاشة صغيرة). |

```sql
-- db/135-lesson-unit-explanations.sql (المنفَّذة والتحقق منها على القاعدة الحية — additive فقط)
alter table public.lesson_content
  add column if not exists unit_explanations jsonb;
```

> **ملاحظة:** migration بتورّث RLS الجدول تلقائيًا — مفيش policies إضافية.

#### 3.2-e-2 موثوقية شرح الوحدات + عارض المحاضرة + طرق شرح (تحديث لاحق — المنفَّذ)

| البند | التنفيذ |
|---|---|
| **فشل التحقق مش 502** | في `explain_unit` (المسارين: عام/تفصيلي وتوليد الـ general لوضع التلخيصي): رفض `parseCitedExplanation` ⇒ إعادة محاولة **واحدة** بنفس الرسائل + رسالة تصحيحية (`unitCitedCorrectionMessage` — التزم بالاقتباس الحرفي). فشلت التانية ⇒ **fallback نصي** (`buildUnitTextMessages` — نفس البرومبت بدون قيد citations، `kind: "text"` + `fallback: true` مخزَّنة والراجعة) بدل خطأ 502 — الوحدات الصغيرة/الجداول/المعادلات ما تكسّرش الشاشة. المسار: `generateUnitEntry` في الراوت. |
| **«اشرح الكل» مايقفش** | `runExplainAll` في `UnitSlideExplorer`: كل وحدة فاشلة بتعيد المحاولة مرة بعد مهلة 2.5s، ولو فشلت تتسجّل في قائمة فشل **والباقي بيكمل** (ممنوع break). في النهاية: «اتشرح X من Y — فشل: أ، ب» + زر **أعد الفاشل** (نفس اللوب على الفاشلة بس). الـ progress (`explainAll.at/total`) وزر الإيقاف زي ما هما. |
| **عارض المحاضرة (split)** | `UnitSlideExplorer` بيعرض صفحة الـ PDF الأصلية جنب الشرح: رابط قراءة موقّع من POST `/api/files` بنفس عقد `openWorkspaceFile` — الـ `fileId` من `source_material.fileId` (بيتخزَّن في `set_source_material`) أو **fallback سيرفري** (`materialFileId` من GET — §3.2-e-3) أو مطابقة `material.fileName` مع `workspaceFiles` في LearnTab (الكلاينتية — آخر طبقة). عرض 3 حالات (شرح بس / مقسوم / صفحة بس) + تكبير ±25% — الـ iframe بـ `key={unit.number}` عشان `#page=N` يطبّق أكيد (تغيير hash على iframe قائم مش بيتطبق دايمًا). مفيش fileId ⇒ اللوحة تختفي بدون أخطاء. ممنوع أي مكتبة PDF. |
| **طرق الشرح (style)** | 5 أساليب فوق الأوضاع الثلاثة: `plain` (افتراضي) / `simple` (مبسّط جدًا) / `academic` (أكاديمي دقيق) / `examples` (أمثلة واقعية) / `qa` (سؤال وجواب) — تعليمات كل أسلوب سطر في هيدر `buildUnitMessages` (`unitExplanationStyleLine`). **المفتاح المركّب الموثَّق:** `mode__style__langSuffix` **مع حذف الأجزاء الافتراضية** — `general` (قديم/جديد نفس المفتاح ⇒ توافق خلفي) · `general__simple` · `general__bilingual` (plain+عربي+EN) · `detailed__academic__bilingual`. القراءة/التفكيك: `parseUnitExplanationStoreKey`. |
| **عربي + EN** | toggle «عربي + EN» في المستكشف بس (مش selector لغة الدرس — `explanation_lang`/CHECK مش متلمس): `langOverride: "bilingual"` في body ⇒ `UNIT_BILINGUAL_INSTRUCTION` — «اشرح بالعربية، واحتفظ بالمصطلحات العلمية والتعريفات الأساسية بالإنجليزية كما وردت في النص الأصلي». تخزينها لاحقة `__bilingual` في نفس المفتاح المركّب. |
| **fileId في المادة** | `source_material.fileId` (اختياري، jsonb متسامح) — بيتخزَّن في `set_source_material` لما المادة ملف، و`readSourceMaterial`/`buildSourceMaterial` بيرجّعوه. نص ملصوق ملوش (اللوحة تختفي). |

#### 3.2-e-3 إصلاح عرض المحاضرة — fallback سيرفري لـ fileId (المنفَّذ)

> **المشكلة الإنتاجية:** مواد مرفوعة **قبل** تحديث `set_source_material` بـ `fileId` ملهاش معرّف مخزَّن،
> والـ fallback الكلاينتي (مطابقة `material.fileName` مع `workspaceFiles` المفلترة بالمادة) بيفشل صامت
> ⇒ عارض المحاضرة (split) مبيظهرش أصلًا.

| البند | التنفيذ |
|---|---|
| **السيرفر (GET)** | في GET `/api/lesson-content` (بدون endpoint جديد): لو `source_material` موجود بدون `fileId` ⇒ بحث في جدول `files` (نفس الـ supabase client) على ملف للطالب `stage='ready'` بـ `file_name = material.fileName` ثم `original_name = material.fileName` (أعمدة GET /api/files الفعلية) — أول تطابق (الأحدث) بيكفي. |
| **الرد** | حقل جديد `materialFileId` في GET (إضافة بس — عقود الـ actions ما اتلمست). |
| **التحديث best-effort** | لو اتلقي معرّف: تحديث `source_material.fileId` **مرة واحدة، صامت عند الفشل** — عبر helper نقي `materialWithFileId` (`lib/lesson/source-material.ts` — بيدمج المعرّف في الـ raw jsonb بدون تغيير الأصل، مقصوص 64 حرف). |
| **الكلاينت** | `LearnTab` بيدمج `data.materialFileId` في نسخة `sourceMaterial` عند الـ boot (قبل أي استخدام) — والمطابقة الكلاينتية (`workspaceFiles` بالاسم) بقت **fallback تاني بعده**. اللوحة بتظهر فورًا مع أي ملف يتلقي. |
| **الاختبار** | `materialWithFileId` — unit tests في `lib/lesson/__tests__/source-material.test.ts` (دمج بدون mutation · رفض raw تالف/معرّف فاضي · round-trip مع `readSourceMaterial` · قص 64 حرف). |

#### 3.2-e-4 تحقّق تشغيلي كامل لرحلة المحاضرة + رسالة المادة الفاضية بدقة (المنفَّذ)

> **E2E حقيقي (ديسمبر 2025):** المستخدم شكى إن الملف مش بيظهر في صفحة الدرس. بدل فحص كود، اتتبّعت الرحلة كلها **بتشغيل فعلي** على قاعدة حية (مستخدم اختبار معزول + PDF 5 صفحات + dev server) — كل حلقة بدليل استدعاء/صف DB.

| الحلقة | الدليل التشغيلي الفعلي |
|---|---|
| **رفع** | `upload-ticket` 200 بـ fileId حقيقي → PUT للتخزين 200 → `complete` 200 (`stage='ready'`، `materialSynced: true`) → ظاهر في `GET /api/files`. |
| **حفظ** | `set_source_material` 200 — `lesson_content.source_material` في DB فيه `fileName` + `fileId` + 5 وحدات (استخراج فعلي). |
| **معالجة** | استخراج PDF (`unpdf`) وDOCX (`mammoth` → فقرات «فقرة 1..N») وملصوق نصي — كلهم 200 بوحدات صحيحة. |
| **عرض** | `GET` بيرجّع `sourceMaterial` + `materialFileId` — والـ **fallback سيرفري متحقَّق**: شيلنا `fileId` من الـ jsonb مباشرة ⇒ GET رجّع `materialFileId` من جدول `files` بالمطابقة وكتبه **write-back** في DB. الرابط الموقّع: HTTP 200 بـ `content-type: application/pdf` و**بدون** `content-disposition: attachment` ⇒ الـ iframe بيعرضه inline سليم. |
| **اختيار شريحة** | `unitStatuses` في GET بيرجّع ✅ للوحدة المتشرحة؛ الـ iframe بـ `key={unit.number}` + `src={signedUrl}#page=N` (remount يضمن الـ hash). |
| **شرح شريحة** | `explain_unit` (وحدة 2) — 200، `kind: "cited"` بـ AI حقيقي، واقتباساته متطابقة مع نص الوحدة نفسها (trigram similarity 1.00) مش المادة كلها، ومتخزّنة في `unit_explanations` (استمرارية: GET تاني بيرجّعها). |

**حالات الفشل (كلها 4xx برسائل عربية واضحة):** `complete` بمعرّف وهمي ⇒ 404 · نوع ممنوع ⇒ 400 · PDF نصه فاضي ⇒ 422 `MATERIAL_NO_TEXT` · **إصلاح رسالة:** الـ 422 كان بيتّهم «PDF ممسوح ضوئيًا» حتى للنص الملصوق — بقى **حسب المصدر** (ملصوق: «النص قصير جدًا (أقل من ١٢٠ حرفًا)…» · ملف: «النص المستخرج قصير جدًا… أو نصه قصير»).

### 3.2-f رحلة الدرس — بوابة المصدر + تجربة السلايدز + إنهاء الدرس (المنفَّذ)

> **قرارات مقفولة:** ممنوع endpoint جديد (كل حاجة actions جوه `/api/lesson-content`) ·
> ممنوع لمس عقود `/api/lesson-quiz/*` · ممنوع كوينز إضافية للإكمال (كوينز الكويز بس —
> محمية بالفهرس الفريد والسقف اليومي زي ما هما) · «فهمتها» localStorage بدون سيرفر ·
> اختيار مصدر الشرح بيتحفظ **ضمنيًا** بدون عمود جديد.

| المحطة | التنفيذ |
|---|---|
| **١ — بوابة مصدر الشرح (Source Gate)** | أول فتح لتاب Learn ومفيش شرح متولد ولا مادة مرفوعة ⇒ بطاقة «منين عايز نشرح لك الدرس ده؟» بدل التوليد التلقائي: «🤖 اشرحني بالذكاء الاصطناعي» (التوليد الحالي من الموضوع/الوصف — الجيت يختفي فورًا) أو «📚 اشرح من محاضرة/مصدر» ⇒ ٣ مسارات: رفع PDF/لصق نص (الموجود في LearnTab) · اختيار من مكتبة مساحة العمل (`workspaceFiles` — اعتماد الملف بنفس مسار `set_source_material`/الاستخراج) · المحاضرة المرتبطة (`LectureLinkModal`). **التحفظ ضمني:** `source_material` موجود = مسار المادة/المحاضرة · شرح متولد بدون مادة = مسار AI — ممنوع عمود جديد للاختيار. زر «تغيير مصدر الشرح» دايمًا ظاهر في صف شفافية المصدر ⇒ يعيد فتح الجيت بيحافظ على كل الحالة القديمة (مفيش مسح). لو فيه مادة مرفوعة من قبل الجيت مايظهرش — المستكشف يفتح مباشرة. لو فيه شرح AI وبعدين رفع مادة: تنبيه الـ stale القائم (`generatedAt < uploadedAt`) يقترح التحديث زي ما هو. |
| **٢ — تجربة السلايدز المتكاملة** | تحسينات `UnitSlideExplorer`: **زر «اشرح» منفصل جنب كل شريحة** في الشريط (غير المشرورة: «اشرح» ظاهر بوضوح · مشرورة: ♻ إعادة) — منفصل عن الاختيار. **«فهمتها ✓»** لكل شريحة (زر في صف الوحدة المعروضة + ✓ على الشريحة في الشريط) — تخزين localStorage `lesson-units-done:<dayId>` (`lib/lesson/units-done.ts` — بدون سيرفر) + شريط تقدم (X/Y) في هيدر المستكشف. **جسر الإنهاء:** اكتمل «فهمتها» لكل الشرائح (أو آخر شريحة وفهمتها) ⇒ CTA «خلصت؟ أنهي الدرس ✅» يفتح تاب الإنهاء. عارض الـ PDF الـ split زي ما هو. |
| **٣ — إنهاء الدرس (تاب جديد «إنهاء الدرس» 🏁)** | `FinishTab` في `StudioTabs` (keep-mounted زي الباقي): **بطاقة ملخص الرحلة** — شرائح متشرحة X/Y (من `unit_explanations` غير القديمة) · فهمتها Z (localStorage) · checkpoints صح/خطأ · آخر نتيجة كويز (`lesson_quiz_attempts`) · SRS مستحق — قراءة نقية بدون endpoint جديد. **الإنهاء بضغطة واحدة «🏁 أنهي الدرس»** ⇒ `action: "complete_lesson"` بإكمال `kind: "plain"` — **بدون اختبار وبدون كوينز** (قرار المستخدم: الاختبار القديم الإجباري اتشال من مسار الإنهاء؛ كويز الدرس اختياري في تاب «التدريب» ومكافأته من مسار الكويز الموجود بالسقف اليومي). **التخزين:** عمود `lesson_content.completion` jsonb (migration additive واحدة: `db/137-lesson-completion.sql` — **الرقم 136 متاخد بـ db/136-magic-style.sql** بنفس سابقة db/119): `{ kind: "quiz" | "plain", completedAt, quizAttemptId?, score? }` — العقود النقية في `lib/lesson/completion.ts`. **منع التكرار:** الـ action يقرأ الـ completion المخزَّنة الأول — لو صالحة يرجّعها `cached: true` بدون كتابة. GET بيرجّع `completion`. **بعد الإكمال:** شارة «درس مكتمل 🎉 {التاريخ}» في هيدر تاب الإنهاء + tag في تاب Learn (عبر `lessonCompletion` في الـ Provider). |

```sql
-- db/137-lesson-completion.sql (رحلة الدرس — محطة 3 — additive فقط، نفس نمط db/119/135)
-- ⚠️ الرقم 136 متاخد بـ db/136-magic-style.sql — الملف اتحرّك لـ 137.
-- ⚠️ محتاجة تشغيل يدوي في Supabase → SQL Editor (مش اتنفذت على القاعدة).
alter table public.lesson_content
  add column if not exists completion jsonb;
-- { kind: "quiz" | "plain", completedAt, quizAttemptId?, score? }
-- الإكمال بيتسجل مرة واحدة عبر action: complete_lesson — لو موجود بيرجع cached.
```

> الأعمدة بتورّث RLS الجدول تلقائيًا (owner-only من db/46) — مفيش policies إضافية.
> **ملاحظة تشغيلية:** `db/137` محتاج تشغيل يدوي في Supabase (زي باقي الـ migrations).
> **شارة الإنجازات:** مسار الكويز بيفضّل يغذّي نظام الإنجازات الموجود (`complete_study_day` ⇒
> حدث `study_completed`) زي ما هو — مفيش ربط جديد لأوسمة الإكمال (تم تجنّب توسيع النطاق).

### 3.3 سياسة التوليد والتخزين

| المبدأ | التفصيل |
|---|---|
| **ولّد مرة واحدة وخزّن** | نفس عقود `/api/lesson-content` الحالية (كاش → توليد → حفظ) بتتعمم على أي محتوى جديد (ملخصات/checkpoints). ممنوع أي مسار «توليد لحظي غير مخزّن» جديد. |
| **إعادة التوليد عند الطلب فقط** | زر «أعد التوليد» الموجود (`force=true`) — وزر واحد للدرس كله، مش لكل جزء. |
| **الفشل best-effort** | نفس فلسفة الراوت الحالي: فشل الحفظ ما يكسرش الشاشة (الكاش المحلي بيغطي الزيارة). |
| **RLS** | نفس النمط: owner-only على كل الأعمدة الجديدة (الأعمدة بتورّث RLS الجدول تلقائيًا — مفيش policies إضافية). |
| **`lesson_quiz_cache` (G7)** | الجدول موجود مع RLS وunique index (`db/lesson-quiz-cache.sql`) بس مش متنادى. الإصلاح: `/api/lesson-quiz` يحسب `content_hash` من `sha256(topic + subject + description + mode-content-length)`، يقرا الكاش الأول، ولّد بس لو مفيش صف — ويكتب بعد التوليد. (تفاصيل في §4.5). |

### 3.3-أ Adaptive Teaching Engine (المنفَّذ — المراحل 2 و3 و4 و5)

> **قرارات مقفولة:** ممنوع endpoint جديد (matching_cards جوه `/api/lesson-content`، وباقي
> الطرق خطوط prompt على البنى القائمة) · ممنوع migration · ممنوع مكتبات جديدة ·
> ممنوع مفتاح AI/بحث جديد · ممنوع لمس عقد lesson-quiz/postMessage/explanation_lang/CSP.

#### ١) بروفايلات التدريس (`lib/lesson/teaching-profile.ts` — نقي ومختبر)

| المكوّن | العقود |
|---|---|
| `detectContentType(text)` | `equations` · `code` · `clinical` · `narrative-dates` · `diagrams-references` · `plain` — عتبات واضحة، و`null` بصدق للنص الأقصر من `MIN_CONTENT_SAMPLE_CHARS` (40 حرفًا). |
| `detectTeachingProfile(subject, topic, contentSample)` | `medical` · `engineering` · `math` · `cs` · `humanities` · `general` — **حسب المادة + الموضوع** (الموضوع بوزن مضاعف) وعينة المحتوى بتكسر الجمود. طالب هندسة في مادة رياضيات ⇒ `math` لموضوع رياضي و`engineering` لموضوع دوائر. ملاحظة صدق: النص القصير مابيفسدش البروفايل — البروفايل يقدر يتحدد من المادة لوحدها، والـ `null` مخصوص لنوع المحتوى. |
| `TEACHING_PROFILES` | تعليمات تدريس حقيقية لكل بروفايل (طبي: ربط تركيب بوظيفة + حالات سريرية + جداول مقارنة · هندسي: اشتقاق + خطوة بخطوة + وحدات وأبعاد · رياضيات: الفكرة قبل القانون + سبب كل خطوة + أخطاء شائعة · CS: كود + تحليل سطر بسطر + مقارنة خوارزميات · إنسانيات: السياق + شواهد النص بدون اختلاق اقتباسات). |
| `teachingSystemPrompt(profile, contentType, lang)` | يترجمهم لتعليمات system — `null` لـ general+plain (مفيش حقن زايد). |

**الربط:** كل برومبتات `/api/lesson-content` (unit/lesson/summaries/flashcards/checkpoints/labs/matching) بياخدوا
`teachingSystemPrompt` فوق تعليمات اللغة — و`explain_unit` بيحسب الـ hint من نص كل وحدة بنفسها. `tutorContext`
بيحمل البروفايل + نوع المحتوى + سطر «اشرح بطريقة تخصص {المادة}» بدون أي تعديل على عقد `/api/unified-ai`.

#### ٢) الاسترجاع الهجين (`lib/lesson/retrieval.ts` — نقي ومختبر)

- `rankUnits(query, units, opts)`: تطابق كلمات (بعد تطبيع عربي/إنجليزي + stopwords) + trigram (مقسوم على max لمنع درجات زائفة) + مكافأة عناوين/مصطلحات bold ⇒ top-K مع الأرقام/الصفحات ودرجة الصلة.
- **الربط الاقتصادي:** سؤال المساعد بيستدعي `retrievalContextLine` بمقتطفات أعلى 2-3 وحدات صلة بأرقامها — **بدون إرسال المادة كلها**.
- **أوضاع المصدر الثلاثة** (`lib/lesson/source-mode.ts`): selector في مساعد Magic — «من محاضرتي 📄 / مصادر خارجية 🌐 / اربط الاثنين 🔗» — `sourceModeLine` في tutorContext: الأولوية للمصدر + مرجع الشريحة + تنبيه صريح «دي معلومة إضافية من خارج محاضرتك» + ممنوع اختلاق محتوى. الحالة في provider + `localStorage` (`lesson-source-mode:<dayId>`).

#### ٣) طرق الشرح التفاعلية (المرحلة 3)

| الطريقة | التنفيذ | `suitableFor` |
|---|---|---|
| **Matching Cards** | action `matching_cards` جوه `/api/lesson-content` (نفس نمط flashcards — تخزين مدمج في `questions` jsonb بدون migration) + لوحة ضغط مطابقة في أدوات المذاكرة (`MatchingCards.tsx`). الخلط حتمي (دوران ثابت) للاختبار. | الكل |
| **حل معايا** | `GUIDED_LAB_INSTRUCTION` في Labs القائم: الخطوة الجاية بس + تصحيح بعد محاولة الطالب — بدون كشف الحل مباشرة. | math/engineering/cs |
| **اسألني أسئلة** | وضع مدرّس في المساعد: `tutorQuizMode` + `QUIZ_ME_TUTOR_LINE` في tutorContext + localStorage (`lesson-quiz-me:<dayId>`). | الكل |
| **اختبر نقاط ضعفي** | `WeakPointsQuiz.tsx` — قراءة weaknesses الموجودة (attempts آخر 5 + checkpoints عبر `extractWeakQuestions`/`extractWeakFromCheckpoints`/`mergeWeakPoints`) + prop اختياري `focusWeakPoints` في LessonQuiz بيدمج في description المبعوت (بدون لمس عقد `/api/lesson-quiz`). | الكل |
| **اشرح بالرسم** | إعادة استخدام Mind Map + زر يطلب مخططًا نصيًا من Magic. | humanities/medical |

**الظهور الذكي:** `methodsForProfile`/`isMethodSuitable` بيقلّوا قائمة أدوات المذاكرة حسب بروفايل المادة —
الطريقة المش مناسبة متتعرضش أصلًا (تطبيق محلي في `StudyToolsDock.tsx`).

> **⚠️ إصلاح متعلق (اتكشف بالتحقق التشغيلي):** مصادر التوليد المشتق (summaries · flashcards · matching_cards)
> كانت بتقرا `stored.cited`/`stored.modes` بس — ودول فاضيين في **مسار المادة** (الشرح بيتخزن وحدة وحدة في
> `unit_explanations`). اتضافت طبقة ثالثة بالترتيب: `unit_explanations` (cited أو text) — فالأدوات المشتقة
> تشتغل على دروس المادة فعلًا بدون endpoint أو migration.

#### ٤) تكامل المصادر (المرحلة 4)

- قسم الفيديو في خطوة «افهم» بقى **«🔗 مصادر إضافية»** (مطوي — مش أداة منفصلة) بنفس بوابة الصلة و«ليه اتيرشح».
- **توصيات Magic:** لما فيديو مفتوح، tutorContext بيحمل تعليمات صريحة يقترح «شوف الفيديو ده للجزء X» مرتبطًا بالقسم/التوقيت الحالي.
- **بحث خارجي/أكاديمي:** الـ infra موجود فعلًا (`lib/ai/web-search.ts` عبر Tavily — موصول بـ `/api/unified-ai` و`action-runner` بدون مفتاح جديد) — اتأكد تشغيليًا بمفتاح المستخدم: `node scripts/verify-tavily.mjs` ⇒ **Tavily: OK ✓** (نداء بحث عربي حقيقي بنتائج). مسار «مصادر خارجية 🌐» في المساعد بيستخدمه.

#### ٥) الجودة والتكلفة (المرحلة 5)

**مصفوفة الاختبار التعليمية** (`node scripts/education-quality-matrix.mjs` — تصنيف واسترجاع نقيين + نداءات AI حقيقية بـ gpt-oss-20b):

| العينة | التصنيف (profile/type) | الاسترجاع | AI: دقة وملاءمة التخصص | AI: استناد للمصدر | AI: وضوح |
|---|---|---|---|---|---|
| طبي (قصور القلب) | ✓ medical / clinical | ✓ وحدة القلب تتصدر | ✓ (ربط وظيفة/سريري + citation شريحة 2) | ✓ | ✓ |
| رياضيات (التفاضل) | ✓ math / equations | ✓ | ✓ (خطوات + سبب) | ✓ | ✓ |
| هندسة (دائرة RL) | ✓ engineering / equations | — | — | — | — |
| CS (بحث ثنائي) | ✓ cs / code | — | — | — | — |
| أدبي/تاريخ (1882) | ✓ humanities / narrative-dates | — | — | — | — |
| هندسة في رياضيات | ✓ math (من الموضوع) | — | — | — | — |
| نص قصير بصدق | ✓ profile من المادة + type=null | — | — | — | — |
| سؤال خارج المحاضرة (وضع 📄) | — | — | — | ✓ تنبيه صريح بدون اختلاق | — |
| سؤال مفهوم ⇒ وحدته | — | ✓ 3/3 (top-1 صحيح) | — | — | — |

نتيجة تشغيلين متتاليين: **تصنيف 7/7 · استرجاع 3/3 · AI 3/3** (النداءات على Groq بموديل الشات الاقتصادي نفسه).

**جدول الكلفة (عملية → موديل → ملاحظة):**

| العملية | موديل (TASK_MODEL_PREFERENCE) | ملاحظة كلفة |
|---|---|---|
| شرح الوحدة/الدرس | `openai/gpt-oss-120b` (استدلال — explain) | أقوى موديل لأن الشرح احتياج تفكير — مخزّن بعد أول توليد («ولّد مرة وخزّن») |
| matching_cards · flashcards · summaries · checkpoints | `openai/gpt-oss-20b` (chat/flashcards — اقتصادي) | موديل سريع غير استدلالي — التخزين المدمج في `questions` jsonb يمنع إعادة الدفع |
| سؤال المساعد | `openai/gpt-oss-20b` (chat — اقتصادي) | الـ retrieval بيمنع إرسال المادة كلها — مقتطفات 2-3 وحدات بس |
| كويز الدرس | `openai/gpt-oss-20b` (exam_generation — اقتصادي) | cache موجود (`lesson_quiz_cache`) + focusWeakPoints بيوجه بدون تكلفة إضافية |
| بحث خارجي 🌐 | Tavily (مفتاح موجود) | `isWebSearchConfigured` — بدون مفتاح الرد يكمل عادي بدون بحث |

**usage context:** كل العمليات الجديدة (`matching_cards` وغيرها) بتمرّ على نفس `resolveUsageRequestContext`
+ `recordAiOperation` المشتركين في الراوتر — مفيش مسار توليد خارج المحاسبة.

**التحقق التشغيلي (DoD):** `npx tsc --noEmit` نضيف · `npx eslint` على المتغيّر نضيف · `npx --no-install vitest run lib/lesson` ⇒ **285 ناجح** · نداءات AI حقيقية في مصفوفة الجودة أعلاه · **جلسة اختبار معزولة كاملة** (`node scripts/adaptive-engine-runtime-verify.mjs` — مستخدم مجهول + درسان حقيقيان في DB طبي/رياضي + dev server + نداءات HTTP حقيقية + تنظيف مثبَّت): **9/9** — set_source_material ×2 (200) · explain_unit طبي/رياضي (200 بنكهة بروفايل مختلفة فعلًا في الرد) · بوابة المصدر تحجب التوليد الكامل للمادة (400 بالتصميم) · matching_cards (200 · أزواج متطابقة مفحوصة بـ `isMatchCorrect`) · retrieval top-1 صحيح · سؤال مساعد بـ RAG بيجاوب من الوحدة الصحيحة (200).

---

## 4. عقود الربط (Integration Contracts)

### 4.1 AI Tutor — شات واحد بس، lesson-scoped

| البند | العقد |
|---|---|
| **المكوّن** | `UnifiedChat` واحد، **نفس الحالة نفس المحادثة** (المحادثة بتعيش في الـ provider، مش في المكوّن — التفصيل في §6 م4). **⚠️ محدَّث — «شاشة واحدة، طبقة واحدة»:** المساعد بقى **لوحة Dock مقسومة** (`DockPanel` §1.1-b — بديل النافذة العائمة) + تاب Tutor المنفصل اتشال من `StudioTabs` — والـ DOM بتاع الشات بيفضل mounted وبيتنقل لسلوتة اللوحة (`studio-tutor-dock-slot`) بدون فقدان state. |
| **G4** | ✅ متصلّح (`lib/magicly-ai.ts:54-76` بيقرا object الدرس). إلزامي في P1: regression test يثبت إن `shortText({title, subject, content})` بيرجّع العنوان مش `""`. |
| **G5** | ✅ متصلّح (شات «سؤال وجواب» اتشال). إلزامي في P1: إن الصفحة ما تعملش أي استدعاء تاني لـ `/api/chat`. |
| **الإدخال** | نفس الـ props الحالية + `studioContext` (§2.4). السيرفر `/api/unified-ai` مايتغيرش في P1. **جولة UX (M2):** `initialContext` بيحمل `language: "ar" \| "en"` + سطر اللغة — الـ Tutor يرد بلغة الشرح المختارة (بدون تعديل عقد السيرفر). |
| **الممنوع** | أي endpoint شات جديد. أي systemInstruction من الكلاينت (متروكل — السيرفر هو اللي بيبنى الـ prompt). |

### 4.2 YouTube — video-server الحالي + طبقة توصيات + توقيت

> **⚠️ محدَّث في P2 — مطلب «الفيديوهات المرتبطة فعلًا»:**
> 1. **بحث يدوي:** input في `VideoCenter` بيبعت كلمات الطالب كما هي لـ
>    `POST /api/lesson/video` بحقل `query` (نفس الراوت — مفيش endpoint جديد).
>    مسار البحث اليدوي بيتفلتر ضد الفوضى (ترفيه/مدة) بس — **من غير بوابة الصلة**،
>    لأن كلام الطالب هو المرجع.
> 2. **اقتراح AI واعي:** `buildYouTubeQuery` بتبني الاستعلام من **المادة + الموضوع
>    الاتنين** (كانت واحدة بدل التانية — مصدر الاقتراحات العامة) + سياق الـ profile
>    (stage/grade/track) الموجود فعلًا في الصفحة.
> 3. **بوابة الصلة (relevance gate):** قبل عرض أي ترشيح من اقتراحات الـ AI،
>    `filterRelevantVideos` (`lib/lesson/video-relevance.ts`) بتحسب الصلة بين
>    (العنوان + الوصف) و(موضوع الدرس + المادة) بعد التطبيع العربي
>    (`normalizeForMatch`). القاعدة: المفردة الأساسية للموضوع لازم تظهر **أو**
>    تداخل واضح (كلمتين من الموضوع **أو** كلمة موضوع + كلمة مادة). اللي فشل
>    **بيتشال من العرض تمامًا** — البوابة مطبّقة على السيرفر على كل مستويات
>    الـ fallback chain (بما فيها الـ hardcoded) وقبل الكاش. مفيش خط AI إضافي —
>    الـ heuristic النصّي كافي ومتاختبر في `lib/lesson/__tests__/video-relevance.test.ts`.
> 4. **شفافية:** كل ترشيح عليه «ليه اتيرشح» (نص `reason` المولّد من البوابة) +
>    زر «مش مناسب» بيشيل الترشيح من العرض في الجلسة الحالية.
>
> **⚠️ محدَّث في P3 — YouTube Intelligence:**
> 5. **حفظ الفيديو المختار:** أول تشغيل لأي فيديو ⇒ `POST /api/lesson-content`
>    بـ `action: "set_video"` يخزّنه في `lesson_content.video` (jsonb — migration
>    مجمّعة واحدة `db/119-lesson-studio.sql`، الرقم اتحرّك من 48 لأنه وكل الأرقام الللي بعده متاخدة).
>    `ensureVideoLoaded` لو لقى فيديو محفوظ ⇒ **skip البحث تمامًا** — والطالب
>    يقدر يدوّر يدويًا في أي وقت (البحث اليدوي بيحفظ برضه عند التشغيل).
> 6. **محاذاة الأقسام بتوقيت الفيديو:** GET `/api/lesson-content` بيرجّع
>    `videoTByHeading` — كل عنوان قسم من الشرح بيتطابق مع مقاطع التفريغ
>    (`alignHeadingsToTranscript` في `lib/lesson/video-align.ts`، عتبة 0.5 بعد
>    التطبيع العربي). اللي مالوش تطابق كافي بيرجع `null` بصدق.
> 7. **تنقل قسم↔فيديو (بدون enablejsapi):** من الـ Navigator زر ⏱ بجانب القسم
>    المتحاذى بيفتح `watchUrl + &t=<seconds>` في تاب جديد؛ ومن مركز الفيديو
>    قفزة من الفيديو للقسم في تاب الشرح (scroll للـ anchor).

| البند | العقد |
|---|---|
| **المصدر** | `POST /api/lesson/video` → `getLessonVideoCandidates` (`lib/lesson/video-server.ts`) — مايتغيرش. |
| **الطبقة الجديدة** | `VideoRecommendations` بتقسّم الـ `candidates` الراجعة لـ ٤ أرفف حسب `duration` (الموجودة في الـ candidate) و`reason`: **Best Match** (أول candidate + reason «الأكثر ملاءمة») / **Quick** (مدة ≤ 10 دقايق تقريبًا) / **Deep** (≤ 30+ دقيقة) / **Practical** (ليه عنوان/وصف فيه كلمات تطبيق — heuristics بسيطة، بدون AI في P1). تصنيف رخيص client-side — مش نداء جديد. |
| **الاختيار يتحفظ** | أول ما الطالب يشغّل فيديو ⇒ `lesson_content.video = { video_id, kind, ... }` (عبر POST خفيف لـ `/api/lesson-content` بـ `action: "set_video"` — إضافة صغيرة للراوت الموجود). الفتح الجديد بيقرا الصف ده قبل ما يدور. |
| **التوقيت** | **بدون `enablejsapi`** (قرار §7-1): الـ checkpoints/روابط الأقسام بتفتح `watchUrl + &t=<seconds>` — `watchUrl` موجود فعلًا في كل candidate (`video-server.ts:71`). «آخر توقيت» في الـ context ييجي من الـ transcript مواقع الأقسام (P3)، وفي P1 يفضل `null` بصدق. |
| **المخفي افتراضيًا** | `video.open = false` عند التحميل. الفيديو بيتفتح بضغطة (من Navigator أو زر Video Center) — بيوفر استعلام البحث لحد ما الطالب يطلبه فعلًا. |

### 4.3 Notebook — إضافة محتوى بـ Preview + Undo

> **⚠️ محدَّث — «شاشة واحدة، طبقة واحدة»:** `NotebookPanel` بقى يعيش على **اللوحة المقسومة المشتركة `DockPanel`** (§1.1-b) بدل النافذة العائمة الممسوحة: تقسيم 60/40 جنب المحتوى + **ملء الشاشة** (⤢) + إغلاق. **الموبايل (< lg):** bottom sheet زي ما هي. **الاستمرارية:** الحالة في الـ provider (لوحة واحدة مفتوحة في نفس الوقت) — مفتاح `lesson-float:*` القديم بقى يتيم (مفيش قارئ).
> - وظيفة الـ postMessage (append/undo) **زي ما هي بالظبط** — القرار المقفول §7.1-2 ما اتلمسش.

| البند | العقد |
|---|---|
| **الآلية** | `NotebookPanel` بيلفّ `/notes` في iframe same-origin (نفس نمط `NotesSplitPanel` الموجود — التخزين IndexedDB والقفل والكوتة شغالين زي أي تبويب). |
| **الإضافة** | أي «أضف للنوتة» (من الشرح/الفيديو/الملخص) ⇒ `queueNotebookDraft({ title, body, source })` ⇒ الـ Panel بيعرض **Preview** (النص اللي هيضاف + المصدر) ⇒ موافقة ⇒ `postMessage` للـ iframe بإجراء `magicly:append-note` ⇒ **Undo** (زر بيرجّع آخر إضافة — بيتخزن آخر draft في الـ provider لحد إغلاق الـ panel). |
| **اللمسة المعتمدة في `NotebookEditor.tsx`** | ✅ قرار المستخدم (§7.1-2): listener واحد (~20 سطر) في `components/notes/NotebookEditor.tsx` — يسمع `magicly:append-note` **من نفس الأوريجين فقط** (فحص `event.origin === window.location.origin`) ويتجاهل أي رسالة تانية (حدث غير معروف / payload أكبر من الحد). دي **اللمسة الوحيدة المسموحة** في ملفات الـ notes في P1. |
| **النوتة المرتبطة بالدرس** | **P4 — في الداتابيز بدل localStorage:** آخر نوتة معتمدة بتتحفظ في `lesson_content.notes` jsonb (عمود من `db/119-lesson-studio.sql`) بـ `action: "save_note"` — استرجاع في boot (GET) وحفظ عند الموافقة، والـ undo بيمسح الربط المخزَّن. قرار موثّق: النوتة نفسها فا إلها جدول notes كامل (كان هيطلب migration تاني) — اللي اتنقل للداتابيز هو **ربط آخر إضافة بالدرس** (زي وظيفة localStorage بالظبط بس دائم وعبر الأجهزة)، ووثيقة النوتة نفسها فا عايشة في `/notes` (IndexedDB). |
| **حوّل لـ Flashcard/MCQ (P4)** | قائمة «أضف للنوتة» بقيت كاملة: Flashcard/MCQ بيتولّدوا بنداء AI اقتصادي (`action: "convert_note"` في `/api/lesson-content` — كاش in-memory «ولّد مرة» لكل نص) والناتج **نص منسق** بيدخل النوتة بنفس `magicly:append-note` الموجود — بدون أي تعديل في `NotebookEditor` (القرار المقفول). Mind Map فضلت «جاي قريبًا». |
| **الملخصات بأشكالها (P4)** | `action: "summaries"` — نداء AI **واحد مجمّع** بيطلّع الأشكال الأربعة (`quick/detailed/academic/exam_revision`) من الشرح المخزّن (cited الأول وإلا الأوضاع) وبيتخزنوا في `lesson_content.summaries` jsonb — «ولّد مرة وخزّن» + «أعد التوليد» بإصدار جديد. العرض في تاب Learn تحت الشرح مع «حوّل الملخص». |

### 4.4 Practice — الاختبار + الكاش + Flashcards

| البند | العقد |
|---|---|
| **الاختبار** | نفس المنطق الحالي: `POST /api/lesson-quiz` → `lesson_quiz_attempts` → `POST /api/lesson-quiz/submit` → `complete_study_day`. مكوّن `LessonQuiz` بينقل الكود كما هو. |
| **G7 — الكاش** | `/api/lesson-quiz` يبقى: hash(المعاملات) → قراية `lesson_quiz_cache` → hit ⇒ رجّع `questions` + `cached: true` (من غير احتياطي كريدت) → miss ⇒ ولّد ⇒ اكتب الكاش ⇒ كمّل مسار الـ attempts زي ما هو. **مايغيرش شكل الرد** — الكلاينت يفضل شغال بلو كود. |
| **Flashcards** | **P5 — منفَّذ:** التوليد من الشرح المخزّن (cited الأول) بنداء AI واحد مجمّع — `action: "flashcards"` في `/api/lesson-content` — ويخزّن في `lesson_content.questions` jsonb (عمود جاهز من db/46): `{ flashcards: [{front, back}], generatedAt }`. العرض في تاب التطبيق (`FlashcardsPractice`): كارت يتقلب بضغطة + «للنوتة» كنص منسق بدون AI + «كروت جديدة» (إعادة توليد صريحة). |
| **نقاط التحسين (P5)** | من `lesson_quiz_attempts` (جدول موجود) — حساب **نقّي على الكلاينت** (`extractWeakQuestions` في `lib/lesson/weaknesses.ts`): آخر ٥ محاولات للدرس، الأسئلة اللي إجابتها غلط بتظهر في الـ Navigator (حد أقصى ٤) مع زر رايح لتاب التطبيق — بدون أي endpoint جديد. |
| **البوابة** | الاختبار يفضل بوابة الإكمال (يوم الوحيد الإجباري) — checkpoints اختيارية (قرار التدقيق §5-5). |

### 4.5 Progress — study_days + Smart Resume

| البند | العقد |
|---|---|
| **الإكمال** | زي ما هو تمامًا: `complete_study_day` RPC + `activity_log` + الاحتفال (مايلمسش). |
| **Smart Resume** | `lesson_content.resume` (§3.2): آخر تاب/قسم/فيديو بتتحدث debounced، والـ Navigator بيعرض «كمّل من حيث وقفت» + زر مباشر. لو مفيش resume ⇒ أول تاب = Learn. |
| **تقدّم الأقسام** | P1: عدّاد بسيط (الأقسام اللي عدّى عليها الطالب بـ scroll/interaction) في الـ Navigator. الحساب الذكي لمستوى الفهم = P2. |

> **⚠️ محدَّث — جولة UX (M3) — إعادة تسمية الدرس:** القرار الموثّق — `study_days` **per-user** (عمود `user_id` + RLS owner-only)، فيعديل `title` **و`topic`** معًا مباشر بدون أي migration أو override في jsonb (`topic` بيستخدمه dashboard الـ TodayFocus كـ `title || topic` — لو اتسيب قديم الاسم بيتضاعف). التنفيذ: زر ✏️ بجانب العنوان في `LessonHero` → تعديل inline (Enter/blur حفظ، Esc إلغاء) → trim + حد 200 حرف → تحديث الصف بسياسة الملكية → `setDayRow` في الصفحة، فالاسم الجديد بيتغذى فورًا في Breadcrumb وNavigator وسياق الـ Tutor من نفس الـ state.

---

## 5. AI Orchestration Layer

**المبدأ:** ما فيش orchestration runtime جديد — التصنيف موجود فعلًا في `lib/ai/routing.ts` (`routeCandidates(task)` سطر 378 + `TASK_MODEL_PREFERENCE` + `TASK_CAPABILITIES`) و`/api/unified-ai` بياخد `task` ويصنّف الـ intent بـ `classifyChatIntent`. اللي محتاجه الـ Studio هو **التزام**: كل مهمة تتبعت بالمهمة الصح للراوت الصح.

| # | المهمة (ال Studio task) | الراوت / المسار | الـ task الحالي | تصنيف الموديل | الحالة |
|---|---|---|---|---|---|
| O1 | شرح بمستوى (أوضاع/مستويات) | `POST /api/lesson-content` | `chat` | **قوي** (شرح طويل ماركداون) | موجود |
| O2 | شرح مبني على التفريغ + Citations | `POST /api/lesson-content` (linked) | `chat` | **قوي** (تحقق اقتباس صارم) | موجود |
| O3 | أسئلة الاختبار | `POST /api/lesson-quiz` | `chat` | **اقتصادي** (JSON قصير منظم) | موجود — إصلاح G7 يقلل نداءاته |
| O4 | شات الـ Tutor | `POST /api/unified-ai` | intent-based (quiz/summarize/review/explain) | حسب الـ intent — اقتصادي للمحادثة البسيطة | موجود |
| O5 | استعلام بحث الفيديو | `getYouTubeQuery` داخل `/api/lesson/video` | AI تحويل موضوع → query | **اقتصادي** | موجود — يتقل مع حفظ الفيديو المختار (§4.2) |
| O6 | ملخصات بأشكالها (P4) | `POST /api/lesson-content` (action جديد `summaries`) | `chat` | **اقتصادي** (تلخيص من نص موجود) | جديد — P4 |
| O7 | checkpoints لكل قسم (P2) | `POST /api/lesson-content` (action جديد) | `chat` | **اقتصادي** | جديد — P2 |
| O8 | تحويل جزء → Flashcard/MCQ/Mind Map (P5) | `/api/ai/generate` أو action في lesson-content | `chat` | **اقتصادي** | جديد — P5 |
| O9 | Teaching Engine واعي بالسياق (P2) | `/api/unified-ai` (مهمة `teach`) | task جديد اختياري | قوي | جديد — P2 |

قواعد صارمة للـ orchestration:

1. **ممنوع endpoint جديد** غير ما الطور يستدعيه — الأولوية دايمًا action جوه `/api/lesson-content` (الراوت ده أصلاً هو «بوابة محتوى الدرس»).
2. **كل نداء توليد لازم ياخد طريق «ولّد مرة وخزّن»** — مفيش مسار جديد بيتولّد لحظيًا وبيضيع.
3. **التصنيف الاقتصادي/القوي بيتطبق عبر `routeCandidates(task)`** — لو احتجنا تفضيل موديل اقتصادي لمهمة، بنضيفها في `TASK_MODEL_PREFERENCE` مش بـ model صريح من الكلاينت.
4. **الرصيد:** كل نداء بيعدّي على نفس الحراسة الحالية (`guardAiAccessAndReserve` / `recordAiOperation`) — مفيش استثناء للـ Studio.
5. **لغة التوليد (جولة UX — M2):** كل مهام التوليد (O1/O2/O6/O7/O8) بتاخد تعليمة اللغة الصريحة من `lib/lesson/language.ts` (`systemPromptFor` / `langPhrase` / `languageHint`) — لغة الشرح المختارة بتحكم الشرح والمصطلحات والملخصات والـ outline — بدون endpoints أو رصيد إضافي.

---

## 6. خطة P1 التنفيذية (Unified Workspace)

> **نطاق P1:** الهيكل (Studio shell + التابات) + Navigator + Context + حفظ التقدم (Resume) + التأكد من إصلاح G4/G5 + الفيديو مخفي افتراضيًا.
> **متوافق مع أطوار التدقيق:** P1 = تطبيق Phase 1.1/1.2 الموجودين جوه شكل تابات — **مش** بيلمس التوليد ولا الـ citations ولا الـ CSP.
> **الترتيب:** كل مهمة قابلة للتسليم لوحدها، والصفحة تشتغل بعد كل واحدة.

### P1-1 — استخراج قسم الاختبار لمكوّن مستقل (تأسيس قبل القص)

- **الملفات:** جديد `app/lesson/[dayId]/studio/practice/LessonQuiz.tsx` · تعديل `app/lesson/[dayId]/page.tsx` (استيراد بدل الكود inline، سطر ~690-900 + قسم العرض 1318-1462).
- **الشغل:** انقل state وlogic الاختبار (توليد/إجابات/تسليم/إكمال/احتفال) كما هو حرفيًا — بدون أي تغيير سلوك. المكوّن يستقبل props: `dayId, topic, subject, description, xpReward, isCompleted, onComplete` ويرفع الأحداث.
- **معيار القبول:** الاختبار بيشتغل زي ما هو (توليد → إجابة → سلّم → تصحيح سيرفري → إكمال + XP + كوينز + احتفال). `npm run typecheck` نضيف.
- **المخاطر:** منخفضة — نقل محايد. خطورة وحيدة: فقدان حالة `quizAttemptId` — لازم تتنقل مع المكوّن.

### P1-2 — نقل SmartContentViewer لمكوّن LearnTab

- **الملفات:** جديد `studio/tabs/LearnTab.tsx` · تعديل `page.tsx` (حذف التعريف inline، سطر 118-565).
- **الشغل:** انقل `SmartContentViewer` + `LinkedCitedView` + `renderMarkdownLite` كما هي. كل الـ props (topic/subject/edu/dayId) تفضل نفسها. أضف wrapper بيقدّم `SpecializationTools` وقسم الموارد (resource_links + المقترحة) كأقسام تحت الشرح.
- **معيار القبول:** الشرح بالأوضاع الأربعة بيشتغل، الربط/الفصل/إعادة التوليد بيشتغلوا، Citations والـ `LectureAudioPlayer` بيشتغلوا، الموارد بتشتغل.
- **المخاطر:** منخفضة — نقل محايد لمكوّن كبير (450 سطر). راجع الـ imports (الصفحة فيها eslint-disable للـ any — يفضل داخل الملف المنقول).

### P1-3 — LessonStudioProvider + StudioShell + التابات الخمسة

- **الملفات:** جديد `studio/LessonStudioProvider.tsx` · `studio/StudioShell.tsx` · `studio/StudioTabs.tsx` · `studio/tabs/{VideoCenterTab,NotesTab,PracticeLabTab,TutorTab}.tsx` · تعديل `page.tsx` (يبقى shell بيحمّل الدرس ويركّب الـ provider + الشل).
- **الشغل:**
  - الـ Provider بالشكل في §2.2 — الحالة في React context، والـ data-loading الحالي بيفضل في `page.tsx` وبيمرّر النتيجة كـ props للـ provider.
  - `StudioShell`: header (Breadcrumb + UnitProgress + Hero مختصر) + grid `lg:grid-cols-[auto_1fr]` (Navigator | Tabs) + الـ AI Panel كـ `fixed`/داخل الـ grid على `xl+`.
  - التابات: Learn (P1-2) · Video (مخفي الفيديو، زر فتح — §4.2) · Notes (يفتح NotebookPanel) · Practice (LessonQuiz من P1-1) · Tutor (UnifiedChat كامل).
- **معيار القبول:** التابات الخمسة بتفتح وبتقفل من غير فقدان state (الشرح المحمّل بيفضل، المحادثة بتفضل، الفيديو المختار بيفضل). الموبايل: تابات علوية + bottom bar. مفيش استدعاء جديد لـ `/api/ai/generate` أو `/api/chat`.
- **المخاطر:** متوسطة — أكبر مهمة في P1. خطر شائع: re-mount التابات بيمسح state (الحل: الـ tabs بـ CSS `hidden` مش unmount — نفس نمط AnimatePresence الحالي). خطر: UnifiedChat مكتوب بحجم ثابت — لو ضغط الحجم صعب، ابدأ بالـ Tutor tab كامل والـ Panel المصغّر يتأجل لآخر P1.

### P1-4 — StudyNavigator + تقدّم الأقسام + Smart Resume

- **الملفات:** جديد `studio/navigator/StudyNavigator.tsx` · تعديل `LessonStudioProvider` (resume logic) · migration صغير أو تأجيل عمود `resume` (شوف المخاطر).
- **الشغل:** قائمة أقسام الدرس مستخرجة من الشرح المخزّن (headings الـ `cited_explanation` أو `##` headings من markdown الأوضاع) + حالتها (مقروء/الحالي/جاي) + نقاط الدرس (LessonProgressPanel data) + «كمّل من حيث وقفت». الـ resume يتحفظ في `localStorage` في P1 (key `lesson-resume:<dayId>`) — عمود `lesson_content.resume` في الداتابيز يتأجل لـ P2 عشان P1 يفضل من غير migration.
- **معيار القبول:** فتح الدرس بعد ما سابته ⇒ النيڤيجيتر بيعرض آخر تاب/قسم وزر «كمّل» بينقلك هناك. التقدم بيتحدث من غير أي نداء شبكة إضافي في P1.
- **المخاطر:** منخفضة (localStorage). الخطر المؤجل: المزامنة بين الأجهزة — مقصود تتأجل لـ P2 مع عمود `resume`.

### P1-5 — الفيديو المخفي افتراضيًا + Video Center + طبقة التوصيات

- **الملفات:** جديد `studio/video/{VideoCenter,VideoRecommendations,MiniVideoPlayer}.tsx` · تعديل `page.tsx` (البحث يبقى **lazy** — يتندى أول ما الطالب يفتح تاب الفيديو أو يضغط «شغّل فيديو»، مش على تحميل الصفحة).
- **الشغل:** تحميل الـ candidates عند أول فتح للتاب (تمرير نفس payload الموجود في `page.tsx` سطر ~490). `VideoRecommendations` تقسّمهم لـ ٤ أرفف (§4.2). `MiniVideoPlayer` floating يحفظ الفيديو لو الطالب بانى التاب. **بدون `enablejsapi`** — روابط التوقيت `&t=` بس.
- **معيار القبول:** الصفحة تفتح **بدون أي نداء** لـ `/api/lesson/video`. فتح الفيديو ⇒ شغّال جوه الصفحة. التنقل بين التابات والفيديو شغّال ⇒ Mini Player يظهر. قفل الفيديو ⇒ يختفي. مفيش أي CSP جديد.
- **المخاطر:** منخفضة. واضح: تأجيل البحث بيبطئ أول فتح للتاب (قابل للقبول — skeleton موجود في LessonVideoPlayer). MiniPlayer بـ iframe تاني ⇒ تحميل مزدوج لنفس الفيديو لو اتنين ظاهروا — الحل: واحد بس ظاهر في المرة (الشل يبدّل بينهم).

### P1-6 — Notebook Panel + الحقن بالـ postMessage (قرار مقفول §7.1-2)

- **الملفات:** جديد `studio/tools/{NotebookPanel,AddToNotebookMenu}.tsx` · **لمسة معتمدة:** `components/notes/NotebookEditor.tsx` (listener الـ postMessage — ~20 سطر).
- **الشغل:** panel iframe لـ `/notes` (نفس نمط NotesSplitPanel) + قائمة «حوّل لـ» فوق النص المحدد/الشرح: Note (شغّال في P1 — queueDraft + Preview + Undo) · Flashcard / MCQ / Mind Map (**disabled بالتسمية «جاي قريبًا»** — stubs لـ P4/P5).
- **الحقن:** بعد موافقة الـ Preview، الـ Panel يبعت `postMessage(iframe.contentWindow, { type: "magicly:append-note", payload }, same-origin)` — والـ listener في `NotebookEditor.tsx` بيفحص `event.origin` (نفس الأوريجين فقط) + نوع الحدث + حدود الـ payload، ويتجاهل أي حاجة تانية.
- **معيار القبول:** فتح النوتة جوه الصفحة، إضافة نص من الشرح بـ Preview ثم إضافة ⇒ النص بيظهر جوه النوتة فعلًا، Undo بيرجّع. رسالة postMessage من origin تاني أو نوع تاني ⇒ **متجاهلة** (بيتأكد منها بالتجربة اليدوية).
- **المخاطر:** منخفضة (بعد القفل) — اللمسة معزولة ومحدودة بفحص origin. ممنوع أي تعديل تاني في `NotebookEditor.tsx` غير الـ listener.

### P1-7 — Tutor Panel المصغّر + سياق القسم

- **الملفات:** تعديل بسيط `components/unified-ai/UnifiedChat.tsx` (prop `compact?: boolean` — يخفي الشريط الجانبي والرفوف، يضغط الحشوة) · `studio/tools/TutorPanel.tsx` · ربط `tutorContext()` في مكان بناء الرسالة.
- **الشغل:** نفس مكوّن الشات في الـ panel الجانبي — المحادثة المشتركة (المحادثة بتعيش في provider state أو يتأكد إن re-mount مايفقدش الرسائل: simplest = نفس instance منطقًا عبر الحفاظ على mount واحد وبدّل موضع بـ CSS). السياق الإضافي (القسم الحالي/مستوى الشرح/الفيديو) بيتبعت مع أول رسالة جديدة.
- **معيار القبول:** سؤال «إيه القسم اللي أنا فيه؟» من الشات بيرد على القسم الصح. G4 regression: محادثة الدرس بتذكر اسم الدرس (مش «درس غير محدد»). G5 regression: مفيش أي fetch لـ `/api/chat` في الصفحة كلها.
- **المخاطر:** متوسطة — مشاركة instance بين مكانين (panel + tab) بتحتاج الحالة تترفع. لو طلع صعب: المكانين يفتحوا نفس المحادثة من `chat_conversations` (الموجودة فعلًا) — fallback مقبول.

### P1-8 — إصلاح G7: تفعيل `lesson_quiz_cache` (فشل جاهز من التدقيق — رخيص ومستقل)

- **الملفات:** تعديل `app/api/lesson-quiz/route.ts` (قراية/كتابة الكاش حوالين منطق التوليد الموجود).
- **الشغل:** `content_hash = sha256(topic|subject|description|count|prompt_version)` → قراية → hit: رجّع `questions` + `cached:true` من غير حجز كريدت → miss: ولّد → اكتب الكاش (best-effort) → كمّل مسار `lesson_quiz_attempts` زي ما هو.
- **معيار القبول:** أول طلب يولّد ويكتب؛ الطلب التاني بنفس المعاملات بيرجع من الكاش بلا نداء AI (بيبان في `ai_operations` ما فيش صف جديد). تغيير `count` ⇒ مفتاح مختلف ⇒ توليد جديد.
- **المخاطر:** منخفضة — الجدول موجود بـ RLS وunique index جاهزين. تحفظ: الأسئلة المولّدة قديمة لو الدرس اتعدل — مقبول (الوصف شبه ثابت) و`force` بيتعالج بطلب بدون كاش لاحقًا لو احتجناه.

### P1-9 — تنظيف ما بعد النقل + حذف StudyTutorWidget (قرار مقفول §7.1-5)

- **الملفات:** `page.tsx` (يبقى <300 سطر) · **حذف `StudyTutorWidget` من الصفحة** (✅ قرار معتمد — وظيفته موجودة في Tutor الموحد؛ الملف نفسه يفضل موجود) · تأكيد عدم وجود dead imports.
- **معيار القبول:** `npm run typecheck` + `npm run lint` نضاف. الصفحة بتشتغل من الرابط المباشر والاحتفال والإكمال شغالين.
- **المخاطر:** منخفضة.

### ترتيب التنفيذ والاعتماديات

```
P1-1 (Quiz extraction) ─┐
P1-2 (LearnTab)        ─┼─→ P1-3 (Provider + Shell + Tabs) ─→ P1-4 (Navigator)
                        │                                 ─→ P1-5 (Video Center)
                        │                                 ─→ P1-6 (Notebook)
                        │                                 ─→ P1-7 (Tutor Panel)
P1-8 (Quiz cache) ──────┘ (مستقل — ينفع بالتوازي في أي وقت)
P1-9 (Cleanup) في الآخر
```

### Definition of Done لـ P1 (كيّل)

1. الصفحة بتفتح بأقل من نداء شبكة الأساسي (درس + config + بروفايل + أيام) — **صفر** نداء فيديو، **صفر** نداء `/api/chat`.
2. التابات الخمسة + الأدوات الثلاث شغالين، Desktop وMobile.
3. إعادة فتح نفس الدرس بيسترجع آخر موضع (resume) من غير استعلام AI.
4. محادثة الدرس بتذكر اسم الدرس و subject (G4) — اختبار regression.
5. الاختبار بياخد طريق الكاش في الطلب التاني (G7) — اختبار API.
6. مفيش أي تغيير في `next.config.ts`.
7. `NotebookEditor.tsx` ماسمهوش غير لمسة واحدة: listener الـ postMessage (نفس الأوريجين بس) — أي diff تاني في ملفات `components/notes/` يترفض.
8. `StudyTutorWidget` مش موجود في صفحة الدرس (قرار §7.1-5).

---

## 7. قرارات مفتوحة ومخاطر

### 7.1 قرارات المستخدم (مقفولة ✅)

| # | القرار | **القرار النهائي (معتمد من المستخدم)** |
|---|---|---|
| **1** | **CSP `script-src` + `enablejsapi=1`** لليوتيوب (شرط أي checkpoints تلقائية أو seek داخل الصفحة) | ✅ **مقبول — مرفوض التوسيع في P1 وP2.** الفيديو يفضل بدون JS API (`next.config.ts` مايتلمسش)، والـ checkpoints وروابط التوقيت بتشتغل عبر `&t=` + الـ transcript (مسار T2) بس. أي إعادة فتح للموضوع = قرار مستقل بعدين. |
| **2** | **آلية كتابة الـ AI في النوتة** | ✅ **مقبول — postMessage مباشر.** P1-6 بيشمل listener معزول في `NotebookEditor.tsx` (~20 سطر): يسمع حدث `magicly:append-note` **من نفس الأوريجين فقط** ويتجاهل أي رسالة تانية (origin/حرف حدث/حجم payload). بديل الـ clipboard اتشال من الخيارات نهائيًا. |
| **5** | **StudyTutorWidget يتنشال من صفحة الدرس** | ✅ **مقبول — حذف من الصفحة في P1-9** (الملف نفسه يفضل موجود — بيتستخدم في صفحات تانية لو وجدت). |

### 7.1-b قرارات مؤجلة لـ P2/P3 (لسه مفتوحة — محتاجة موافقة وقت أطوارها)

| # | القرار | **التوصية** |
|---|---|---|
| **3** | **مستويات الشرح الخمسة**: نضيف `deep_dive` و`exam_focus` كمفاتيح جديدة في `explanation` (P2) مع إبقاء القديمة؟ ولا نستبدل؟ | **إضافة مع مطابقة قراءة** — المفاتيح القديمة (`simple/academic/visual/practical`) تفضل صالحة وتتعرض، والجديدة تتولّد عند الطلب. |
| **4** | **الفيديو المختار يتحفظ في `lesson_content.video`** (عمود jsonb جديد، P2/P3) ولا يفضل بحث كل جلسة؟ | **حفظ** — عمود واحد، نفس عقود الراوت الموجودة (`action: "set_video"`). |

### 7.2 مخاطر معمارية (غير قرارات)

| الخطر | الأثر | التخفيف |
|---|---|---|
| `UnifiedChat` (1069 سطر) بيدير حالته داخليًا — مشاركته بين panel + tab ممكن تعقّد | متوسط | ابدأ بالـ tab كامل؛ الـ panel في آخر P1؛ fallback: نفس المحادثة من `chat_conversations` |
| صفحة `page.tsx` الحالية فيها eslint-disable `no-explicit-any` شامل — النقل ممكن ينشر ضعف التايب | منخفض | النقل محايد في P1؛ التايبينج الكامل لـ lesson_content بيجي مع P2 (و `lib/lesson/citations.ts` أصلًا typed نقي — نمط يُتّبع) |
| الـ Navigator محتاج headings موحّدة من مصدرين (cited_explanation vs markdown الأوضاع) | متوسط | دالة استخراج واحدة `extractOutline()` في `lib/lesson/` تشتغل على الشكلين — تُكتب مع P1-4 وتتاختبر |
| Mouting التابات بـ unmount بيمسح حالة التاب (الشرح المحمّل/المحادثة) | متوسط | تابات بـ `hidden` CSS (keep-mounted) — مقرر في P1-3 |
| توسيع أي CSP إضافي عن غير قصد أثناء التنفيذ | أمني | Definition of P1: ممنوع لمس `next.config.ts` — أي diff فيه يترفض في المراجعة |

---

## 8. الأطوار التالية (Next — سطر لكل واحد)

- **P2 — AI Teaching Engine (✅ منفَّذ بالكامل):** طريقة الشرح الجديدة — **الـ Tutor هو واجهة الشرح** بـ ٣ أوضاع (شرح عام / تلخيصي / تفصيلي) + أزرار سريعة في الـ Tutor وتاب Learn (نفس المحرك — مصدر واحد) + إعادة توليد بإصدارات محفوظة + badge شفافية المصدر على كل شرح. **والأوضاع الثلاثة بتشتغل فوق التفريغ** للدرس المربوط (تلخيصي derivation نصي — عام/تفصيلي توليد محكم بالاقتباس). النوتة العائمة (سحب/تصغير/إخفاء/استعادة). الفيديوهات: بحث يدوي + اقتراح واعي + بوابة صلة صارمة + «ليه اتيرشح» + «مش مناسب». مصادر الدرس (ملفات مساحة العمل المطابقة للمادة في تاب Learn).
- **P3 — YouTube Intelligence (✅ منفَّذ):** حفظ الفيديو المختار (`action: set_video` → `lesson_content.video` — الجلسات الجاية من غير بحث) + محاذاة الأقسام بتوقيت التفريغ (`alignHeadingsToTranscript` — عتبة 0.5 بعد التطبيع العربي، الفشل = null بصدق) + تنقل قسم↔فيديو (Navigator ⏱ يفتح `watchUrl + &t=` — مركز الفيديو يقفز للقسم في الشرح — بدون enablejsapi).
- **P4 — Summaries & Notebook (✅ منفَّذ):** ملخصات الأشكال الأربعة (نداء AI واحد مجمّع → `summaries` jsonb) + ربط النوتة بالدرس في الداتابيز (`notes` jsonb بدل localStorage) + «حوّل لـ Flashcard/MCQ» كامل (نص منسق عبر نفس postMessage — بدون لمس NotebookEditor).
- **P5 — Practice & Assessment (✅ منفَّذ):** flashcards من الشرح المخزّن (`questions` jsonb — عرض/قلب/للنوتة) + تحويل أي جزء (شغّال من P4) + تحليل نتايج الاختبار (`extractWeakQuestions` من `lesson_quiz_attempts` — نقاط تحسين في الـ Navigator). Mind Map اتنفّذت لاحقًا (§3.2-d).
- **P6 — Subject Labs (✅ أول Lab منفَّذ):** extension point الرسمي هو `SpecializationRegistry` (فوق `SpecializationTools` — وصلنا `id: "quantitative"`) + **Lab فعلي واحد: مختبر حل المشكلات خطوة بخطوة** (`ProblemSolvingLab`) للمواد الحسابية/البرمجية — AI يقسّم المسألة لخطوات توجيهية والطالب يحاول خطوة خطوة بتقييم (correct/partial/wrong + فيدباك)، الجلسة محفوظة في `lesson_content.labs` (آخر ٣). Labs تانية (طب/لغات…) scaffolding جاهز بنفس العقود.
- **P2+ — Content Pipeline + Checkpoints + SRS (✅ منفَّذ — §3.2-c):** **مادة الطالب كمصدر أساسي** (رفع PDF نصي/لصق نص عبر `/api/files` الموجود → استخراج → `source_material` jsonb من `db/120` → شرح cited من المادة بمراجع «صفحة/شريحة/فقرة» — الأولوية: مادة > تفريغ > description، مع stale notice عند تغيير المادة وbadge «من مادة الطالب»؛ OCR مؤجل برسالة واضحة للـ PDF الممسوح). **Checkpoints:** أسئلة الأقسام بنداء مجمّع واحد (اختيارية مش بوابة) تغذّي نقاط الضعف في الـ Navigator. **SRS (Leitner):** ٥ صناديق بفترات 1/3/7/16/35 يوم في `srs` jsonb — تبويب «مراجعة متباعدة» يعرض الكروت المستحقة النهاردة بس + عداد في الـ Navigator.
- **P2++ — دفعة الميزات العشر (✅ منفَّذ — §3.2-d):** «اسأل عن ده» (تحديد ⇒ Tutor بنفس قناة externalPrompt) · Bookmarks (`db/121`) · Knowledge Map + الخطوة المقترحة (نقّي client-side) · Compare Mode (مخزّن + تحويل لنوتة) · Exam Mode (من المخزّن + اختبار 10 بمؤقت) · Study with Me (بومودورو + هدف + عداد فعلي — localStorage) · Export PDF (print stylesheet بدون مكتبات) · Mind Map (SVG من outline بدون AI) · Voice Tutor (Web Speech API أصلي — بدون خدمة خارجية) · Labs تحليلية (نوع مسألة تاني في نفس البنية).
- **جولة UX — إعادة تصميم الـ Studio («شاشة واحدة، طبقة واحدة» ✅ منفَّذة):** (1) **إلغاء التراكب** — الـ Navigator رجع عمود `aside` حقيقي يطوى (`lesson-navigator-collapsed` في localStorage)، والنوافذ العائمة (`FloatingWindow`) استُبدلت بلوحة Dock مقسومة 60/40 (`DockPanel` — §1.1-b) — مفيش أي fixed فوق منطقة المحتوى ديسكتوب. (2) **إعادة تنظيم تاب Learn لثلاث مناطق** — شريط خيارات واحد مطوي («خيارات العرض ▾») + منطقة الشرح الرئيسية (البطل البصري) + شريط الشرائح أسفل، والأدوات الإضافية (خريطة/تحقق/ملخصات/مقارنة/مصادر) في قسم مطوي واحد — كل الوظائف القائمة (الجيت · stale · إعادة التوليد · التصدير) فضلت زي ما هي. (3) **إصلاح عرض المحاضرة سيرفريًا** — §3.2-e-3.
- **جولة UX — مساحة العمل واللغة وإعادة التسمية (✅ منفَّذة — مستبدلة جزئيًا بالجولة الأحدث):** (1) **شرح واعي بلغة المادة** — اكتشاف لغة المحتوى (`lib/lesson/language.ts`) — **عيّنة الكشف بترتيب Content Pipeline: مادة الطرف (source_material.text) → التفريغ → الوصف → الموضوع** — + selector «نفس المادة/العربية/English» + سؤال صريح للطالب + تعليمات اللغة في كل برومبتات `/api/lesson-content` (بما فيها توليد من المادة المرفوعة عبر `buildMaterialMessages` بـ `languageHint`) والـ Tutor (migration `db/134`: `explanation_lang`). (2) **إعادة تسمية الدرس** — زر ✏️ جنب العنوان، تعديل inline، التعديل مباشر على `study_days.title/topic` (per-user — بدون migration). (ملاحظة: نمط النافذة العائمة في البند (1) القديم استُبدل باللوحة المقسومة — الجولة الأحدث فوق.)

---

## 9. ملحق — مراجع الملفات (المستخدمة في التصميم)

| الملف | الدور |
|---|---|
| `LESSON_PAGE_PHASE1_AUDIT.md` | التدقيق الأساسي — مصدر G1-G8 والأطوار |
| `app/lesson/[dayId]/page.tsx` (1519 سطر) | الصفحة الحالية — SmartContentViewer inline (118-565)، الاختبار inline، شات واحد |
| `app/lesson/[dayId]/components/LessonChrome.tsx` | هوية الصفحة (Shell/GlassCard/Reveal) |
| `app/lesson/[dayId]/components/Lesson{Hero,Breadcrumb,ProgressPanel,ModeTabs}.tsx` | مكوّنات الهيدر والتقدم |
| `components/lesson/LessonCitations.tsx` | عرض الشرح المبني على التفريغ |
| `components/lesson/LectureLinkModal.tsx` | UI ربط المحاضرة (T2) |
| `lib/lesson/citations.ts` | التحقق ٤ طبقات (اقتباس ≥ 0.6 + نسبة رفض 0.3) |
| `app/api/lesson-content/route.ts` (702 سطر) | بوابة محتوى الدرس: GET حالة/POST توليد-مخزّن/ربط |
| `db/46-lesson-content.sql` · `db/47-lesson-content-citations.sql` | الجدول الحالي + عمود citations |
| `db/134-lesson-content-lang.sql` | migration جولة UX — `explanation_lang` (لغة الشرح المختارة) |
| `lib/lesson/language.ts` | اكتشاف لغة المحتوى + تعليمات اللغة للبرومبتات (جولة UX M2) |
| `app/lesson/[dayId]/studio/DockPanel.tsx` | اللوحة المقسومة المشتركة (بديل FloatingWindow — «شاشة واحدة، طبقة واحدة») |
| `db/lesson-quiz-cache.sql` | جدول الكاش الجاهز (غير مستخدم — G7) |
| `app/api/lesson-quiz/route.ts` + `submit/` | الاختبار الحالي (attempts سيرفري — db/118:50) |
| `components/unified-ai/UnifiedChat.tsx` (1069 سطر) | الشات — `LessonContext` سطر 75-79، بناء ctx.lesson سطر 401-420 |
| `lib/magicly-ai.ts:54-76` | إصلاح G4 (`shortText` بيقرا object) |
| `app/api/unified-ai/route.ts` | شات endpoint — task + intent classification |
| `lib/ai/routing.ts:378` + `lib/ai/model-access.ts` | routeCandidates + TASK_MODEL_PREFERENCE (أساس الـ orchestration) |
| `lib/lesson/video-server.ts:68,71` | embed بدون enablejsapi + watchUrl (أساس روابط `&t=`) |
| `components/lesson/LessonVideoPlayer.tsx` | المشغّل الحالي (candidates + alternatives) |
| `components/notes/{NotesSplitPanel,OpenNotesBeside}.tsx` | نمط iframe النوتة الجاهز |
| `components/notes/NotebookEditor.tsx` (2648 سطر) | النوتة نفسها — IndexedDB `magicly-notes` |
| `components/lectures/lecture-citation-context.tsx` | نمط الـ Provider المرجعي |
| `app/globals.css:1639-1810` | CSS الـ citations (جاهز) |
| `next.config.ts:45-66` | الـ CSP (ممنوع لمسه في P1) |
| `docs/ACADEMIC_WORKSPACE_DESIGN.md` | نمط العقود (subjects/lectures/materials) |
| `docs/smart-notes/PHASE0_TECHNICAL_REVIEW.md` | بنية النوتة (IndexedDB/locks/CAS) |
| `docs/MAGICLLY_DEVELOPMENT_MASTER_PLAN.md` | الأنماط العامة للإيكات والخطة |
