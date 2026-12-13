# Magicly Practical Workspace Audit — الوثيقة 3 من 10
## تدقيق مساحة العمل العملية (Audit B — Read-Only)

**النطاق:** `app/lesson/[dayId]/studio`، `LessonStudioProvider`، `studio/tools/*`، UnifiedChat والتكامل بينهما.
**اكتشاف منهجي:** «مساحة العمل» في المشروع لها معنيان منفصلان: (أ) مساحة الدرس `studio` و(ب) مساحة عامة `/dashboard/workspace` — التقرير يفرّق بينهما.

---

## 1. هل توجد مساحة عمل موحدة؟ — **PARTIAL (موحدة لكن مغلقة داخل الدرس)**

- البنية موحدة فعليًا: `LessonStudioProvider.tsx:1-955` — Context وحيد («أي تاب أو أداة بتقرا/تكتب عبر الـ hooks — مفيش props drilling»، `:14-18`).
- رحلة 5 خطوات في shell واحد: `StudioShell.tsx:6-19,291-323`؛ لوحة أدوات Dock واحدة مفتوحة في نفس الوقت (`LessonStudioProvider.tsx:36,441-442`).
- **مساحات موازية غير مدمجة:** `/workspace/lesson/[id]` (المرحلة 24أ للمحاضرات) و`/dashboard/workspace` — لا يتبادلان حالة مع الـ Studio؛ الربط الوحيد قراءة ملفات مساحة العمل في `LearnTab.tsx:193,709,1179-1214`.
- **الخلاصة:** «Workspace موحد على مستوى المنتج» غير موجود — يوجد عالمان منفصلان.

## 2. الأدوات القابلة للفتح داخل الدرس — **READY (13 أداة + 4 أسطح)**

القائمة في `StudyToolsDock.tsx:41-59` والفتح في `:110-148`:

| # | الأداة | التنفيذ | # | الأداة | التنفيذ |
|---|---|---|---|---|---|
| 1 | notebook النوتة | NotebookPanel (Dock) | 8 | study-session بومودورو | StudyWithMe (سطح مستقل) |
| 2 | summaries الملخصات | SummariesCard | 9 | bookmarks المحفوظات | BookmarksList |
| 3 | flashcards | FlashcardsPractice | 10 | voice الشرح الصوتي | VoiceStudyCard |
| 4 | srs مراجعة ذكية | SrsReview | 11 | compare قارن | CompareCard |
| 5 | matching اربط | MatchingCards | 12 | labs تدريب تخصصي | SpecializationTools |
| 6 | mindmap | MindMap | 13 | resources الموارد | ResourcesCard |
| 7 | draw-explain | StudyToolsDock:317-332 | | + Tutor/Slides/Video | أسطح ثابتة |

ظهور ذكي حسب المادة: `isMethodSuitable` (`:100-106`).

## 3. Persistence — **PARTIAL (متعدد الطبقات، ليس للجميع)**

| نمط | الأدوات | الدليل |
|---|---|---|
| **DB سيرفري** («ولّد مرة وخزّن») | شات (`chat_conversations`)، النوتة، الملخصات، Flashcards، SRS، Matching، Compare، Checkpoints، الموارد، المحفوظات | `app/api/chat/route.ts:425-465`، `LessonStudioProvider.tsx:315-370,520-550` |
| **localStorage** | بومودورو (`lesson-study-session:<dayId>`)، موضع/فهم الشرائح، وضع المصدر، وضع «اسألني»، Smart Resume (debounce 3s) | `StudyWithMe.tsx:19,26-64`، `UnitSlideExplorer.tsx:34-42,136-156`، `LessonStudioProvider.tsx:703-830` |
| **بدون persistence (مشتقة)** | MindMap (`useMemo`)، الشرح الصوتي، AskSelection | `MindMap.tsx:17` |

**خطر موثق:** تقدم «فهمتها» للشرائح وجلسة المذاكرة **محلية الجهاز فقط** — لا مزامنة ولا إحصاء سيرفري (`UnitSlideExplorer.tsx:156`).

## 4. حفظ العمل عند الانتقال — **READY في العمود الفقري، PARTIAL داخليًا**

