"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import { RARITY_META } from "@/lib/games/football";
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
    return <PageShell eyebrow="Magic Football" title="🏪 متجر النادي"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  }
  if (!hasClub) {
    return (
      <PageShell eyebrow="Magic Football" title="🏪 متجر النادي" lede="محتاج نادي الأول — المتجر بيبيع لهوية ناديك.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Magic Football — Club Management"
      title="🏪 متجر النادي"
      lede="هوية ناديك بتتلمّع من هنا: أطقم وشعارات واحتفالات وكرات ورايات وشكل الملعب — وكل عنصر خيالي من عالم ماجِك."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      {/* شريط الرصيد */}
      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="text-lg font-extrabold text-ink">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs text-ink-soft">رصيدك — الشرا بيتخصم من السيرفر مباشرة</span>
      </section>

      {/* حزمة الأسطورة */}
      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="text-2xl">🎴</span>
        <div className="flex-1">
          <h3 className="h4">حزمة الأسطورة</h3>
          <p className="text-xs text-ink-soft">لاعب أسطوري ينضم لفريقك فورًا — مع احتمال ١٠٪ يطلع من فئة أسطورة ماجِك!</p>
        </div>
        <button onClick={buyLegend} disabled={busyId !== null}
          className="btn btn-marker text-sm disabled:opacity-40">
          {busyId === "__legend" ? "…" : `افتحها — 🪙 ${LEGEND_PACK_PRICE.toLocaleString("en")}`}
        </button>
      </section>

      {/* فلترة حسب النوع */}
      <section className="flex flex-wrap gap-2">
        <button onClick={() => setFilter("all")} className={`btn text-sm ${filter === "all" ? "btn-marker" : "btn-quiet"}`}>
          الكل
        </button>
        {STORE_KINDS.map((k) => (
          <button key={k} onClick={() => setFilter(k)} className={`btn text-sm ${filter === k ? "btn-marker" : "btn-quiet"}`}>
            {STORE_KIND_META[k].emoji} {STORE_KIND_META[k].label}
          </button>
        ))}
      </section>

      {/* كروت العناصر */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {catalog
          .filter((s) => shown.some((r) => r.id === s.id))
          .map((s) => {
            const rarity = RARITY_META[s.rarity];
            return (
              <div key={s.id} className="sheet-card flex h-full flex-col gap-2 p-4">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">{s.emoji}</span>
                  <h3 className="h4 flex-1">{s.label}</h3>
                  <span className="tag text-[10px]" style={{ color: rarity.color }}>{rarity.label}</span>
                </div>
                <p className="flex-1 text-xs text-ink-soft">{STORE_KIND_META[s.kind].emoji} {STORE_KIND_META[s.kind].label}</p>
                {s.equipped ? (
                  <button disabled className="btn btn-quiet text-sm opacity-70">✅ متلبس</button>
                ) : s.purchased ? (
                  <button onClick={() => equip(s.id)} disabled={busyId !== null}
                    className="btn btn-quiet text-sm disabled:opacity-40">
                    {busyId === s.id ? "…" : "تلبس"}
                  </button>
                ) : (
                  <button onClick={() => buy(s.id)} disabled={busyId !== null}
                    className="btn btn-marker text-sm disabled:opacity-40">
                    {busyId === s.id ? "…" : `اشتري — 🪙 ${s.price.toLocaleString("en")}`}
                  </button>
                )}
              </div>
            );
          })}
      </section>
    </PageShell>
  );
}
