"use client";

/**
 * الحزم المجمعة (bundles) في صفحة /plans — اشتراك + كريدت هدية بسعر واحد.
 * نفس مسار الدفع اليدوي: طلب → تأكيد برقم العملية → مراجعة الإدارة
 * (الموافقة بتفعّل الاشتراك + تشحن الكريدت الهدية معًا).
 */

import { useCallback, useEffect, useState } from "react";
import PaymentConfirmForm from "@/components/store/PaymentConfirmForm";
import { createClient } from "@/lib/supabase/client";
import {
  cancelPurchaseRequest,
  createPurchaseRequest,
  fetchMyRequests,
  type PurchaseRequestClientRow,
} from "@/lib/store/purchase-client";

type Bundle = {
  id: string;
  title_ar: string;
  plan_key: string;
  period: string;
  bonus_credits: number;
  price: number;
  currency: string | null;
  original_price: number | null;
  discount_percentage: number | null;
  badge_ar: string | null;
};

const ACTIVE_STATUSES = ["awaiting_payment", "payment_submitted"] as const;

const PLAN_LABELS: Record<string, string> = { basic: "Basic", pro: "Pro", ultra: "Ultra" };

export function BundlesPanel({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [bundles, setBundles] = useState<Bundle[] | null>(null);
  const [requests, setRequests] = useState<PurchaseRequestClientRow[]>([]);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [createdReference, setCreatedReference] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshRequests = useCallback(async () => {
    const result = await fetchMyRequests();
    if (result.ok) setRequests(result.data.requests.filter((r) => r.kind === "bundle"));
  }, []);

  useEffect(() => {
    // العميل يُنشأ جوّه الـeffect فقط — تمريره كـprop من Server Component
    // كان بيفسّر الـprerender (استدعاء ذاتي في تسلسل الـprops الدائرية).
    const supabase = createClient();
    let alive = true;
    void supabase
      .from("bundles")
      .select("id, title_ar, plan_key, period, bonus_credits, price, currency, original_price, discount_percentage, badge_ar")
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => {
        if (alive) setBundles((data ?? []) as Bundle[]);
      });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refreshRequests جزء من دورة الطلب
    void refreshRequests();
    return () => { alive = false; };
  }, [refreshRequests]);

  async function orderBundle(bundleId: string) {
    setBusyId(bundleId);
    setMessage(null);
    const result = await createPurchaseRequest({ kind: "bundle", bundleId });
    setBusyId(null);
    if (!result.ok) {
      setMessage({ ok: false, text: result.error });
      return;
    }
    const reference = result.data.orderReference ?? null;
    setCreatedReference(reference);
    setMessage({
      ok: true,
      text: reference
        ? `اتعمل الطلب — مرجعه ${reference}. اكتبه في ملاحظة التحويل وبعدين أكّد الدفع.`
        : "اتعمل الطلب — كمّل الدفع وبعدين أكّده بالرقم المرجعي.",
    });
    setConfirmingId(result.data.requestId);
    await refreshRequests();
  }

  if (!bundles || bundles.length === 0) return null;

  return (
    <section className="mt-10" aria-labelledby="bundles-title">
      <h2 id="bundles-title" className="text-xl font-extrabold text-[var(--text)] mb-2">حزم مجمّعة — اشتراك + كريدت هدية</h2>
      <p className="text-[var(--text-muted)] text-sm mb-4">اشتراك كامل + رصيد كريدت إضافي بسعر أقل من شرايهم منفصلين.</p>

      {message && (
        <p
          role="status"
          className={`mb-3 rounded-[var(--r-md,12px)] border px-3 py-2 text-[12px] ${
            message.ok
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600"
              : "border-rose-500/30 bg-rose-500/10 text-rose-600"
          }`}
        >
          {message.text}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {bundles.map((b) => {
          const hasActive = requests.some(
            (r) => r.bundle_id === b.id && ACTIVE_STATUSES.includes(r.status as typeof ACTIVE_STATUSES[number]),
          );
          return (
            <div key={b.id} className="relative rounded-3xl border-2 border-amber-500/50 bg-[var(--surface-1)] p-6 flex flex-col">
              {b.badge_ar && (
                <span className="absolute -top-3 left-4 rounded-full bg-amber-500 px-3 py-1 text-[11px] font-bold text-white">{b.badge_ar}</span>
              )}
              <h3 className="text-lg font-extrabold text-[var(--text)]">{b.title_ar}</h3>
              <p className="text-[13px] text-[var(--text-muted)] mt-1 mb-3">
                اشتراك {PLAN_LABELS[b.plan_key] ?? b.plan_key} {b.period === "monthly" ? "شهري" : "أسبوعي"}
                {b.bonus_credits > 0 ? <> + <b className="text-[var(--text)]">{b.bonus_credits}</b> كريدت هدية</> : null}
              </p>
              <p className="text-2xl font-extrabold text-[var(--interactive-ink)] mb-4 ltr-num tnum">
                {Number(b.price).toFixed(2)} {b.currency || "EGP"}
                {b.original_price && Number(b.original_price) > Number(b.price) && (
                  <>
                    <s className="text-[var(--text-muted)] font-normal text-[13px] mr-2 ltr-num tnum">{Number(b.original_price).toFixed(2)}</s>
                    {b.discount_percentage ? <span className="text-emerald-500 text-[11px] font-extrabold">-{Number(b.discount_percentage).toFixed(0)}%</span> : null}
                  </>
                )}
              </p>
              {!isAuthenticated ? (
                <a href="/login" className="mt-auto block w-full text-center rounded-xl font-bold py-3 bg-[var(--interactive)]/15 text-[var(--interactive-ink)]">
                  سجّل الدخول لطلب الحزمة
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => void orderBundle(b.id)}
                  disabled={busyId === b.id || hasActive}
                  className="mt-auto w-full rounded-xl font-bold py-3 bg-gradient-to-r from-[var(--interactive)] to-[var(--accent-highlight)] text-[var(--on-accent)] disabled:opacity-50"
                >
                  {hasActive ? "عندك طلب مفتوح للحزمة دي" : busyId === b.id ? "جارٍ إنشاء الطلب…" : "اطلب الحزمة"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {confirmingId && (
        <div className="mt-4 rounded-[var(--r-md,12px)] border border-emerald-500/30 bg-[var(--surface-1)] p-4 space-y-2">
          <h3 className="font-extrabold text-[14px] text-[var(--text)]">تأكيد الدفع</h3>
          {createdReference && (
            <p className="text-[12px] text-[var(--text-muted)]">
              مرجع الطلب: <b className="font-mono text-[var(--text)]" dir="ltr">{createdReference}</b> — اكتبه في ملاحظة التحويل.
            </p>
          )}
          <p className="text-[11px] text-[var(--text-muted)]">
            حوّلت المبلغ؟ سجّل وسيلة الدفع ورقم العملية، والحزمة بتتفعّل بعد مراجعة الإدارة.
          </p>
          <PaymentConfirmForm
            requestId={confirmingId}
            onConfirmed={() => {
              setConfirmingId(null);
              setMessage({ ok: true, text: "اتسجّل تأكيد الدفع — هيوصلك إشعار بعد المراجعة." });
              void refreshRequests();
            }}
            onCancel={() => setConfirmingId(null)}
          />
        </div>
      )}

      {requests.length > 0 && (
        <div className="mt-4 space-y-2">
          {requests.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 rounded-[var(--r-sm,8px)] border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2 text-[12px]">
              {r.order_reference && (
                <span className="font-mono text-[11px] text-[var(--text-muted)]" dir="ltr">{r.order_reference}</span>
              )}
              <span className="font-bold text-[var(--text)] ltr-num tnum">{r.amount != null ? `${Number(r.amount).toFixed(0)} ${r.currency}` : ""}</span>
              <span className={`rounded-full border px-2 py-0.5 ${
                r.status === "approved" ? "text-emerald-600 border-emerald-500/30"
                : r.status === "payment_submitted" ? "text-amber-600 border-amber-500/30"
                : r.status === "rejected" ? "text-rose-600 border-rose-500/30"
                : "text-[var(--text-muted)] border-[var(--border-strong)]"
              }`}>
                {r.status === "awaiting_payment" ? "بانتظار الدفع"
                : r.status === "payment_submitted" ? "قيد المراجعة"
                : r.status === "approved" ? "تم التفعيل ✅"
                : r.status === "rejected" ? "مرفوض" : "ملغى"}
              </span>
              {r.status === "awaiting_payment" && (
                <button type="button" onClick={() => setConfirmingId(r.id)} className="text-[11px] text-emerald-600 underline underline-offset-4">أكّد الدفع</button>
              )}
              {r.status === "awaiting_payment" && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await cancelPurchaseRequest(r.id);
                    if (res.ok) { setMessage({ ok: true, text: "تم إلغاء الطلب." }); await refreshRequests(); }
                    else setMessage({ ok: false, text: res.error });
                  }}
                  className="text-[11px] text-rose-500 underline underline-offset-4"
                >
                  إلغاء
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