- التابات الخمسة keep-mounted بـ CSS `hidden` — لا فقدان أبدًا (`StudioShell.tsx:9-13,292-321`).
- **خدعة الشات الموثقة:** `TutorChatHost` يركّب UnifiedChat مرة وينقل DOM node يدويًا بين السلوتات («صفر فقدان state» — `TutorPanel.tsx:16-19,74-80`).
- التبديل بين أدوات لوحة tools **يُUnmount** الأداة — الحالة المؤقتة (مثل جولة Matching الحالية) تضيع وتُستعاد من DB فقط (`StudyToolsDock.tsx:299-321`, `MatchingCards.tsx:41-44,57-70`).

## 5. File/Project Manager — **File: حقيقي خارج الدرس | Project: MISSING**

- File Manager: `/dashboard/workspace?tab=files` + API حقيقي (`app/api/files/route.ts:16-94`)، «مكتبتي» في الشات (`UnifiedChat.tsx:165-191`). داخل الدرس: قراءة فقط.
- Project Manager: grep شامل في studio وworkspace — **صفر نتائج**. أقرب شيء مواد (`subjects/[id]`). **MISSING**.

## 6. Sessions مستقلة لكل مهمة — **PARTIAL**

- جلسات شات سيرفرية مستقلة موجودة (`chat_conversations` + deep link `/chat?conversation=<id>` — `UnifiedChat.tsx:241-262`).
- **لكن** الـ schema `db/chat.sql:6-12` (`user_id, title, created_at, updated_at`) **لا يربط بالدرس أو المهمة** — محادثة درس الرياض تختلط بكل المحادثات. لا agent sessions معزولة لكل مهمة (بحث صفر).

## 7. تجربة الهاتف — **READY (قرارات CSS مقصودة)**

ملء شاشة `100dvh` للموبايل (`DockPanel.tsx:34-40`)، شريط سفلي + زر Magic عائم `lg:hidden` (`StudioTabs.tsx:98-120`)، drawer تنقل `< lg` (`StudioShell.tsx:251-257`)، حدود لمس 40-48px، sidebar الشات تلقائي ≥768px فقط (`UnifiedChat.tsx:142-146`).

## 8. إدارة فشل الأدوات — **PARTIAL (fallbacks ممتازة، boundaries غائبة)**

- **الموجود:** try/catch + رسائل عربية لكل fetch حرج (`MatchingCards.tsx:37-56`, `CompareCard.tsx:99-115`)، تصنيف أخطاء سيرفري في الشات (`UnifiedChat.tsx:599-706`)، fallback TTS للمتصفح (`:325-356`)، فشل حفظ best-effort لا يكسر الواجهة، قاعدة «التشغيل أهم» للفيديو.
- **الغائب (MISSING):** لا `error.tsx` تحت `app/lesson/**` (find فارغ) — انهيار أداة يسقط الصفحة كلها مع كل حالة الأدوات. `PrimaryErrorBoundary` موجود لكن للداشبورد فقط. **لا Sentry** — `app/error.tsx:13-14` يعد بالتسجيل دون كود إرسال فعلي.

## 9. خلاصة التدقيق

| الفجوة | الأثر | الإجراء | الأولوية |
|---|---|---|---|
| لا Error Boundary على مستوى الدرس | أي استثناء في أداة = سقوط الصفحة كاملة | `error.tsx` + boundary حول Dock/الأدوات | **High** |
| جلسات شات بلا ربط بالدرس/المهمة | لا عزل سياقي ولا استئناف مهمة | عمود `day_id`/`task_id` | High |
| مساحتا عمل منفصلتان (studio ↔ workspace) | تجربة مجزأة | توحيد نقطة تكامل | Medium |
| تقدم الشرائح/البومودورو محلي فقط | فقدان بيانات تقدم | نقلها لـ DB | Medium |
| أدوات tools تُUnmount عند التبديل | فقدان حالة تفاعلية | keep-mounted أو حفظ محلي | Medium |
| لا اختبارات لأي مكون studio | هشاشة التطوير | اختبارات provider (resume/notebook/dock) | Medium |
| Project Manager | غير موجود | مؤجل حتى طلب فعلي | Low |
