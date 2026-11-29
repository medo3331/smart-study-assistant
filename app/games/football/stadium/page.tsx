"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  FACILITY_MAX_LEVEL,
  FACILITY_META,
  facilityUpgradeCost,
  type FootballFacility,
} from "@/lib/games/football";

/**
 * 🏟️ Stadium Builder (Phase 3 — Club Management).
 *
 * ٦ منشآت بمستويات ٠–٥ — الترقية عبر football_facility_upgrade (db/140)،
 * والسعر base × (level+1) بيحصله من السيرفر جوه coin_ledger
 * (source: football_facility) — نفس عقد الاقتصاد الموحد.
 */

const FACILITY_IDS = Object.keys(FACILITY_META) as FootballFacility[];

export default function StadiumPage() {
  const { supabase, session } = useAuthUser();
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, b] = await Promise.all([
      supabase.from("football_clubs").select("id").maybeSingle(),
      supabase.rpc("coin_balance"),
    ]);
    if (c.error || !c.data) { setReady(true); return; }
    const clubId = (c.data as { id: string }).id;
    const [f, bal] = await Promise.all([
      supabase.from("football_facilities").select("facility, level").eq("club_id", clubId),
      b,
    ]);
    if (!f.error) setLevels(Object.fromEntries((f.data as { facility: string; level: number }[]).map((r) => [r.facility, r.level])));
    if (!bal.error) setBalance((bal.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(); }, [load]);

  const upgrade = async (f: FootballFacility) => {
    if (!supabase) return;
    setBusyId(f); setNote("");
    const { data, error } = await supabase.rpc("football_facility_upgrade", { p_facility: f });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as { facility: string; level: number; cost: number };
    setNoteKind("ok");
    setNote(`${FACILITY_META[f].label} وصل للمستوى ${r.level} — 🪙 -${r.cost}`);
    await load();
  };

  if (!ready) return <PageShell eyebrow="Magic Football" title="🏟️ الملعب"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  if (balance === null && Object.keys(levels).length === 0) {
    return (
      <PageShell eyebrow="Magic Football" title="🏟️ الملعب" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Magic Football — Club Management"
      title="🏟️ الملعب والمنشآت"
      lede="طوّر ناديك حاجة حاجة — كل منشأة ليها دور حقيقي في أداء الفريق واقتصاده."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="text-lg font-extrabold text-ink">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs text-ink-soft">رصيدك — سعر الترقية بيتضاعف مع كل مستوى</span>
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {FACILITY_IDS.map((f) => {
          const level = levels[f] ?? 0;
          const maxed = level >= FACILITY_MAX_LEVEL;
          const cost = facilityUpgradeCost(f, level);
          const meta = FACILITY_META[f];
          return (
            <div key={f} className="sheet-card flex h-full flex-col gap-2 p-4">
              <div className="flex items-center gap-2">
                <span className="text-2xl">{meta.emoji}</span>
                <h3 className="h4 flex-1">{meta.label}</h3>
                <span className="tag text-[10px]">مستوى {level}/{FACILITY_MAX_LEVEL}</span>
              </div>
              <p className="flex-1 text-xs text-ink-soft">{meta.desc}</p>
              {/* نقاط المستوى */}
              <div className="flex gap-1">
                {Array.from({ length: FACILITY_MAX_LEVEL }, (_, i) => (
                  <span key={i} className={`h-2 flex-1 rounded-full ${i < level ? "bg-marker" : "bg-paper-3"}`} />
                ))}
              </div>
              {maxed ? (
                <p className="text-center text-xs font-bold text-ink-soft">أقصى مستوى 💫</p>
              ) : (
                <button onClick={() => upgrade(f)} disabled={busyId !== null}
                  className="btn btn-marker text-sm disabled:opacity-40">
                  {busyId === f ? "…" : `طوّر — 🪙 ${cost.toLocaleString("en")}`}
                </button>
              )}
            </div>
          );
        })}
      </section>
    </PageShell>
  );
}
