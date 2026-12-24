"use client";

import { useEffect, useRef, useState } from "react";
import PaymentConfirmForm from "@/components/store/PaymentConfirmForm";
import TransferDetails from "@/components/plans/TransferDetails";
import type { PaymentInstructions } from "@/lib/plans/payment-instructions";
import { createPurchaseRequest } from "@/lib/store/purchase-client";

/**
 * تدفق طلب الاشتراك داخل التطبيق (بدل الواتساب): إنشاء طلب ثم تأكيد الدفع.
 * يعرف إن كان للمستخدم طلب نشط لنفس الباقة فيعرض حالته بدل التكرار.
 */
export default function CheckoutRequestClient({
  planKey,
  period,
  durationDays,
  isAuthenticated,
  paymentsEnabled,
  waHref,
  instructions,
}: {
  planKey: string;
  /** فترة الاشتراك — weekly (افتراضي) أو monthly. */
  period?: "weekly" | "monthly";
  durationDays?: number;
  isAuthenticated: boolean;
  paymentsEnabled: boolean;
  waHref?: string;
  /** بيانات التحويل + ملاحظتها — من app_settings/البيئة، مش مكتوبة في الكود. */
  instructions: PaymentInstructions;
}) {
  const [requestId, setRequestId] = useState<string | null>(null);
  const [orderReference, setOrderReference] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [coupon, setCoupon] = useState("");
  const checkedActive = useRef(false);

  // لو فيه طلب نشط لنفس الباقة، اعرضه بدل محاولة إنشاء مكرر (الـ API يرجع 409).
  useEffect(() => {
    if (!isAuthenticated || checkedActive.current) return;
    checkedActive.current = true;
    (async () => {
      try {
        const res = await fetch("/api/store/purchase-requests", { cache: "no-store" });
        const body = await res.json().catch(() => null);
        const requests = (body?.requests ?? []) as Array<{
          id: string;
          kind: string;
          plan_key: string | null;
          status: string;
          ticket_id?: string | null;
          order_reference?: string | null;
        }>;
        const active = requests.find(
          (r) => r.kind === "plan" && r.plan_key === planKey && (r.status === "awaiting_payment" || r.status === "payment_submitted")
        );
        if (active) {
          setRequestId(active.id);
          setTicketId(active.ticket_id ?? null);
          setOrderReference(active.order_reference ?? null);
          setSubmitted(active.status === "payment_submitted");
        }
      } catch {
        // لا شيء — المستخدم ينشئ الطلب يدويًا.
      }
    })();
  }, [isAuthenticated, planKey]);

  async function createRequest(viaSupport: boolean) {
    setError(null);
    setCreating(true);
    const result = await createPurchaseRequest({ kind: "plan", planKey, period, durationDays, viaSupport, couponCode: coupon.trim() || undefined });
    setCreating(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRequestId(result.data.requestId);
    setTicketId(result.data.ticketId ?? null);
    setOrderReference(result.data.orderReference ?? null);
  }

  /**
   * ⚠️ `paymentsEnabled` بيخص **الدفع الآلي** (بوابة/تجديد تلقائي)، مش إنشاء
   * الطلب. الطلب بتحويل يدوي بيشتغل والفلاج مقفول — ده اللي بيخلي
   * /plans خطوة طلب حقيقية بدل صفحة بتقول «تواصل مع الدعم». التحويل
   * والمراجعة بيد الإدارة في الحالتين.
   */
  const autoPaymentNote = !paymentsEnabled ? (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] leading-relaxed text-amber-600">
      الدفع الآلي موقوف حاليًا — التحويل يدوي والإدارة بتفعّل الاشتراك بعد المراجعة.
    </div>
  ) : null;

  if (!isAuthenticated) {
    return (
      <div className="space-y-3">
        <a
          href="/login"
          className="inline-block w-full text-center rounded-xl font-bold py-3.5 transition bg-gradient-to-r from-violet-500 to-fuchsia-500 text-white hover:brightness-110"
        >
          سجّل الدخول لطلب الاشتراك
        </a>
        {waHref && (
          <a
            href={waHref}
            target="_blank"
            rel="noreferrer"
            className="block w-full text-center rounded-xl font-bold py-3 transition border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
          >
            أو تواصل عبر واتساب
          </a>
        )}
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="space-y-3">
        {autoPaymentNote}
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-300 font-bold text-sm">
          ✅ تم إرسال تأكيد الدفع — طلبك قيد المراجعة وسيصلك إشعار بالنتيجة.
          {orderReference ? (
            <span className="mt-1 block font-normal">
              مرجع طلبك: <b className="font-mono" dir="ltr">{orderReference}</b> — احتفظ بيه لو رجعت للدعم.
            </span>
          ) : null}
        </div>
        <TransferDetails instructions={instructions} orderReference={orderReference} />
      </div>
    );
  }

  if (requestId) {
    return (
      <div className="space-y-3">
        {autoPaymentNote}
        {ticketId && (
          <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-3 text-sm text-violet-300">
            فتحنا لك محادثة دعم بتفاصيل الطلب — تقدر تكمل مع الإدارة من هناك:{" "}
            <a href={`/inbox?category=support&ticket=${encodeURIComponent(ticketId)}`} className="underline font-bold">
              اذهب إلى المحادثة ↗
            </a>
          </div>
        )}
        {waHref && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300">
            محتاج مساعدة أسرع؟{" "}
            <a href={waHref} target="_blank" rel="noreferrer" className="underline font-bold">
              تواصل مع الدعم عبر واتساب ↗
            </a>
          </div>
        )}
        <TransferDetails instructions={instructions} orderReference={orderReference} />
        <p className="text-sm text-[var(--muted)]">حولت المبلغ؟ سجّل وسيلة الدفع ورقم العملية ليتراجع طلبك.</p>
        <PaymentConfirmForm
          requestId={requestId}
          onConfirmed={() => setSubmitted(true)}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {autoPaymentNote}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
          {error}
        </div>
      )}
      <input
        value={coupon}
        onChange={(e) => setCoupon(e.target.value)}
        placeholder="كود خصم (اختياري)"
        dir="ltr"
        maxLength={30}
        className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]"
      />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => createRequest(false)}
          disabled={creating}
          className="rounded-xl font-bold py-3.5 transition bg-gradient-to-r from-emerald-500 to-teal-500 text-white hover:brightness-110 disabled:opacity-50"
        >
          {creating ? "جارٍ إنشاء الطلب…" : "اطلب الاشتراك"}
        </button>
        <button
          type="button"
          onClick={() => createRequest(true)}
          disabled={creating}
          className="rounded-xl font-bold py-3.5 transition border border-violet-500/40 text-violet-300 hover:bg-violet-500/10 disabled:opacity-50"
        >
          اطلب عبر رسايل الدعم
        </button>
        {waHref ? (
          <a
            href={waHref}
            target="_blank"
            rel="noreferrer"
            className="rounded-xl font-bold py-3.5 text-center transition border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
          >
            تواصل عبر واتساب
          </a>
        ) : (
          <a
            href="/inbox?category=support"
            className="rounded-xl font-bold py-3.5 text-center transition border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
          >
            تواصل مع الدعم
          </a>
        )}
      </div>
      <p className="text-xs text-[var(--muted-2)] text-center">
        سينشئ طلبًا بحالة «بانتظار الدفع» — بعد التحويل أكّد الدفع هنا، والإدارة تراجع الطلب وتفعّل الاشتراك.
        ولو تحب، كمل مع الدعم من داخل المنصة أو عبر واتساب.
      </p>
    </div>
  );
}
