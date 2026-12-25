"use client";

/**
 * 📄 P4 — مستكشف صفحات المستند داخل عارض المادة.
 *
 * تجربة «المدرس جانبك»: تنقّل بين الصفحات، اختار صفحة، اسأل Magicly
 * «اشرح الصفحة دي» — والإجابة موثّقة برقم الصفحة ومصدرها.
 *
 * العقد:
 *   - الصفحات من /api/documents/[id]/pages (ملكية صارمة — RLS).
 *   - الصفحة غير المقروءة تُعرض بحالة صادقة — بلا زر شرح (السيرفر
 *     كان سيرفضها قبل أي حجز Credits، فلا نُهيج طلبًا مضمون الفشل).
 *   - الشرح من /api/documents/[id]/explain-page — الإجابة تُعرض مع
 *     سطر الاستشهاد، والسؤال يُحفظ في الحالة لإعادة المحاولة.
 *   - RTL بالكامل (الواجهة عربية).
 *
 * ⚠️ المكوّن يُستخدم مع key={documentId} من الأب — تغيير المستند يعيد
 *    تركيبه بكامل حالته الأولية، فلا نحتاج reset داخل الـeffect.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import DocumentSelfQuiz from "@/components/DocumentSelfQuiz";

type PageRow = { page: number; empty: boolean; text: string; truncated: boolean };

type PagesResponse = {
  ok: true;
  pageCount: number;
  unreadPages: number[];
  pages: PageRow[];
};

type ExplainClaim = { text: string; verified: boolean; evidencePages: number[] };

type ExplainResponse = {
  ok: true;
  page: number;
  explanation: string;
  citation: { documentId: string; title: string; page: number };
  verifiedClaims?: number;
  totalClaims?: number;
  claims?: ExplainClaim[];
};

export default function DocumentPageExplorer({
  documentId,
  title,
  initialPage,
  jumpSeq,
}: {
  documentId: string;
  title: string;
  /** رقم صفحة/شريحة مبدئية للانتقال إليها (مثلاً عند الضغط على استشهاد في الشات). */
  initialPage?: number | null;
  /** عدّاد يتغيّر عند كل نقرة على استشهاد لإعادة القفز حتى لنفس الصفحة. */
  jumpSeq?: number;
}) {
  const [pages, setPages] = useState<PageRow[] | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [unreadPages, setUnreadPages] = useState<number[]>([]);
  const [current, setCurrent] = useState(() =>
    typeof initialPage === "number" && Number.isFinite(initialPage) && initialPage >= 1
      ? Math.floor(initialPage)
      : 1,
  );
  const [initialPageInitialized, setInitialPageInitialized] = useState(false);
  const [jumpDraft, setJumpDraft] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  // القفز المباشر للصفحة المطلوبة عند الضغط على استشهاد في شات الدفتر.
  useEffect(() => {
    if (!initialPageInitialized) return;
    if (typeof initialPage !== "number" || !Number.isFinite(initialPage) || initialPage < 1) return;
    const clamped = pageCount > 0 ? Math.min(pageCount, Math.floor(initialPage)) : Math.floor(initialPage);
    setCurrent(clamped);
  }, [initialPage, jumpSeq, pageCount, initialPageInitialized]);

  const [question, setQuestion] = useState("");
  const [explanation, setExplanation] = useState<string | null>(null);
  const [explainedPage, setExplainedPage] = useState<number | null>(null);
  const [claims, setClaims] = useState<ExplainClaim[] | null>(null);
  const [explainHistory, setExplainHistory] = useState<
    Array<{ page: number; explanation: string; date: string }>
  >>([]);
  const [explainCount, setExplainCount] = useState(0);
  const [isExplaining, setIsExplaining] = useState(false);
  const [explainError, setExplainError] = useState<string | null>(null);

  // 🖼️ عرض الصفحة: نص أو صورة (رندرة من الملف الأصلي).
  const [viewMode, setViewMode] = useState<"text" | "image">("text");
  const [imageState, setImageState] = useState<"loading" | "ok" | "unavailable">(
    "loading",
  );

  // 🔍 تحديد منطقة على الصورة (نِسَب 0..1) وسؤال المساعد عنها.
  const [region, setRegion] = useState<{ x: number; y: number; w: number; h: number } | null>(
    null,
  );
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [regionExplanation, setRegionExplanation] = useState<string | null>(null);
  const [regionQuestion, setRegionQuestion] = useState("");
  const [isAnalyzingRegion, setIsAnalyzingRegion] = useState(false);
  const [regionError, setRegionError] = useState<string | null>(null);

  const router = useRouter();
  const explanationRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/documents/${documentId}/pages`);
        if (!alive) return;
        if (!res.ok) {
          setLoadError("تعذّر تحميل صفحات المستند.");
          return;
        }
        const data = (await res.json()) as PagesResponse;
        setPages(data.pages);
        setPageCount(data.pageCount);
        setUnreadPages(data.unreadPages);
        // nachdem die Seiten geladen sind, initialPage anwenden (nachdem wir pageCount kennen).
        setInitialPageInitialized(true);
      } catch {
        if (alive) setLoadError("تعذّر تحميل صفحات المستند.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [documentId]);

  const currentRow = pages?.find((p) => p.page === current) ?? null;
  const currentUnread = unreadPages.includes(current);

  const go = useCallback(
    (page: number) => {
      if (page < 1 || page > pageCount) return;
      setCurrent(page);
      setJumpDraft("");
      setImageState("loading");
      setRegion(null);
      setRegionExplanation(null);
      setRegionError(null);
    },
    [pageCount],
  );

  // وضع التعديل السريع للصفحة على الجوال (رقم الصفحة يظهر في الأسفل)
  const [mobilePageInput, setMobilePageInput] = useState("");
  const [isMobileEditMode, setIsMobileEditMode] = useState(false);

  async function handleExplain() {
    if (!currentRow || currentUnread || isExplaining) return;
    setIsExplaining(true);
    setExplainError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/explain-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ page: current, question: question.trim() || undefined }),
      });
      const data = (await res.json().catch(() => null)) as
        | ExplainResponse
        | { error?: { message?: string } }
        | null;
      if (!res.ok || !data || !("explanation" in data)) {
        const message =
          data && "error" in data && data.error?.message
            ? data.error.message
            : "تعذّر توليد الشرح حاليًا.";
        setExplainError(message);
        return;
      }
      // احفظ في التاريخ قبل تحديث الحالة الحالية
      const entry = {
        page: current,
        explanation: data.explanation,
        date: new Date().toLocaleDateString("ar-EG", {
          year: "numeric",
          month: "short",
          day: "numeric",
        }),
      };
      setExplainHistory((prev) => {
        // احتفظ بأحدث 5 سجلات فقط
        const updated = [entry, ...prev].filter(
          (item, index) => index < 5,
        );
        setExplainCount(updated.length);
        return updated;
      });
      setExplanation(data.explanation);
      setExplainedPage(data.page);
      setClaims(data.claims ?? null);
      // الانتقال للشرح بعد الرسم — تجربة قراءة سلسة.
      requestAnimationFrame(() =>
        explanationRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
      );
    } catch {
      setExplainError("تعذّر الاتصال. جرّب تاني.");
    } finally {
      setIsExplaining(false);
    }
  }

  /** اسأل المساعد عن الصفحة — يفتح الشات ومُنبّذ بسياق الصفحة نفسها. */
  function handleAskChat() {
    if (!currentRow || currentUnread) return;
    const params = new URLSearchParams();
    params.set("subject", `${title} — صفحة ${current}`);
    params.set(
      "content",
      `أنا بأسأل عن صفحة ${current} من «${title}».\n\n--- نص الصفحة ${current} ---\n${currentRow.text.slice(0, 4000)}`,
    );
    router.push(`/chat?${params.toString()}`);
  }

  /* ── 🔍 تحديد منطقة على الصورة بالسحب ── */

  function imagePoint(e: React.PointerEvent<HTMLImageElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  }

  function onRegionPointerDown(e: React.PointerEvent<HTMLImageElement>) {
    // الزر الأيمن/اللمس المتعدد مش تحديد.
    if (e.button !== 0) return;
    const p = imagePoint(e);
    dragStartRef.current = p;
    setRegion({ x: p.x, y: p.y, w: 0, h: 0 });
    setRegionExplanation(null);
    setRegionError(null);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onRegionPointerMove(e: React.PointerEvent<HTMLImageElement>) {
    const start = dragStartRef.current;
    if (!start) return;
    const p = imagePoint(e);
    setRegion({
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    });
  }

  function onRegionPointerUp() {
    dragStartRef.current = null;
    setRegion((r) => (r && (r.w < 0.02 || r.h < 0.02) ? null : r));
  }

  async function handleAskRegion() {
    if (!region || isAnalyzingRegion) return;
    setIsAnalyzingRegion(true);
    setRegionError(null);
    try {
      const res = await fetch(`/api/documents/${documentId}/explain-region`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page: current,
          region,
          question: regionQuestion.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; explanation: string }
        | { error?: { message?: string } }
        | null;
      if (!res.ok || !data || !("explanation" in data)) {
        setRegionError(
          data && "error" in data && data.error?.message
            ? data.error.message
            : "تعذّر تحليل الجزء المحدد.",
        );
        return;
      }
      setRegionExplanation(data.explanation);
    } catch {
      setRegionError("تعذّر الاتصال. جرّب تاني.");
    } finally {
      setIsAnalyzingRegion(false);
    }
  }

  return (
    <div className="sheet-card p-5 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="eyebrow eyebrow-flush">صفحات المستند</p>
        {pages && (
          <p className="tag">
            <span className="ltr-num">{pageCount}</span> صفحة
            {unreadPages.length > 0 && (
              <span className="text-amber-600 dark:text-amber-400">
                <span className="ltr-num">{unreadPages.length}</span> غير مقروءة
              </span>
            )}
          </p>
        )}
      </div>

      {loadError && <p className="text-xs text-ink-soft">{loadError}</p>}

      {!pages && !loadError && <p className="text-xs text-ink-soft">بيحمّل الصفحات…</p>}

      {pages && (
        <>
          {/* ---- شريط التنقّل ---- */}
          <div className="flex items-center gap-2 flex-wrap" dir="ltr">
            <button
              onClick={() => go(current - 1)}
              disabled={current <= 1}
              className="btn btn-quiet text-xs px-3 py-1.5 disabled:opacity-40"
              aria-label="الصفحة السابقة"
            >
              ‹
            </button>
            <span className="tag ltr-num">
              {current} / {pageCount}
            </span>
            <button
              onClick={() => go(current + 1)}
              disabled={current >= pageCount}
              className="btn btn-quiet text-xs px-3 py-1.5 disabled:opacity-40"
              aria-label="الصفحة التالية"
            >
              ›
            </button>
            <input
              value={jumpDraft}
              onChange={(e) => setJumpDraft(e.target.value.replace(/[^\d]/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && jumpDraft) go(Number(jumpDraft));
              }}
              placeholder="رقم صفحة"
              inputMode="numeric"
              className="w-24 rounded-[var(--r-sm)] border border-rule bg-paper p-1.5 text-xs outline-none"
              dir="ltr"
            />
            {jumpDraft && (
              <button
                onClick={() => go(Number(jumpDraft))}
                className="btn btn-quiet text-xs px-3 py-1.5"
              >
                اذهب
              </button>
            )}
          </div>

          {/* ---- تبويب العرض: نص / صورة ---- */}
          {!currentUnread && (
            <div className="flex items-center gap-2">
              {(["text", "image"] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  className={`btn text-xs transition-colors ${viewMode === mode ? "btn-marker" : "btn-quiet"}`}
                >
                  {mode === "text" ? "النص" : "الصورة"}
                </button>
              ))}
            </div>
          )}

          {/* ---- نص الصفحة (حالة صادقة) ---- */}
          {currentUnread ? (
            <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-4 text-xs text-ink-soft leading-relaxed">
              <p className="font-semibold text-ink mb-1">الصفحة {current} غير مقروءة</p>
              <p>
                ما نجحش استخراج نص واضح من الصفحة دي (جودة المسح أو العلامة المائية).
                مش هنختلق محتوى مش موجود — جرّب رفع نسخة أوضح من الملف.
              </p>
            </div>
          ) : viewMode === "image" ? (
            /* ---- صورة الصفحة (رندرة من الملف الأصلي) + تحديد منطقة ---- */
            <div className="space-y-2">
              <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-3">
                {imageState === "unavailable" ? (
                  <p className="text-xs text-ink-soft">
                    الصورة مش متاحة للصفحة دي — الملف الأصلي مش مرتبط بالمستند.
                    استخدم عرض النص.
                  </p>
                ) : (
                  <>
                    {/* wrapper بلا padding — نسب التحديد تظبط على أبعاد الصورة نفسها */}
                    <div className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/documents/${documentId}/pages/${current}/image`}
                        alt={`صفحة ${current} من ${title}`}
                        onLoad={() => setImageState("ok")}
                        onError={() => setImageState("unavailable")}
                        onPointerDown={onRegionPointerDown}
                        onPointerMove={onRegionPointerMove}
                        onPointerUp={onRegionPointerUp}
                        className={`w-full rounded-[var(--r-sm)] border border-rule touch-none select-none ${imageState === "loading" ? "invisible h-64" : "cursor-crosshair"}`}
                        draggable={false}
                      />
                      {/* مستطيل التحديد — نِسَب من أبعاد الصورة */}
                      {region && region.w > 0 && region.h > 0 && (
                        <div
                          aria-hidden
                          className="pointer-events-none absolute border-2 border-emerald-500 bg-emerald-500/10"
                          style={{
                            left: `${region.x * 100}%`,
                            top: `${region.y * 100}%`,
                            width: `${region.w * 100}%`,
                            height: `${region.h * 100}%`,
                          }}
                        />
                      )}
                    </div>
                    {imageState === "loading" && (
                      <p className="text-xs text-ink-soft mt-2">بتحمّل صورة الصفحة…</p>
                    )}
                  </>
                )}
              </div>

              {/* أدوات الجزء المحدد — تظهر بعد سحب تحديد حقيقي */}
              {region && region.w >= 0.02 && region.h >= 0.02 && (
                <div className="space-y-2 rounded-[var(--r-sm)] border border-rule bg-paper p-3">
                  <p className="text-xs text-ink-soft">
                    حددت جزء من الصفحة — اسأل عنه أو اضغط تحليل مباشرة.
                  </p>
                  <input
                    value={regionQuestion}
                    onChange={(e) => setRegionQuestion(e.target.value)}
                    placeholder="سؤال اختياري — مثلًا: اشرح الرسمة دي"
                    className="w-full rounded-[var(--r-sm)] border border-rule bg-paper p-2.5 text-sm outline-none"
                  />
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => void handleAskRegion()}
                      disabled={isAnalyzingRegion}
                      className="btn btn-marker text-sm disabled:opacity-40"
                    >
                      {isAnalyzingRegion ? "بيحلّل…" : "اسأل عن الجزء المحدد"}
                    </button>
                    <button
                      onClick={() => {
                        setRegion(null);
                        setRegionExplanation(null);
                        setRegionError(null);
                      }}
                      className="btn btn-quiet text-sm"
                    >
                      امسح التحديد
                    </button>
                  </div>
                  {regionError && <p className="text-xs text-redpen">{regionError}</p>}
                  {regionExplanation && (
                    <div className="space-y-1 border-t border-rule pt-2">
                      <span className="tag ltr-num">
                        [المصدر: {title} — صفحة {current} — جزء محدد]
                      </span>
                      <p className="text-sm text-ink leading-7 whitespace-pre-wrap">
                        {regionExplanation}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-[var(--r-sm)] border border-rule bg-paper p-4">
              <p className="text-xs text-ink leading-relaxed whitespace-pre-wrap max-h-80 overflow-y-auto">
                {currentRow?.text || "الصفحة دي فاضية."}
                {currentRow?.truncated && (
                  <span className="text-ink-soft"> … (النص مختصر في العرض)</span>
                )}
              </p>
            </div>
          )}

          {/* ---- الشرح ---- */}
          {!currentUnread && (
            <div className="space-y-2 border-t border-rule pt-3">
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleExplain();
                }}
                placeholder="سؤال اختياري — مثلًا: فهّمني الفرق بين B2B و B2C"
                className="w-full rounded-[var(--r-sm)] border border-rule bg-paper p-2.5 text-sm outline-none"
              />
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => void handleExplain()}
                  disabled={isExplaining}
                  className="btn btn-marker text-sm transition-colors disabled:opacity-40"
                >
                  {isExplaining ? "بيشرح…" : `اشرح الصفحة ${current}`}
                </button>
                <button
                  onClick={handleAskChat}
                  className="btn btn-quiet text-sm"
                  title="يفتح الشات مع نص الصفحة كسياق"
                >
                  اسأل المساعد عن الصفحة
                </button>
              </div>
              {explainError && (
                <p className="text-xs text-redpen">{explainError}</p>
              )}
            </div>
          )}

          {explanation && explainedPage !== null && (
            <div ref={explanationRef} className="space-y-2 border-t border-rule pt-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="eyebrow eyebrow-flush">شرح الصفحة {explainedPage}</p>
                <span className="tag ltr-num" title={title}>
                  [المصدر: {title} — صفحة {explainedPage}]
                </span>
              </div>
              <p className="text-sm text-ink leading-7 whitespace-pre-wrap">{explanation}</p>
              {/* 🔍 شارة التحقق — كل ادعاء مدعوم بدليل نصي من الصفحة أو يُعلَم */}
              {claims && claims.length > 0 && (
                <div className="space-y-1">
                  {claims.every((c) => c.verified) ? (
                    <span className="tag text-emerald-600 dark:text-emerald-400">
                      ✓ كل نقاط الشرح مدعومة من نص الصفحة
                    </span>
                  ) : (
                    <span className="tag text-amber-600 dark:text-amber-400">
                      ⚠ <span className="ltr-num">
                        {claims.filter((c) => !c.verified).length}
                      </span>{" "}
                      نقطة مش موجودة نصّها في الصفحة — راجعها قبل الاعتماد عليها
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* قسم تاريخ الشرح */}
            {explainHistory.length > 0 && (
              <div className="mt-3 pt-3 border-t border-rule/60 text-xs text-ink-soft">
                <span className="font-semibold">سجل الشرح:</span>
                {explainHistory.map((h, idx) => (
                  <div key={idx} className="cursor-pointer hover:text-ink transition-colors">
                    صفحه {h.page} — {h.date}
                  </div>
                ))}
              </div>
            )}

            {/* قسم التنقل السريع على الجوال */}
            {pageCount > 1 && window.innerWidth < 768 && (
              <div className="mt-3 p-2 border-t border-rule/60 bg-paper text-ink-soft">
                <span className="font-semibold text-xs">صفحة {current} من {pageCount}</span>
                <input
                  value={mobilePageInput}
                  onChange={(e) => setMobilePageInput(e.target.value.replace(/[^\d]/g, ""))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && mobilePageInput && Number(mobilePageInput) >= 1 && Number(mobilePageInput) <= pageCount) {
                      setCurrent(Number(mobilePageInput));
                      setMobilePageInput("");
                      setIsMobileEditMode(false);
                    }
                  }}
                  onBlur={() => setIsMobileEditMode(false)}
                  placeholder="انتقل لصفحة"
                  className="w-full rounded-[var(var(--r-sm)) border border-rule bg-paper p-2 text-sm outline-none text-ink mt-1"
                  aria-label="انتقل لصفحة محددة"
                  type="number"
                  min="1"
                  max={pageCount}
                />
                <button
                  onClick={() => setIsMobileEditMode(!isMobileEditMode)}
                  className="btn btn-quiet text-xs absolute right-2 hidden sm:block"
                  aria-label="إغلاق 입력 모드"
                >
                  ✕
                </button>
                {isMobileEditMode && (
                  <button
                    onClick={() => {
                      if (mobilePageInput && Number(mobilePageInput) >= 1 && Number(mobilePageInput) <= pageCount) {
                        setCurrent(Number(mobilePageInput));
                        setMobilePageInput("");
                        setIsMobileEditMode(false);
                      }
                    }}
                    className="btn btn-marker text-xs mt-2"
                    aria-label="الذهاب للصفحة"
                  >
                    اذهب
                  </button>
                )}
              </div>
            )}
          )}

          {/* ---- 📝 امتحان ذاتي من الصفحات (P5) ---- */}
          {pages && (
            <div className="border-t border-rule pt-3">
              <DocumentSelfQuiz documentId={documentId} onJumpToPage={go} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
