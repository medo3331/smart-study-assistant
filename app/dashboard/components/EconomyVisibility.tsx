"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { fetchBalance } from "@/lib/shop/shop-data";
import { CREDITS_CHANGED_EVENT } from "@/lib/upsell/use-plan-quota";

/** عقد /api/chat/usage — نفس ChatUsageStatus من lib/ai/chat-usage + رصيد المحفظة. */
type ChatUsageStatus = {
  rolling: { limit: number; windowHours: number; used: number; remaining: number; resetAt: string | null };
  daily: { day: string | null; messages: number; creditsConsumed: number; resetAt: string | null };
  creditsBalance: number;
};

/** وقت محلي قصير (HH:MM) من ISO — null لو التاريخ غير صالح. */
function formatClock(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Phase 4.1A — Coins Balance (real source: coin_balance via fetchBalance)
 * Compact pill, no large card, no hard-coded amount.
 */
export function CoinsBalanceCard() {
  const [balance, setBalance] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [burst, setBurst] = useState<number | null>(null);
  // عدّاد لكل burst — بدل Date.now() في الـ key (مخالف لقواعد purity أثناء الرندر)
  const [burstSeq, setBurstSeq] = useState(0);
  const reduceMotion = useReducedMotion();
  const burstTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let alive = true;
    void (async () => {
      try {
        const res = await fetchBalance(supabase);
        if (!alive) return;
        if (res.data !== null) setBalance(res.data);
      } catch {}
      if (alive) setLoading(false);
    })();

    const handler = (e: Event) => {
      const ce = e as CustomEvent<{ awarded?: number; balance?: number }>;
      const d = ce.detail;
      if (!d || typeof d.balance !== "number" || typeof d.awarded !== "number" || d.awarded <= 0) return;
      if (!alive) return;
      setBalance(d.balance);
      // micro burst +N
      setBurst(d.awarded);
      setBurstSeq((s) => s + 1);
      if (burstTimer.current) clearTimeout(burstTimer.current);
      burstTimer.current = setTimeout(() => setBurst(null), 1400);
    };
    window.addEventListener("foundation:coins", handler as EventListener);

    // Also listen to generic shop balance updates if any (purchase, wheel) — not required but keeps pill fresh
    const onShopBalance = (e: Event) => {
      const ce = e as CustomEvent<{ balance?: number }>;
      if (typeof ce.detail?.balance === "number") setBalance(ce.detail.balance);
    };
    window.addEventListener("shop:balance", onShopBalance as EventListener);

    return () => {
      alive = false;
      window.removeEventListener("foundation:coins", handler as EventListener);
      window.removeEventListener("shop:balance", onShopBalance as EventListener);
      if (burstTimer.current) clearTimeout(burstTimer.current);
    };
  }, []);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border backdrop-blur-xl p-4 flex items-center justify-between"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 24px var(--shade)" }}
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-400 text-lg">🪙</div>
        <div>
          <p className="text-xs font-semibold text-[var(--text-muted)] tracking-wide">Coins</p>
          {loading ? (
            <div className="mt-1 h-5 w-16 animate-pulse rounded bg-[var(--rule)]" aria-hidden />
          ) : (
            <p className="text-lg font-extrabold text-[var(--text)] leading-none mt-0.5">
              {balance ?? 0}
            </p>
          )}
        </div>
      </div>

      <div className="text-left">
        <Link
          href="/shop"
          className="text-xs font-semibold text-[var(--accent)] hover:opacity-80 transition"
        >
          المتجر ←
        </Link>
        <p className="text-[11px] text-[var(--text-muted)] mt-1">الرصيد من coin_balance()</p>
      </div>

      {/* micro +N burst */}
      <AnimatePresence>
        {burst !== null && (
          <motion.div
            key={`burst-${burst}-${burstSeq}`}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.9 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: -12, scale: 1 }}
            exit={{ opacity: 0, y: -22, scale: 0.95 }}
            transition={{ duration: 0.9, ease: [0.22, 0.8, 0.36, 1] }}
            className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-amber-400 text-amber-950 text-xs font-extrabold px-2 py-0.5 shadow"
            aria-hidden
          >
            +{burst} 🪙
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * المحفظة الموحدة والاستهلاك — من /api/chat/usage (server-authoritative):
 * رصيد Credits الحقيقي (دفتر ai_credit_ledger) + عدّادات الشات:
 * النافذة المنزلقة (100/5 ساعات) واستهلاك اليوم — نفس مصدر واجهة الشات.
 * ينعّظ عند focus/visibility وعند حدث ai-credits-changed بعد كل استهلاك.
 */
