"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import PlayerCard from "../components/PlayerCard";
import {
  FOOTBALL_POSITIONS, POSITION_LABELS, type FootballClubRow, type FootballMarketRow,
} from "@/lib/games/football";

/**
 * 🛒 Transfer Market — السوق السريع (Phase 1).
 *
 * القوائم مولّدة سيرفر-سايد (`football_market_refresh` — ١٢ قائمة بندرة
 * موزونة وصلاحية ٣٠ دقيقة)، والشرا عبر `football_market_buy` — الخصم
 * والنقل كله معاملة واحدة على السيرفر (db/137).
 */

export default function MarketPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [listings, setListings] = useState<FootballMarketRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [filter, setFilter] = useState<string>("ALL");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  const load = useCallback(async (refresh: boolean) => {
    if (!supabase || session.status !== "ready") return;
    const c = await supabase.from("football_clubs").select("*").maybeSingle();
    if (!c.error && c.data) setClub(c.data as FootballClubRow);
    else { setReady(true); return; }

    const [m, b] = await Promise.all([
      // refresh دايمًا بينضّف المنتهية ويكمّل الناقص — من غيره القوائم هتفضل فاضية
      supabase.rpc("football_market_refresh"),
      supabase.rpc("coin_balance"),
    ]);
    if (!m.error) setListings((m.data as unknown as FootballMarketRow[]) ?? []);
    if (!b.error) setBalance((b.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(true); }, [load]);

  const buy = async (l: FootballMarketRow) => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_market_buy", { p_market_id: l.id });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تم شرا ${l.name} ✅ — الرصيد المتبقي: 🪙 ${((data as number) ?? balance ?? 0).toLocaleString("en")}`);
    await load(false);
  };

  const shown = filter === "ALL" ? listings : listings.filter((l) => l.position === filter);

  if (!ready) return <PageShell eyebrow="Magic Football" title="🛒 Transfer Market"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  if (!club) {
    return (
      <PageShell eyebrow="Magic Football" title="🛒 Transfer Market" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow={`${club.name} — Transfer Market`}
      title="🛒 سوق الانتقالات"
      lede="قوائم جديدة كل ٣٠ دقيقة — الندرة النادرة أغلى. الشرا من السيرفر مباشرة بالكوينز."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      <section className="sheet-card flex flex-wrap items-center gap-2 p-4">
        <span className="text-lg font-extrabold text-ink">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs text-ink-soft">رصيدك</span>
        <button onClick={() => load(true)} disabled={busy} className="btn btn-quiet ms-auto text-sm">
          🔄 قوائم جديدة
        </button>
      </section>

      {/* فلتر المركز */}
      <section className="flex flex-wrap gap-1.5">
        <button onClick={() => setFilter("ALL")} className={`tag cursor-pointer ${filter === "ALL" ? "border-marker bg-marker/10 font-extrabold" : ""}`}>
          الكل
        </button>
        {FOOTBALL_POSITIONS.map((pos) => (
          <button key={pos} onClick={() => setFilter(pos)} className={`tag cursor-pointer ${filter === pos ? "border-marker bg-marker/10 font-extrabold" : ""}`}>
            {POSITION_LABELS[pos]}
          </button>
        ))}
      </section>

      {shown.length === 0 ? (
        <p className="text-sm text-ink-soft">مفيش قوائم متاحة حاليًا — جرّب «قوائم جديدة».</p>
      ) : (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((l) => (
            <div key={l.id} className="flex flex-col gap-2">
              <PlayerCard player={l} />
              <button onClick={() => buy(l)} disabled={busy || (balance ?? 0) < l.price}
                className="btn btn-marker text-sm disabled:opacity-50">
                اشترِ بـ 🪙 {l.price.toLocaleString("en")}
              </button>
            </div>
          ))}
        </section>
      )}

      <p className="text-xs text-ink-soft">
        البيع مش من هنا — من صفحة التشكيلة (نص القيمة). المزايدات والكشاف والأكاديمية جايين في Phase 3.
      </p>
    </PageShell>
  );
}
