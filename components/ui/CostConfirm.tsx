"use client";

import React from "react";
import Link from "next/link";

/**
 * CostConfirm — كارت تأكيد التكلفة الموحّد لكل العمليات الثقيلة.
 * بيتعرض قبل أي عملية ليها تكلفة (تفريغ صوت، TTS، AI على ملفات كبيرة…)
 * عشان الطالب يشوف التكلفة ويوافق قبل التنفيذ.
 */
export function CostConfirm({
  open,
  title,
  message,
  confirmLabel = "تأكيد ومتابعة",
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="sheet-card p-4 space-y-3"
      style={{ border: "1.5px dashed var(--rule-strong)" }}
      role="alertdialog"
      aria-label="تأكيد تكلفة العملية"
    >
      <p className="font-display font-bold text-ink m-0">⚠️ {title}</p>
      <p className="text-xs text-ink-soft leading-relaxed m-0">{message}</p>
      <p className="text-[10px] text-ink-soft m-0">
        تفاصيل استهلاكك في <Link href="/dashboard/usage" className="underline">صفحة الاستهلاك</Link>.
      </p>
      <div className="flex gap-2">
        <button type="button" onClick={onConfirm} disabled={busy} className="btn btn-marker text-xs">
          {busy ? "…" : confirmLabel}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="btn btn-quiet text-xs">
          إلغاء
        </button>
      </div>
    </div>
  );
}
