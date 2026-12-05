"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import PlayerCard from "../components/PlayerCard";
import {
  FOOTBALL_POSITIONS, POSITION_LABELS, type FootballClubRow,
} from "@/lib/games/football";
import {
  egpValue, formatEgp,
  type CashBuyResult, type FootballMarketCashRow,
} from "@/lib/games/football-cash";

/**
 * 🛒 Transfer Market — السوق السريع — هوية Magic Football Night.
 *
 * القوائم مولّدة سيرفر-سايد (`football_market_refresh` — ١٢ قائمة بندرة
 * موزونة وصلاحية ٣٠ دقيقة)، والشرا بالجنيه المصري عبر `football_market_buy_cash`
 * — الخصم والنقل كله معاملة واحدة على السيرفر (db/151).
 * ⚠️ الجنيه عملة داخل اللعبة (مش فلوس حقيقية ولا شرا بالفلوس) — الكوينز
 * فضلهم للمتجر التجميلي والأركيد، وشرا كرة القدم بقى بالجنيه.
 * العرض: كروت FUT في grid + فلترة/ترتيب بالكروت + عداد صلاحية القوائم.
 */

type SortKey = "ovr" | "price_asc" | "price_desc";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "ovr", label: "⭐ الأعلى تقييمًا" },
  { key: "price_asc", label: "💵 الأرخص" },
  { key: "price_desc", label: "💰 الأغلى" },
];

export default function MarketPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [listings, setListings] = useState<FootballMarketCashRow[]>([]);
  const [coins, setCoins] = useState<number | null>(null);
  const [cash, setCash] = useState<number | null>(null); // خزينة الجنيه (عملة داخل اللعبة)
  const [filter, setFilter] = useState<string>("ALL");
  const [sort, setSort] = useState<SortKey>("ovr");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (refresh: boolean) => {
    if (!supabase || session.status !== "ready") return;
    const c = await supabase.from("football_clubs").select("*").maybeSingle();
    if (!c.error && c.data) setClub(c.data as FootballClubRow);
    else { setReady(true); return; }

    const [m, b, cb] = await Promise.all([
      // refresh دايمًا بينضّف المنتهية ويكمّل الناقص — من غيره القوائم هتفضل فاضية
      supabase.rpc("football_market_refresh"),
      supabase.rpc("coin_balance"),
      supabase.rpc("football_cash_balance"),
    ]);
    if (!m.error) setListings((m.data as unknown as FootballMarketCashRow[]) ?? []);
    if (!b.error) setCoins((b.data as number) ?? 0);
    if (!cb.error) setCash(Number((cb.data as bigint | number) ?? 0));
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with buy/sell refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(true); }, [load]);

  // عداد صلاحية القوائم (عرض فقط)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const priceOf = (l: FootballMarketCashRow) => l.price_egp ?? egpValue(l.rarity, l.overall);

  const buy = async (l: FootballMarketCashRow) => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_market_buy_cash", { p_market_id: l.id });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تم شرا ${l.name} ✅ — الخزينة المتبقية: ${formatEgp(Number((data as CashBuyResult) ?? cash ?? 0))}`);
    await load(false);
  };

  const soonestExpiry = useMemo(() => {
    let min: number | null = null;
    for (const l of listings) {
      const t = new Date(l.expires_at).getTime();
      if (Number.isFinite(t) && (min === null || t < min)) min = t;
    }
    return min;
  }, [listings]);

  const secsLeft = soonestExpiry == null ? null : Math.max(0, Math.floor((soonestExpiry - now) / 1000));
  const countdown = secsLeft == null
    ? "—:—"
    : `${String(Math.floor(secsLeft / 60)).padStart(2, "0")}:${String(secsLeft % 60).padStart(2, "0")}`;

  const shown = useMemo(() => {
    const base = filter === "ALL" ? listings : listings.filter((l) => l.position === filter);
    const sorted = [...base];
    if (sort === "ovr") sorted.sort((a, b) => b.overall - a.overall);
    if (sort === "price_asc") sorted.sort((a, b) => priceOf(a) - priceOf(b));
    if (sort === "price_desc") sorted.sort((a, b) => priceOf(b) - priceOf(a));
    return sorted;
  }, [listings, filter, sort]);

  if (!ready) return <FootballShell eyebrow="Magic Football" title="🛒 Transfer Market"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football" title="🛒 Transfer Market" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  return (
    <FootballShell
      eyebrow={`${club.name} — Transfer Market`}
      title="🛒 سوق الانتقالات"
      lede="قوائم جديدة كل ٣٠ دقيقة — الندرة النادرة أغلى. الشرا من السيرفر مباشرة بالجنيه المصري."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* شريط الرصيد (الجنيه + الكوينز) + عداد الصلاحية */}
      <section className="fb-card flex flex-wrap items-center gap-4 p-4">
        <span className="fb-score fb-gold text-2xl">{cash != null ? formatEgp(cash) : "—"}</span>
        <span className="text-xs font-bold fb-muted">خزينة النادي (الجنيه)</span>
        <span className="text-sm fb-muted">🪙 {coins?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs font-bold fb-muted">الكوينز (المتجر والأركيد)</span>
        <span className="fb-clock text-xs ms-auto" title="الوقت المتبقي قبل انتهاء أقرب قائمة">
          ⏳ {countdown}
        </span>
        <button onClick={() => load(true)} disabled={busy} className="fb-btn fb-btn-ghost text-sm">
          🔄 قوائم جديدة
        </button>
      </section>

      {/* فلترة المركز + الترتيب */}
      <section className="fb-card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-black fb-muted">المركز:</span>
          <button onClick={() => setFilter("ALL")} className="fb-chip" data-active={filter === "ALL"}>
            الكل
          </button>
          {FOOTBALL_POSITIONS.map((pos) => (
            <button key={pos} onClick={() => setFilter(pos)} className="fb-chip" data-active={filter === pos}>
              {POSITION_LABELS[pos]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3">
          <span className="text-xs font-black fb-muted">الترتيب:</span>
          {SORTS.map((s) => (
            <button key={s.key} onClick={() => setSort(s.key)} className="fb-chip" data-active={sort === s.key}>
              {s.label}
            </button>
          ))}
        </div>
      </section>

      {shown.length === 0 ? (
        <p className="fb-card px-4 py-3 text-sm fb-muted">مفيش قوائم متاحة حاليًا — جرّب «قوائم جديدة».</p>
      ) : (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((l) => (
            <div key={l.id} className="flex flex-col gap-2">
              {/* القيمة بالجنيه تحت على الزر — الكارت من غير سعر كوينز */}
              <PlayerCard player={{ ...l, price: undefined, value: undefined }} />
              <button
                onClick={() => buy(l)}
                disabled={busy || (cash ?? 0) < priceOf(l)}
                className="fb-btn fb-btn-gold text-sm disabled:opacity-50"
                title={(cash ?? 0) < priceOf(l) ? "خزينة النادي مش كفاية" : undefined}
              >
                اشترِ بـ {formatEgp(priceOf(l))}
              </button>
            </div>
          ))}
        </section>
      )}

      <p className="text-xs fb-muted">
        البيع مش من هنا — من صفحة التشكيلة (نص القيمة بالجنيه). الفاوضات من صفحة سوق الانتقالات.
      </p>
    </FootballShell>
  );
}
