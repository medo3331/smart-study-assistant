"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Snowflake } from "lucide-react";

/* ==========================================================================
   💠 لوحة «اصرف نقاطك» — جزء من المتجر (/shop) ومودال الداشبورد

   بتدير رصيد XP وتجميد السلسلة (منطق سيرفر كامل: /api/shop/streak-freeze
   + RPC _streak_freeze_buy + احترامه في _streak_apply).
   مكتفية بنفسها — بتجيب رصيدها وتعرضه وتشتري بيها.
   ========================================================================== */

export function XpSpendPanel() {
  const [freezes, setFreezes] = useState<number | null>(null);
  const [xp, setXp] = useState<number | null>(null);
  const [buying, setBuying] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/shop/streak-freeze", { cache: "no-store" });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) {
        setFreezes(d.freezes as number);
        setXp(d.xp as number);
      }
    } catch {
      /* تجاهل — العرض بس */
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- تحميل الرصيد مرة واحدة عند الفتح
    void load();
  }, [load]);

  const buyFreeze = async () => {
    if (buying) return;
    setBuying(true);
    setMsg("");
    try {
      const res = await fetch("/api/shop/streak-freeze", { method: "POST" });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.success) {
        setFreezes(d.freezes as number);
        setXp(d.xp as number);
        setMsg("اتشرى تجميد — لو غبت يوم السلسلة مش هتتكسر ❄️");
      } else {
        setMsg(d?.error ?? "مشكلة في الشراء — حاول تاني.");
      }
    } catch {
      setMsg("مشكلة شبكة — حاول تاني.");
    } finally {
      setBuying(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between bg-paper rounded-[var(--r-sm)] px-4 py-3">
        <span className="tag">رصيدك</span>
        <span className="ltr-num font-display font-extrabold text-xl text-ink tnum">
          {xp === null ? "…" : `${xp} XP`}
        </span>
      </div>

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
            disabled={buying || freezes === null || (freezes ?? 0) >= 2 || (xp ?? 0) < 200}
            className="btn btn-marker text-xs shrink-0 tnum disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {buying ? <Loader2 size={12} className="animate-spin" aria-hidden /> : null} 200 XP
          </button>
        </div>
        {msg ? <p className="mt-2 text-[11px] text-ink-soft">{msg}</p> : null}
      </div>
    </div>
  );
}