export function AiUsageCard() {
  const [data, setData] = useState<ChatUsageStatus | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/chat/usage", { cache: "no-store" });
        if (alive) setData(r.ok ? ((await r.json()) as ChatUsageStatus) : null);
      } catch {
        if (alive) setData(null);
      }
      if (alive) setLoading(false);
    };
    void load();
    const refresh = () => { if (document.visibilityState !== "hidden") void load(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener(CREDITS_CHANGED_EVENT, refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener(CREDITS_CHANGED_EVENT, refresh);
    };
  }, []);

  const balance = typeof data?.creditsBalance === "number" ? data.creditsBalance : null;
  const rolling = data?.rolling ?? null;
  const daily = data?.daily ?? null;
  const pct = rolling
    ? Math.min(100, Math.round((rolling.used / Math.max(1, rolling.limit)) * 100))
    : 0;
  const nextRolling = formatClock(rolling?.resetAt);
  const nextDaily = formatClock(daily?.resetAt);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border backdrop-blur-xl p-4"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)", boxShadow: "0 8px 24px var(--shade)" }}
    >
      <div className="flex items-center gap-3 mb-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--interactive)]/15 text-[var(--interactive)] text-lg">💎</div>
        <div className="flex-1 min-w-0">
          <p className="text-xs font-semibold text-[var(--text-muted)]">Magic Credits — المحفظة الموحدة</p>
          {loading ? (
            <div className="mt-1 h-5 w-20 animate-pulse rounded bg-[var(--rule)]" aria-hidden />
          ) : (
            <p className="text-lg font-extrabold text-[var(--text)] leading-none mt-0.5">
              {balance ?? "—"}
              <span className="text-xs font-normal text-[var(--text-muted)]"> كريدت</span>
            </p>
          )}
        </div>
        <Link href="/shop#credits" className="text-xs font-semibold text-[var(--accent)] hover:opacity-80 transition shrink-0">
          اشحن ←
        </Link>
      </div>

      {!loading && rolling && (
        <>
          {/* النافذة المنزلقة — 100 رسالة / 5 ساعات، عدّاد مشترك من السيرفر */}
          <div className="flex items-center justify-between gap-2 text-[11px] mb-1.5">
            <span className="text-[var(--text-muted)]">
              رسائل الشات (آخر {rolling.windowHours} ساعات): {rolling.used} / {rolling.limit}
            </span>
            <span className="font-semibold text-[var(--text)]">
              {rolling.remaining > 0
                ? `متبقي ${rolling.remaining}`
                : nextRolling
                  ? `متاح تاني ${nextRolling}`
                  : "وصلت للحد المؤقت"}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--rule)] overflow-hidden" aria-hidden>
            <div
              className="h-full bg-[var(--interactive)] transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>

          {/* استهلاك اليوم — تقارير فقط، مالوش أي تأثير على المحفظة */}
          {daily && (
            <div className="mt-3 pt-3 border-t border-[var(--rule)] flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-muted)]">
                النهارده: {daily.messages} رسالة · {daily.creditsConsumed} كريدت
              </span>
              <span className="text-[var(--text-muted)]">
                {nextDaily ? `يتجدد ${nextDaily}` : null}
              </span>
            </div>
          )}
        </>
      )}

      {loading && <p className="text-[11px] text-[var(--text-muted)] mt-2">جاري الحساب من المحفظة الموحدة…</p>}
      {!loading && !rolling && (
        <p className="text-[11px] text-[var(--text-muted)]">غير متاح حالياً — سجّل الدخول أو جرّب تحديث الصفحة.</p>
      )}
    </div>
  );
}

export function EconomyStrip() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <CoinsBalanceCard />
      <AiUsageCard />
    </div>
  );
}

/* ==========================================================================
   EconomyMiniStrip — شريط رفيع سطر واحد بدل القسم الكبير «الخط والرصيد».

   بيوري: رصيد العملات 🪙 + رصيد الكريدت 💎 بس، والتفاصيل كاملة
   (الباقة، الاستهلاك، الشحن) في صفحة /dashboard/balance.
   ========================================================================== */
export function EconomyMiniStrip() {
  const [coins, setCoins] = useState<number | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const supabase = createClient();
        const [bal, usage] = await Promise.allSettled([
          fetchBalance(supabase),
          fetch("/api/chat/usage", { cache: "no-store" }),
        ]);
        if (!alive) return;
        if (bal.status === "fulfilled" && bal.value.data !== null) {
          setCoins(bal.value.data);
        }
        if (usage.status === "fulfilled" && usage.value.ok) {
          const j = (await usage.value.json()) as ChatUsageStatus;
          if (typeof j.creditsBalance === "number") setCredits(j.creditsBalance);
        }
      } catch {}
      if (alive) setLoading(false);
    };
    void load();

    const refresh = () => {
      if (document.visibilityState !== "hidden") void load();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener(CREDITS_CHANGED_EVENT, refresh);
    const onCoins = () => void load();
    window.addEventListener("foundation:coins", onCoins as EventListener);
    window.addEventListener("shop:balance", onCoins as EventListener);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      window.removeEventListener(CREDITS_CHANGED_EVENT, refresh);
      window.removeEventListener("foundation:coins", onCoins as EventListener);
      window.removeEventListener("shop:balance", onCoins as EventListener);
    };
  }, []);

  return (
    <Link
      href="/dashboard/balance"
      className="flex items-center gap-3 rounded-xl border px-4 py-2.5 transition hover:opacity-90"
      style={{ backgroundColor: "var(--card-primary)", borderColor: "var(--rule)" }}
      aria-label="الرصيد والكريديت — فتح صفحة التفاصيل"
    >
      <span className="text-base shrink-0" aria-hidden>🪙</span>
      <span className="text-sm font-bold text-[var(--text)] tabular-nums" dir="ltr">
        {loading && coins === null ? "—" : (coins?.toLocaleString("ar-EG") ?? "—")}
      </span>
      <span className="text-[var(--rule)]" aria-hidden>·</span>
      <span className="text-base shrink-0" aria-hidden>💎</span>
      <span className="text-sm font-bold text-[var(--text)] tabular-nums" dir="ltr">
        {loading && credits === null ? "—" : (credits?.toLocaleString("ar-EG") ?? "—")}
      </span>
      <span className="mr-auto text-xs font-semibold text-[var(--accent)] shrink-0">
        الرصيد والكريديت ←
      </span>
    </Link>
  );
}
