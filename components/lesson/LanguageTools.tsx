"use client";

/**
 * LanguageTools — تخصص اللغة داخل صفحة الدرس (Wave 2C).
 *
 * بيكمّل الثلاثي مع MedicalTools (طب) وProblemSolvingLab (حسابيات/برمجة):
 *   - بيظهر تلقائيًا في «أدوات المذاكرة → التدريب العملي» لما مادة الدرس
 *     تكون لغة (English / French / Spanish / German / Arabic / Grammar /
 *     لغة / نحو / إنجليزي …) — نفس منطق `resolveActiveSpecialization`.
 *   - مفيش محتوى لغوي مخترَع هنا: بيعرض ملخص من `/api/language-academy/dashboard`
 *     (المستوى CEFR + عدّاد المفردات) وروابط عميقة لأقسام أكاديمية اللغة.
 *   - الـ tab بيتفتح من `?tab=` في /language-academy (نفس اللينكات دي).
 *   - الزائر (401) / فشل الجلب ⇒ حالة لطيفة برابط تسجيل الدخول — مش أخطاء.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import type { LessonSpecialization, SpecializationContext } from "@/lib/education/specialization";
import { CEFR_LEVEL_LABELS } from "@/lib/language-academy/labels";
import type { CefrLevel } from "@/lib/language-academy/cefr";

type Summary = {
  cefrLevel: CefrLevel | null;
  vocabTotal: number;
  vocabDue: number;
  vocabMastered: number;
};

type LoadState = "loading" | "ready" | "auth" | "error";

const ACTIONS: { tab: string; icon: string; title: string; body: string }[] = [
  {
    tab: "placement",
    icon: "🎯",
    title: "تحديد المستوى (CEFR)",
    body: "اختبار قصير يحدد مستواك من A1 لـ C2 ويبني خطة مناسبة.",
  },
  {
    tab: "vocab",
    icon: "🗂️",
    title: "المفردات",
    body: "كروت Leitner بمراجعة يومية — استحقاقاتك ومتقناتك بتظهر أول ما تفتح.",
  },
  {
    tab: "exercises",
    icon: "✍️",
    title: "تمارين اللغة",
    body: "تمارين حتمية على مستواك الحالي، وتصحيح فوري.",
  },
  {
    tab: "writing",
    icon: "📝",
    title: "صحّح كتابتك",
    body: "اكتب نص قصير وAI يصححه (1 كريدت لكل تصحيح).",
  },
  {
    tab: "speaking",
    icon: "🎙️",
    title: "تدرّب على التحدث",
    body: "استمع للعبارة وكررها بصوتك — تدريب نطق مباشر.",
  },
];

export function LanguageTools({ ctx }: { ctx: SpecializationContext }) {
  const [state, setState] = useState<LoadState>("loading");
  const [summary, setSummary] = useState<Summary | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/language-academy/dashboard", { cache: "no-store" });
        if (!alive) return;
        if (res.status === 401) {
          setState("auth");
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as {
          profile?: { cefrLevel?: unknown } | null;
          vocab?: { total?: unknown; due?: unknown; mastered?: unknown } | null;
        };
        const rawLevel =
          data.profile && typeof data.profile.cefrLevel === "string"
            ? (data.profile.cefrLevel as CefrLevel)
            : null;
        const count = (v: unknown) =>
          typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
        setSummary({
          cefrLevel: rawLevel && Object.prototype.hasOwnProperty.call(CEFR_LEVEL_LABELS, rawLevel) ? rawLevel : null,
          vocabTotal: count(data.vocab?.total),
          vocabDue: count(data.vocab?.due),
          vocabMastered: count(data.vocab?.mastered),
        });
        setState("ready");
      } catch {
        if (alive) setState("error");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  return (
    <section dir="rtl" className="rounded-[var(--r-sm)] border border-rule bg-paper-2 p-4 space-y-3">
      <header className="space-y-1">
        <p className="text-sm font-bold text-ink">🌍 أدوات تخصص اللغة</p>
        <p className="text-xs leading-relaxed text-ink-soft">
          الدرس: «{ctx.lesson.topic || ctx.lesson.subject}» — كمّل تدريبك في أكاديمية اللغة بخطة
          حسب مستواك (CEFR) ومفردات بمراجعة متباعدة.
        </p>
      </header>

      {state === "loading" && (
        <div className="space-y-2" aria-busy="true" aria-label="جاري تحميل ملخص اللغة">
          <div className="h-10 animate-pulse rounded-lg bg-paper-3" />
          <div className="h-10 animate-pulse rounded-lg bg-paper-3" />
        </div>
      )}

      {state === "auth" && (
        <div className="rounded-[var(--r-sm)] border border-dashed border-rule-strong bg-paper p-4 text-center space-y-2">
          <p className="text-xs leading-relaxed text-ink-soft">
            سجّل دخولك عشان تشوف مستواك في اللغة ومراجعة مفرداتك.
          </p>
          <Link
            href="/login?next=/language-academy"
            className="inline-flex rounded-[var(--r-sm)] bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--on-marker)]"
          >
            تسجيل الدخول
          </Link>
        </div>
      )}

      {state === "error" && (
        <p className="text-xs text-ink-soft">تعذّر تحميل ملخص اللغة حاليًا — تقدر تفتح الأكاديمية من اللينك تحت.</p>
      )}

      {state === "ready" && summary && (
        <div className="flex flex-wrap gap-2 text-[11px] font-bold">
          <span className="rounded-full border border-rule bg-paper px-3 py-1 text-ink">
            المستوى: {summary.cefrLevel ? CEFR_LEVEL_LABELS[summary.cefrLevel] : "لم يتحدد بعد"}
          </span>
          <span className="rounded-full border border-rule bg-paper px-3 py-1 text-ink-soft">
            مفردات: {summary.vocabTotal} · للمراجعة: {summary.vocabDue} · متقنة: {summary.vocabMastered}
          </span>
        </div>
      )}

      <ul className="grid gap-2 sm:grid-cols-2">
        {ACTIONS.map((a) => (
          <li key={a.tab}>
            <Link
              href={`/language-academy?tab=${a.tab}`}
              className="flex h-full flex-col gap-1 rounded-[var(--r-sm)] border border-rule bg-paper p-3 transition hover:bg-paper-3"
            >
              <span className="text-xs font-bold text-ink">
                {a.icon} {a.title}
              </span>
              <span className="text-[11px] leading-5 text-ink-soft">{a.body}</span>
            </Link>
          </li>
        ))}
      </ul>

      {summary && summary.vocabDue > 0 && (
        <p className="text-[11px] text-ink-soft">
          عندك <b>{summary.vocabDue}</b> كلمة مستحقة للمراجعة النهاردة — ابدأ بيها.
        </p>
      )}
    </section>
  );
}

/** تسجيل تخصص اللغة — نقطة الامتداد الرسمية (SpecializationRegistry). */
export const languageSpecialization: LessonSpecialization = {
  id: "language",
  name: "Language Tools",
  priority: 10,
  renderTools: (ctx) => <LanguageTools ctx={ctx} />,
};
