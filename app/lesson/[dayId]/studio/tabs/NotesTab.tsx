"use client";

import { useLessonStudio, useNotebook } from "../LessonStudioProvider";
import AddToNotebookMenu from "../tools/AddToNotebookMenu";

/* ==========================================================================
   NotesTab — بوابة النوتة (P1): مسار واحد واضح بدل المداخل المتفرقة.
   Student بيفتح التاب ⇒ يشوف:
     ▸ زرار رئيسي «افتح نوتتي» (النوتة كاملة: مكتبة + Magic Write + PDF)
     ▸ ١️⃣ اكتب أو ارسم — من الشرح أو من السبورة
     ▸ ٢️⃣ حوّل لمحتوى — كروت مراجعة وأسئلة من شرح الدرس
     ▸ ٣️⃣ ارفع وصدّر — PDF جوه النوتة نفسها
     ▸ آخر إضافة + تراجع
   كل إضافة بتعدّي على المعاينة ⇒ تأكيد ⇒ إدراج (نفس مسار AddToNotebookMenu).
   ========================================================================== */

export default function NotesTab() {
  const { lesson, setActiveTab, explanationSnapshot } = useLessonStudio();
  const { notebook, openNotebook, undoLastAppend } = useNotebook();

  const explanation = (explanationSnapshot ?? lesson.description).trim();
  const lessonDraft = () => ({
    title: `شرح: ${lesson.topic}`,
    body: explanation,
    source: "شرح الدرس",
  });

  return (
    <div className="space-y-5" dir="rtl">
      <div className="sheet-card p-5 sm:p-6 space-y-4">
        <div>
          <p className="eyebrow eyebrow-flush mb-1.5">النوتة</p>
          <h2 className="h3">نوتتك — كل حاجة في مكان واحد</h2>
        </div>

        <p className="text-xs text-ink-soft leading-relaxed">
          نوتتك مرتبطة بدرس «{lesson.topic}» — تكتب عليها أو ترسم عليها من السبورة، تحوّل شرحها
          لكروت وأسئلة، وترفع وتصدّر PDF. كل إضافة بتتعمل بالمعاينة الأول، وممكن تتراجع.
        </p>

        {/* ▶ المسار الرئيسي — النوتة كاملة */}
        <button onClick={() => openNotebook()} className="btn btn-marker w-full text-sm px-6 py-3.5">
          📖 افتح نوتتي
        </button>
        <p className="text-center -mt-2">
          <a href="/notes" target="_blank" rel="noreferrer" className="text-[11px] text-ink-soft underline">
            أو افتح النوتة في تاب كامل ↗
          </a>
        </p>

        {/* ─── الأقسام الثلاثة —fromين تبدأ حسب اللي محتاجه ─── */}
        <div className="grid gap-3 sm:grid-cols-3">
          {/* ١️⃣ اكتب أو ارسم */}
          <section
            aria-label="اكتب أو ارسم"
            className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-secondary)] p-3.5"
          >
            <p className="text-[12.5px] font-bold text-ink">١️⃣ اكتب أو ارسم</p>
            <p className="text-[11px] text-ink-soft leading-relaxed">من شرح الدرس أو من السبورة.</p>
            <div className="mt-auto flex flex-col gap-1.5">
              <button
                onClick={() => setActiveTab("whiteboard")}
                className="btn btn-quiet w-full text-[11.5px] px-3 py-2"
                title="نظام السبورة — Magic يرسم ويشرح على اللوحة"
              >
                🎨 اشرح على السبورة
              </button>
              <AddToNotebookMenu
                buildDraft={lessonDraft}
                dayId={lesson.dayId}
                label="📄 أضف شرح الدرس"
                className="btn btn-quiet w-full text-[11.5px] px-3 py-2"
              />
            </div>
          </section>

          {/* ٢️⃣ حوّل لمحتوى */}
          <section
            aria-label="حوّل لمحتوى"
            className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-secondary)] p-3.5"
          >
            <p className="text-[12.5px] font-bold text-ink">٢️⃣ حوّل لمحتوى</p>
            <p className="text-[11px] text-ink-soft leading-relaxed">كروت مراجعة أو أسئلة من شرح الدرس.</p>
            <div className="mt-auto">
              <AddToNotebookMenu
                buildDraft={lessonDraft}
                convertSource={() => explanation || null}
                dayId={lesson.dayId}
                label="🃏 حوّل لكروت وأسئلة"
                className="btn btn-quiet w-full text-[11.5px] px-3 py-2"
              />
            </div>
          </section>

          {/* ٣️⃣ ارفع وصدّر */}
          <section
            aria-label="ارفع وصدّر"
            className="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--card-secondary)] p-3.5"
          >
            <p className="text-[12.5px] font-bold text-ink">٣️⃣ ارفع وصدّر</p>
            <p className="text-[11px] text-ink-soft leading-relaxed">رفع PDF وتصديره جوه النوتة نفسها.</p>
            <div className="mt-auto">
              <button onClick={() => openNotebook()} className="btn btn-quiet w-full text-[11.5px] px-3 py-2">
                📤 افتح وأرفع
              </button>
            </div>
          </section>
        </div>

        {/* ↩️ تراجع عن آخر إضافة */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={undoLastAppend}
            disabled={!notebook.lastAppended}
            className="btn btn-quiet text-xs px-3 py-2 disabled:opacity-40 disabled:cursor-not-allowed"
            title="رجّع آخر إضافة اتضافت للنوتة"
          >
            ↩️ تراجع عن آخر إضافة
          </button>
        </div>

        {notebook.lastAppended && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--card-secondary)] p-3 space-y-1">
            <span className="tag tag-quiet">آخر إضافة للدرس</span>
            <p className="text-[12px] font-bold text-ink">{notebook.lastAppended.title}</p>
            <p className="text-[11px] text-ink-soft line-clamp-3 whitespace-pre-wrap">{notebook.lastAppended.body}</p>
          </div>
        )}
      </div>
    </div>
  );
}
