"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Loader2, Snowflake } from "lucide-react";
import type { UiText } from "../types";

interface ShopModalProps {
  isOpen: boolean;
  onClose: () => void;
  xp: number;
  canUnlockNextDayEarly: boolean;
  nextLockedDay: number;
  uiText: UiText;
  onUnlockNextDayEarly: () => void;
}

export function ShopModal({
  isOpen,
  onClose,
  xp,
  canUnlockNextDayEarly,
  nextLockedDay,
  uiText,
  onUnlockNextDayEarly,
}: ShopModalProps) {
  // C28 — تجميد السلسلة: منطق سيرفر كامل (عمود + RPC + احترام في _streak_apply)
  const [freezes, setFreezes] = useState<number | null>(null);
  const [freezesXp, setFreezesXp] = useState<number>(xp);
  const [buying, setBuying] = useState(false);
  const [freezeMsg, setFreezeMsg] = useState("");

  const loadFreezes = useCallback(async () => {
    try {
      const res = await fetch("/api/shop/streak-freeze");
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) {
        setFreezes(d.freezes as number);
        setFreezesXp(d.xp as number);
      }
    } catch { /* تجاهل — العرض بس */ }
  }, []);

  useEffect(() => {
    if (isOpen) void loadFreezes();
  }, [isOpen, loadFreezes]);

  const buyFreeze = async () => {
    if (buying) return;
    setBuying(true);
    setFreezeMsg("");
    try {
      const res = await fetch("/api/shop/streak-freeze", { method: "POST" });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) {
        setFreezes(d.freezes as number);
        setFreezesXp(d.xp as number);
        setFreezeMsg("اتشرى تجميد — لو غبت يوم السلسلة مش هتتكسر ❄️");
      } else {
        setFreezeMsg(d?.error ?? "فشل الشراء — حاول تاني.");
      }
    } catch {
      setFreezeMsg("مشكلة شبكة — حاول تاني.");
    } finally {
      setBuying(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 backdrop-blur-sm p-4">
      <div className="sheet-card card-lift p-6 w-full max-w-md space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="eyebrow eyebrow-flush mb-1.5">المتجر</p>
            <h3 className="h3">اصرف نقاطك</h3>
          </div>
          <button onClick={onClose} aria-label="إغلاق" className="mono text-ink-soft hover:text-ink px-2 py-1 rounded-[6px] hover:bg-paper-3 transition">
            ✕
          </button>
        </div>

        <div className="flex items-baseline justify-between bg-paper rounded-[var(--r-sm)] px-4 py-3">
          <span className="tag">رصيدك</span>
          <span className="ltr-num font-display font-extrabold text-xl text-ink tnum">{xp} XP</span>
        </div>

        {/* ✅ C28 — «تجميد السلسلة» رجع بمنطق سيرفر كامل: عمود profiles.streak_freezes
            + RPC _streak_freeze_buy (خصم XP حقيقي) + احترامه في _streak_apply
            (غياب يوم واحد بيتم تغطيته بدل كسر السلسلة). */}
        <div className="bg-paper p-4 rounded-[var(--r-sm)] border border-rule">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-sm font-bold text-ink mb-0.5 flex items-center gap-1.5">
                <Snowflake size={14} aria-hidden /> تجميد السلسلة
              </h4>
              <p className="text-[11px] text-ink-soft leading-relaxed">
                لو غبت يوم، السلسلة مش هتتكسر — التجميد بيشتغل لوحده. معاك {freezes ?? "…"} من 2.
              </p>
            </div>
            <button
              onClick={() => void buyFreeze()}
              disabled={buying || freezes === null || (freezes ?? 0) >= 2 || freezesXp < 200}
              className="btn btn-marker text-xs shrink-0 tnum disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {buying ? <Loader2 size={12} className="animate-spin" aria-hidden /> : null} 200 XP
            </button>
          </div>
          {freezeMsg ? <p className="mt-2 text-[11px] text-ink-soft">{freezeMsg}</p> : null}
        </div>

        <div
          className={`bg-paper p-4 rounded-[var(--r-sm)] border border-rule flex items-center justify-between gap-3 ${
            canUnlockNextDayEarly ? "" : "opacity-55"
          }`}
        >
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-ink mb-0.5">افتح اللي بعده بدري</h4>
            <p className="text-[11px] text-ink-soft leading-relaxed">
              {canUnlockNextDayEarly
                ? `هيفتحلك ${uiText.stepPrefix} ${nextLockedDay} من غير ما تستنى تخلّص الحالي.`
                : "مفيش خطوة تانية تقدر تفتحها دلوقتي."}
            </p>
          </div>
          <button
            onClick={onUnlockNextDayEarly}
            disabled={!canUnlockNextDayEarly}
            className="btn btn-marker text-xs shrink-0 tnum disabled:opacity-40 disabled:cursor-not-allowed"
          >
            150 XP
          </button>
        </div>

        <div className="flex justify-end">
          <button onClick={onClose} className="btn btn-quiet text-sm">
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
