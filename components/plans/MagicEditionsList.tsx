import { magicEditionsForPlan } from "@/lib/ai/magic-editions";

/**
 * عرض إصدارات Magic داخل كرت الباقة — Server Component خالص.
 * البيانات من السجل الموحّد، والترتيب تصاعدي V1 → V2 → V3.
 * V3 planned بيظهر بوضوح «قيد التقييم» ومش بيظهر كسعر متاح.
 */
export function MagicEditionsList({ planKey }: { planKey: string }) {
  const editions = magicEditionsForPlan(planKey);
  if (editions.length === 0) return null;

  return (
    <div className="mb-6 rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-1)] p-4">
      <h3 className="text-sm font-extrabold text-[var(--text)]">إصدارات Magic في الباقة</h3>
      <ol className="mt-3 space-y-3">
        {editions.map((edition) => (
          <li
            key={edition.id}
            className="rounded-xl border border-[var(--border-strong)] bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm font-bold text-[var(--text)]">{edition.title}</span>
              <span className="shrink-0 rounded-full bg-[var(--interactive)]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--interactive-ink)]">
                {edition.status === "planned"
                  ? "قيد التقييم"
                  : `${edition.creditCostPerMessage} كريدت/رسالة`}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">{edition.summary}</p>
            <ul className="mt-2 space-y-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
              {edition.details.map((detail) => (
                <li key={detail} className="flex items-start gap-1.5">
                  <span aria-hidden className="text-[var(--success-ink)]">•</span>
                  <span>{detail}</span>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[var(--text-muted)]">
              {edition.qualityScore !== undefined && (
                <span>تقييم داخلي: <b className="text-[var(--text)]">{edition.qualityScore}/5</b></span>
              )}
              {edition.status === "planned" && (
                <span>التكلفة عند التفعيل: <b className="text-[var(--text)]">{edition.creditCostPerMessage} كريدت/رسالة</b></span>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
