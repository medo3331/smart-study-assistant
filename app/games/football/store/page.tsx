"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import { RARITY_META, type Rarity } from "@/lib/games/football";
import {
  FOOTBALL_STORE_ITEMS,
  LEGEND_PACK_PRICE,
  STORE_KINDS,
  STORE_KIND_META,
  type FootballStoreListRow,
  type FootballStoreKind,
} from "@/lib/games/football-store";

/**
 * 🏪 Football Store (Phase 6 — هوية النادي + Legends).
 *
 * الكتالوج بيتحصل من السيرفر عبر football_store_list (db/143)، والشرا/التلبس
 * عبر RPCs بس — السعر مصدره السيرفر جوه football_store_items وده اللي بيتخصم
 * في coin_ledger (source: football_store) — نفس عقد الاقتصاد الموحد.
 * الأسعار المعروضة من FOOTBALL_STORE_ITEMS للعرض فقط.
 *
 * الهوية: رفوف متجر ليلي داكنة — كل عنصر كارت بلون ندرته، وحزمة الأسطورة
 * صندوق أسطوري بيتنفس (توهج fb-pulse وحد mythic وردي).
 */

export default function StorePage() {
  const { supabase, session } = useAuthUser();
  const [items, setItems] = useState<FootballStoreListRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [hasClub, setHasClub] = useState(true);
  const [filter, setFilter] = useState<FootballStoreKind | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, list, bal] = await Promise.all([
      supabase.from("football_clubs").select("id").maybeSingle(),
      supabase.rpc("football_store_list"),
      supabase.rpc("coin_balance"),
    ]);
    if (c.error || !c.data) { setHasClub(false); setReady(true); return; }
    if (!list.error && Array.isArray(list.data)) setItems(list.data as FootballStoreListRow[]);
    if (!bal.error) setBalance((bal.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with buy refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const buy = async (itemId: string) => {
    if (!supabase) return;
    setBusyId(itemId); setNote("");
    const { error, data } = await supabase.rpc("football_store_buy", { p_item_id: itemId });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote("الشرا تم ✅ — العنصر بقى ملك النادي، تلبسه من كارتة");
    await load();
    void data;
  };

  const equip = async (itemId: string) => {
    if (!supabase) return;
    setBusyId(itemId); setNote("");
    const { error } = await supabase.rpc("football_store_equip", { p_item_id: itemId });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote("اتلبس ✅ — العنصر القديم من نفس النوع اتشال");
    await load();
  };

  const buyLegend = async () => {
    if (!supabase) return;
    setBusyId("__legend"); setNote("");
    const { data, error } = await supabase.rpc("football_legend_pack");
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as
      { player: string; position: string; rarity: string; overall: number };
    setNoteKind("ok");
    setNote(`🎉 أسطورة انضمت للفريق: ${r.player} (${r.position}) — ${RARITY_META[r.rarity as keyof typeof RARITY_META]?.label ?? r.rarity} — Overall ${r.overall}`);
    await load();
  };

  const shown = useMemo(
    () => (filter === "all" ? items : items.filter((i) => i.kind === filter)),
    [items, filter],
  );

  // للعرض الفوري قبل رجوع الـ RPC — الأسماء والأسعار من الثوابت
  const catalog = useMemo(() => {
    const byId = new Map(items.map((i) => [i.id, i]));
    return FOOTBALL_STORE_ITEMS.map((s) => ({
      ...s,
      purchased: byId.get(s.id)?.purchased ?? false,
      equipped: byId.get(s.id)?.equipped ?? false,
    }));
  }, [items]);

  if (!ready) {
    return <FootballShell eyebrow="Magic Football" title="🏪 متجر النادي"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  }
  if (!hasClub) {
    return (
      <FootballShell eyebrow="Magic Football" title="🏪 متجر النادي" lede="محتاج نادي الأول — المتجر بيبيع لهوية ناديك.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  return (
    <FootballShell
      eyebrow="Magic Football — Club Management"
      title="🏪 متجر النادي"
      lede="هوية ناديك بتتلمّع من هنا: أطقم وشعارات واحتفالات وكرات ورايات وشكل الملعب — وكل عنصر خيالي من عالم ماجِك."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* شريط الرصيد — كوينز النادي */}
      <section className="fb-card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex items-baseline gap-3">
          <span className="fb-score fb-gold text-3xl sm:text-4xl">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
          <span className="fb-muted text-xs">رصيدك — الشرا بيتخصم من السيرفر مباشرة</span>
        </div>
        <span className="fb-chip">🛒 {shown.length} عنصر في الرف</span>
      </section>

      {/* حزمة الأسطورة — الصندوق الأسطوري */}
      <section
        className="fb-card fb-card-hover fb-pulse relative overflow-hidden p-5"
        style={{
          borderColor: "rgba(236, 72, 153, 0.55)",
          background:
            "linear-gradient(150deg, rgba(131, 24, 67, 0.45), rgba(43, 7, 22, 0.55) 65%), var(--fb-card)",
        }}
      >
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-5xl drop-shadow-[0_0_14px_rgba(236,72,153,0.65)]">🎴</span>
          <div className="flex-1 min-w-[200px]">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-black">حزمة الأسطورة</h3>
              <span
                className="fb-pill"
                style={{ background: "rgba(236,72,153,0.2)", color: "#ec4899" }}
              >
                MYTHIC
              </span>
            </div>
            <p className="fb-muted text-xs mt-1">
              لاعب أسطوري ينضم لفريقك فورًا — مع احتمال ١٠٪ يطلع من فئة أسطورة ماجِك!
            </p>
          </div>
          <button
            onClick={buyLegend}
            disabled={busyId !== null}
            className="fb-btn fb-btn-gold text-sm disabled:opacity-40"
          >
            {busyId === "__legend" ? "…" : `افتحها — 🪙 ${LEGEND_PACK_PRICE.toLocaleString("en")}`}
          </button>
        </div>
      </section>

      {/* فلترة حسب النوع */}
      <section className="flex flex-wrap gap-2">
        <button onClick={() => setFilter("all")} className="fb-chip" data-active={filter === "all"}>
          الكل
        </button>
        {STORE_KINDS.map((k) => (
          <button key={k} onClick={() => setFilter(k)} className="fb-chip" data-active={filter === k}>
            {STORE_KIND_META[k].emoji} {STORE_KIND_META[k].label}
          </button>
        ))}
      </section>

      {/* رفوف المتجر — كارت بلون ندرته */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {catalog
          .filter((s) => shown.some((r) => r.id === s.id))
          .map((s) => {
            const rarity = RARITY_META[s.rarity as Rarity] ?? RARITY_META.common;
            return (
              <div
                key={s.id}
                className="fb-card fb-card-hover relative flex h-full flex-col gap-2.5 p-4"
                style={{ borderColor: s.equipped ? "var(--fb-gold)" : `${rarity.color}59` }}
              >
                {/* شريط لون الندرة فوق الكارت */}
                <span
                  className="absolute inset-x-0 top-0 h-[3px] rounded-t-[18px]"
                  style={{ background: `linear-gradient(90deg, ${rarity.color}, transparent)` }}
                />

                <div className="flex items-start gap-2.5 pt-1">
                  <span
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-2xl"
                    style={{ background: `${rarity.color}1f`, border: `1px solid ${rarity.color}40` }}
                  >
                    {s.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-black">{s.label}</h3>
                    <p className="fb-muted text-[11px] mt-0.5">
                      {STORE_KIND_META[s.kind].emoji} {STORE_KIND_META[s.kind].label}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="fb-pill" style={{ background: `${rarity.color}2e`, color: rarity.color }}>
                    {rarity.label}
                  </span>
                  {s.purchased && (
                    <span className="fb-muted text-[10px] font-bold">في خزانة النادي ✅</span>
                  )}
                </div>

                <div className="mt-auto pt-1">
                  {s.equipped ? (
                    <div className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--fb-gold)]/60 bg-[rgba(245,197,24,0.14)] py-2 text-xs font-black text-[var(--fb-gold)]">
                      <span className="text-sm">🏅</span> متلبس
                    </div>
                  ) : s.purchased ? (
                    <button
                      onClick={() => equip(s.id)}
                      disabled={busyId !== null}
                      className="fb-btn fb-btn-ghost w-full text-sm disabled:opacity-40"
                    >
                      {busyId === s.id ? "…" : "تلبس"}
                    </button>
                  ) : (
                    <button
                      onClick={() => buy(s.id)}
                      disabled={busyId !== null}
                      className="fb-btn fb-btn-gold w-full text-sm disabled:opacity-40"
                    >
                      {busyId === s.id ? "…" : `اشتري — 🪙 ${s.price.toLocaleString("en")}`}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
      </section>
    </FootballShell>
  );
}
