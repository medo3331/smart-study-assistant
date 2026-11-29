"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  ATTR_META, RARITY_META, rarityColor,
  type FootballPlayerRow,
} from "@/lib/games/football";

/**
 * 📈 Training Center + أكاديمية الناشئين (Phase 3 — Club Management).
 *
 * التدريب: تختار سمّة — السيرفر بيخصم التكلفة (١٠٠ + ٥×(Overall-٥٠)) وبيزود
 * السمّة ١–٣ والـ Overall ١ لحد الـ Potential (db/139).
 * الأكاديمية: ١٥٠ كوين لموهبة شباب جديدة — الندرة العالية احتمالها قليل.
 */

const TRAIN_STATS = ["spd", "sho", "dri", "pas", "def", "phy", "gk"] as const;

export default function TrainingPage() {
  const { supabase, session } = useAuthUser();
  const [players, setPlayers] = useState<FootballPlayerRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [academy, setAcademy] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [p, b] = await Promise.all([
      supabase.from("football_players").select("*").order("overall", { ascending: false }),
      supabase.rpc("coin_balance"),
    ]);
    if (!p.error) setPlayers((p.data as FootballPlayerRow[]) ?? []);
    if (!b.error) setBalance((b.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(); }, [load]);

  const train = async (player: FootballPlayerRow, stat: string) => {
    if (!supabase) return;
    setBusyId(player.id); setNote("");
    const { data, error } = await supabase.rpc("football_train", { p_player_id: player.id, p_stat: stat });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as { gain: number; stat: string; cost: number; overall: number };
    setNoteKind("ok");
    setNote(`${ATTR_META[stat].label} +${r.gain} لـ ${player.name} — Overall بقى ${r.overall} (🪙 -${r.cost})`);
    await load();
  };

  const scout = async () => {
    if (!supabase) return;
    setBusyId("scout"); setNote("");
    const { data, error } = await supabase.rpc("football_scout_youth");
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as { name: string; rarity: string; cost: number };
    setNoteKind("ok");
    setNote(`موهبة جديدة: ${r.name} (${RARITY_META[r.rarity as keyof typeof RARITY_META]?.label ?? r.rarity}) — 🪙 -${r.cost}`);
    setAcademy((a) => [r.name, ...a].slice(0, 6));
    await load();
  };

  if (!ready) return <PageShell eyebrow="Magic Football" title="📈 التدريب"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  if (!players.length && balance === null) {
    return (
      <PageShell eyebrow="Magic Football" title="📈 التدريب" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow="Magic Football — Club Management"
      title="📈 التدريب والأكاديمية"
      lede="طوّر لاعبيك لحد الـ Potential — أو اكتشف موهبة شباب تبني بيها إرث ناديك."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="text-lg font-extrabold text-ink">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs text-ink-soft">رصيدك</span>
        <button onClick={scout} disabled={busyId !== null} className="btn btn-marker ms-auto text-sm">
          {busyId === "scout" ? "…" : "🔍 اكتشف موهبة — 🪙 150"}
        </button>
      </section>

      {academy.length > 0 && (
        <section className="sheet-card space-y-2 p-4">
          <h3 className="h4">🎓 آخر مواهب الأكاديمية</h3>
          <div className="flex flex-wrap gap-2">
            {academy.map((n, i) => <span key={i} className="tag text-sm">⭐ {n}</span>)}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-sm font-bold text-ink-soft">🏋️ الفريق ({players.length})</h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {players.map((p) => {
            const maxed = p.overall >= p.potential;
            const cost = 100 + Math.max(0, p.overall - 50) * 5;
            const meta = RARITY_META[p.rarity];
            return (
              <div key={p.id} className="sheet-card space-y-2 p-4" style={{ borderInlineStart: `4px solid ${rarityColor(p.rarity)}` }}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md px-2 py-0.5 text-xs font-extrabold text-paper" style={{ background: rarityColor(p.rarity) }}>{p.overall}</span>
                  <span className="font-extrabold text-ink">{p.name}</span>
                  <span className="text-xs text-ink-soft">{p.position} · {p.age} سنة · Pot. {p.potential}</span>
                  {p.squad_slot && <span className="tag text-[10px]">أساسي</span>}
                  <span className="ms-auto text-[11px] font-bold" style={{ color: meta.color }}>{meta.label}</span>
                </div>
                {/* شريط التقدم نحو الـ Potential */}
                <div className="h-2 w-full overflow-hidden rounded-full bg-paper-3">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, (p.overall / Math.max(1, p.potential)) * 100)}%`, background: rarityColor(p.rarity) }} />
                </div>
                {maxed ? (
                  <p className="text-xs text-ink-soft">وصل إمكانياته القصوى 💫</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {TRAIN_STATS.filter((s) => s === "gk" ? p.position === "GK" : p.position !== "GK").map((s) => (
                      <button key={s} onClick={() => train(p, s)} disabled={busyId !== null}
                        className="tag cursor-pointer text-xs hover:border-marker disabled:opacity-40"
                        title={`تدريب ${ATTR_META[s].label} — 🪙 ${cost}`}>
                        {ATTR_META[s].short} {p.attrs[s] ?? "—"} · 🪙{cost}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-xs text-ink-soft">
          التدريب بيزود السمّة المختارة ١–٣ والـ Overall ١ لكل جلسة — التكلفة بتزيد مع مستوى اللاعب، والتطوير بيقف عند الـ Potential.
        </p>
      </section>
    </PageShell>
  );
}
