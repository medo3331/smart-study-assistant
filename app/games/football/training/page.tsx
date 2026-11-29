"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  ATTR_META, RARITY_META, rarityColor,
  type FootballPlayerRow,
} from "@/lib/games/football";

/**
 * 📈 Training Center + أكاديمية الناشئين (Phase 3 — Club Management)
 * — هوية Magic Football Night.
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

  if (!ready) return <FootballShell eyebrow="Magic Football" title="📈 التدريب"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (!players.length && balance === null) {
    return (
      <FootballShell eyebrow="Magic Football" title="📈 التدريب" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  return (
    <FootballShell
      eyebrow="Magic Football — Club Management"
      title="📈 التدريب والأكاديمية"
      lede="طوّر لاعبيك لحد الـ Potential — أو اكتشف موهبة شباب تبني بيها إرث ناديك."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* شريط الرصيد + كشاف الأكاديمية */}
      <section className="fb-card flex flex-wrap items-center gap-4 p-4">
        <span className="fb-score fb-gold text-2xl">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="text-xs font-bold fb-muted">رصيدك</span>
        <button onClick={scout} disabled={busyId !== null} className="fb-btn fb-btn-gold text-sm ms-auto">
          {busyId === "scout" ? "…" : "🔍 اكتشف موهبة — 🪙 150"}
        </button>
      </section>

      {academy.length > 0 && (
        <section className="fb-card space-y-3 p-4">
          <h3 className="text-base font-black">🎓 آخر مواهب الأكاديمية</h3>
          <div className="flex flex-wrap gap-2">
            {academy.map((n, i) => (
              <span
                key={i}
                className="fb-pill"
                style={{
                  background: "rgba(245,197,24,0.14)",
                  color: "var(--fb-gold)",
                  boxShadow: "0 0 16px rgba(245,197,24,0.3)",
                }}
              >
                ⭐ {n}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* كروت التدريب */}
      <section className="space-y-3">
        <h2 className="text-sm font-extrabold fb-muted">🏋️ الفريق ({players.length})</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {players.map((p) => {
            const maxed = p.overall >= p.potential;
            const cost = 100 + Math.max(0, p.overall - 50) * 5;
            const meta = RARITY_META[p.rarity];
            return (
              <div
                key={p.id}
                className="fb-card fb-card-hover space-y-2.5 p-4"
                style={{ borderInlineStart: `3px solid ${rarityColor(p.rarity)}` }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="fb-score rounded-lg px-2 py-0.5 text-sm text-white"
                    style={{ background: rarityColor(p.rarity), boxShadow: "0 3px 10px rgba(0,0,0,0.4)" }}
                  >
                    {p.overall}
                  </span>
                  <span className="font-black">{p.name}</span>
                  <span className="text-xs fb-muted">{p.position} · {p.age} سنة · Pot. {p.potential}</span>
                  {p.squad_slot && (
                    <span className="fb-pill" style={{ background: "rgba(245,197,24,0.15)", color: "var(--fb-gold)" }}>
                      أساسي
                    </span>
                  )}
                  <span className="fb-pill ms-auto" style={{ background: `${meta.color}2e`, color: meta.color }}>
                    {meta.label}
                  </span>
                </div>

                {/* شريط التقدم نحو الـ Potential */}
                <div className="fb-meter">
                  <div
                    style={{
                      width: `${Math.min(100, (p.overall / Math.max(1, p.potential)) * 100)}%`,
                      background: rarityColor(p.rarity),
                    }}
                  />
                </div>

                {maxed ? (
                  <p className="text-xs fb-muted">وصل إمكانياته القصوى 💫</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {TRAIN_STATS.filter((s) => s === "gk" ? p.position === "GK" : p.position !== "GK").map((s) => (
                      <button
                        key={s}
                        onClick={() => train(p, s)}
                        disabled={busyId !== null}
                        className="fb-chip text-xs disabled:opacity-40"
                        title={`تدريب ${ATTR_META[s].label} — 🪙 ${cost}`}
                      >
                        {ATTR_META[s].short} {p.attrs[s] ?? "—"} · 🪙{cost}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-xs fb-muted">
          التدريب بيزود السمّة المختارة ١–٣ والـ Overall ١ لكل جلسة — التكلفة بتزيد مع مستوى اللاعب، والتطوير بيقف عند الـ Potential.
        </p>
      </section>
    </FootballShell>
  );
}
