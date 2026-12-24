"use client";

import { useState } from "react";
import type { PaymentInstructions } from "@/lib/plans/payment-instructions";

/**
 * بيانات التحويل اليدوي + مرجع الطلب — المكان الوحيد اللي بيترسم فيه
 * «حوّل على الرقم ده واكتب المرجع ده».
 *
 * ⚠️ الأرقام نفسها **مش** في الكود: بتيجي من `app_settings` أو متغيّرات
 * `BILLING_*` عبر lib/plans/payment-instructions.ts. لو لسه مش متظبطة،
 * بنقولها بصراحة بدل ما نعرض خانة فاضية أو رقم مخترع.
 *
 * المرسل هنا عرض/نسخ فقط — مفيش أي تأكيد دفع في المكوّن ده (ده شغل
 * PaymentConfirmForm، والمرجع مش دليل دفع).
 */
export default function TransferDetails({
  instructions,
  orderReference,
}: {
  instructions: PaymentInstructions;
  orderReference?: string | null;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(value);
      window.setTimeout(() => setCopied((current) => (current === value ? null : current)), 2000);
    } catch {
      // المتصفح رفض الوصول للحافظة — المستخدم يقدر يحدد الرقم بصباعه.
      setCopied(null);
    }
  }

  return (
    <div className="space-y-3">
      {orderReference && (
        <div className="rounded-xl border border-[var(--interactive)]/40 bg-[var(--interactive)]/10 p-4">
          <p className="text-xs font-bold text-[var(--interactive-ink)] mb-1">مرجع طلبك</p>
          <div className="flex flex-wrap items-center gap-3">
            <b className="font-mono text-xl tracking-wider text-[var(--text)]" dir="ltr">
              {orderReference}
            </b>
            <button
              type="button"
              onClick={() => void copy(orderReference)}
              className="rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-bold text-[var(--text-muted)] hover:text-[var(--text)]"
            >
              {copied === orderReference ? "اتنسخ ✓" : "انسخ"}
            </button>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
            اكتب المرجع ده في خانة <b>ملاحظة التحويل</b> مع اسمك. من غيره بنطابق التحويل
            بالمبلغ والوقت بس — والمرجع بيوفّر وقتك ووقتنا.
          </p>
        </div>
      )}

      {instructions.hasDestination ? (
        <ul className="space-y-2">
          {instructions.methods
            .filter((m) => m.value)
            .map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-1)] px-3 py-2.5"
              >
                <span className="text-sm font-bold text-[var(--text)]">{m.label}</span>
                <span className="flex items-center gap-2">
                  <b className="font-mono text-sm text-[var(--text)]" dir="ltr">
                    {m.value}
                  </b>
                  <button
                    type="button"
                    onClick={() => void copy(m.value ?? "")}
                    className="rounded-lg border border-[var(--border-strong)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    {copied === m.value ? "اتنسخ ✓" : "انسخ"}
                  </button>
                </span>
              </li>
            ))}
        </ul>
      ) : (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[13px] leading-relaxed text-amber-600">
          بيانات التحويل (إنستا باي / فودافون كاش) هتظهر هنا أول ما الإدارة تضيفها.
          لحد ساعتها اطلب من الدعم داخل المنصة وهو يبعتلك البيانات.
        </div>
      )}

      {instructions.note && (
        <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">{instructions.note}</p>
      )}

      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
        بعد التحويل سجّل وسيلة الدفع ورقم العملية — الإدارة بتراجع الطلب وبتطابق المبلغ
        والمرجع على المحفظة. صورة التحويل تلميح مش إثبات.
      </p>
    </div>
  );
}
