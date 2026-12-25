"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PlayerAvatar from "@/app/games/football/components/PlayerAvatar";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  ATTR_META, RARITY_META, rarityColor,
  type FootballPlayerRow,
} from "@/lib/games/football";
import { formatEgp, playerEgpValue } from "@/lib/games/football-cash";
import {
  PROGRAMS, FOOTBALL_PROGRAM_IDS, FOOTBALL_PROGRAM_WEEKLY_CAP,
  programCost, programStatBonus,
  type FootballProgram, type FootballProgramState,
} from "@/lib/games/football-programs";

/**
 * 📈 Training Center + أكاديمية الناشئين + برنامج الأسبوع (OSM-style)
 * — هوية Magic Football Night.
 *
 * التدريب: تختار سمّة — السيرفر بيخصم التكلفة (١٠٠ + ٥×(Overall-٥٠)) وبيزود
 * السمّة ١–٣ والـ Overall ١ لحد الـ Potential (db/139 + OSM-core db/146).
 * برنامج الأسبوع (db/150): ٤ برامج — التبديل عبر football_program_set،
 * وجلسات التدريب بالبرنامج عبر football_train_program (سقف ٣٠/أسبوع).
 * الأكاديمية: ١٥٠ كوين لموهبة شباب جديدة — الندرة العالية احتمالها قليل.
 */

const TRAIN_STATS = ["spd", "sho", "dri", "pas", "def", "phy", "gk"] as const;

/** حالة اللاعب من db/146 — أعمدة fatigue/morale/form على football_players */
type FootballPlayerStateRow = FootballPlayerRow & {
  fatigue?: number | null;
  morale?: number | null;
  form?: number | null;
};

/** لون مؤشر الحالة: أخضر عالي / ذهبي متوسط / أحمر خالي */
function stateColor(v: number | null | undefined): string {
  if (v == null) return "var(--fb-gold)";
  if (v >= 70) return "#22c55e";
  if (v >= 40) return "var(--fb-gold)";
  return "#ef4444";
}

export default function TrainingPage() {
  const { supabase, session } = useAuthUser();
  const [players, setPlayers] = useState<FootballPlayerStateRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [program, setProgram] = useState<FootballProgramState | null>(null);
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [academy, setAcademy] = useState<string[]>([]);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [p, b, g] = await Promise.all([
      supabase.from("football_players").select("*").order("overall", { ascending: false }),
      supabase.rpc("coin_balance"),
      supabase.rpc("football_program_get"),
    ]);
    if (!p.error) setPlayers((p.data as FootballPlayerStateRow[]) ?? []);
    if (!b.error) setBalance((b.data as number) ?? 0);
    if (!g.error && g.data) setProgram(g.data as FootballProgramState);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with program-start refresh; setState is part of the async fetch lifecycle, not render sync
  useEffect(() => { void load(); }, [load]);

  const activeProgram: FootballProgram = program?.program ?? "balanced";
  /** في balanced (أو قبل أول تحديد) الزرّين متطابقين — زر واحد بس */
  const programActive = activeProgram !== "balanced";
  const sessionsLeft = program?.sessions_left ?? FOOTBALL_PROGRAM_WEEKLY_CAP;

  const setProgramRpc = async (p: FootballProgram) => {
    if (!supabase) return;
    setBusyId("program"); setNote("");
    const { error } = await supabase.rpc("football_program_set", { p_program: p });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`برنامج الأسبوع: ${PROGRAMS[p].icon} ${PROGRAMS[p].label}`);
    await load();
  };

  const train = async (player: FootballPlayerStateRow, stat: string, withProgram: boolean) => {
    if (!supabase) return;
    setBusyId(player.id); setNote("");
    const { data, error } = withProgram
      ? await supabase.rpc("football_train_program", { p_player_id: player.id, p_stat: stat })
      : await supabase.rpc("football_train", { p_player_id: player.id, p_stat: stat });
    setBusyId(null);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as {
      gain: number; stat: string; cost: number; overall: number; bonus?: number;
    };
    setNoteKind("ok");
    const bonusTxt = r.bonus ? " (بونص البرنامج +١)" : "";
    setNote(`${ATTR_META[stat].label} +${r.gain} لـ ${player.name}${bonusTxt} — Overall بقى ${r.overall} (🪙 -${r.cost})`);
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

      {/* ═══ بانر برنامج الأسبوع (db/150) ═══ */}
      <section className="fb-card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-base font-black">📋 برنامج الأسبوع</h3>
          {program && (
            <span className="fb-pill" style={{ background: "rgba(245,197,24,0.14)", color: "var(--fb-gold)" }}>
              {PROGRAMS[activeProgram].icon} {PROGRAMS[activeProgram].label}
            </span>
          )}
          <span className="text-xs fb-muted ms-auto">
            جلسات البرنامج المتبقية: <b className="fb-gold">{sessionsLeft}</b> / {FOOTBALL_PROGRAM_WEEKLY_CAP}
          </span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {FOOTBALL_PROGRAM_IDS.map((id) => {
            const meta = PROGRAMS[id];
            const active = activeProgram === id;
            return (
              <button
                key={id}
                data-active={active}
                onClick={() => setProgramRpc(id)}
                disabled={busyId !== null}
                className="fb-chip flex-col items-start gap-1 p-3 text-start disabled:opacity-40"
                style={active ? { borderColor: "var(--fb-gold)", boxShadow: "0 0 18px rgba(245,197,24,0.35)" } : undefined}
                title={meta.desc}
              >
                <span className="text-sm font-black">{meta.icon} {meta.label}{active ? " ✓" : ""}</span>
                <span className="text-[11px] fb-muted">{meta.desc}</span>
                <span className="text-[11px] fb-gold">
                  {meta.stats.length > 0
                    ? `بونص على: ${meta.stats.map((s) => ATTR_META[s].label).join(" / ")}`
                    : meta.costFactor < 1 ? "كلفة -٢٥٪" : "من غير تأثير إضافي"}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-xs fb-muted">التأثير الحالي: {program?.effect ?? PROGRAMS.balanced.desc}</p>
      </section>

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
            const baseCost = 100 + Math.max(0, p.overall - 50) * 5;
            const progCost = programCost(baseCost, activeProgram);
            const meta = RARITY_META[p.rarity];
            return (
              <div
                key={p.id}
                className="fb-card fb-card-hover space-y-2.5 p-4"
                style={{ borderInlineStart: `3px solid ${rarityColor(p.rarity)}` }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <PlayerAvatar seed={p.id} primary={rarityColor(p.rarity)} size={34} position={p.position} />
                  <span
                    className="fb-score rounded-lg px-2 py-0.5 text-sm text-white"
                    style={{ background: rarityColor(p.rarity), boxShadow: "0 3px 10px rgba(0,0,0,0.4)" }}
                  >
                    {p.overall}
                  </span>
                  <span className="font-black">{p.name}</span>
                  <span className="text-xs fb-muted">{p.position} · {p.age} سنة · Pot. {p.potential}</span>
                  {/* 💵 القيمة بالجنيه المصري (db/151) — عملة داخل اللعبة، عرض فقط */}
                  <span className="text-xs font-bold fb-gold">القيمة: {formatEgp(playerEgpValue(p))}</span>
                  {p.squad_slot && (
                    <span className="fb-pill" style={{ background: "rgba(245,197,24,0.15)", color: "var(--fb-gold)" }}>
                      أساسي
                    </span>
                  )}
                  <span className="fb-pill ms-auto" style={{ background: `${meta.color}2e`, color: meta.color }}>
                    {meta.label}
                  </span>
                </div>

                {/* مؤشرات حالة اللاعب (db/146): لياقة / معنويات / فورمة */}
                <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                  <span style={{ color: stateColor(p.fatigue) }}>💪 {p.fatigue ?? "—"}</span>
                  <span style={{ color: stateColor(p.morale) }}>🙂 {p.morale ?? "—"}</span>
                  <span style={{ color: stateColor(p.form) }}>🔥 {p.form ?? "—"}</span>
                  {(p.fatigue ?? 100) < 40 && <span className="text-red-400">مرهق — الكسب محدود</span>}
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
                  <>
                    {/* التدريب العادي — زي ما هو (db/139) */}
                    <div className="flex flex-wrap gap-1.5">
                      {TRAIN_STATS.filter((s) => s === "gk" ? p.position === "GK" : p.position !== "GK").map((s) => (
                        <button
                          key={s}
                          onClick={() => train(p, s, false)}
                          disabled={busyId !== null}
                          className="fb-chip text-xs disabled:opacity-40"
                          title={`تدريب ${ATTR_META[s].label} — 🪙 ${baseCost}`}
                        >
                          {ATTR_META[s].short} {p.attrs[s] ?? "—"} · 🪙{baseCost}
                        </button>
                      ))}
                    </div>
                    {/* زر «تدريب بالبرنامج» بجانبه — بس لما يكون فيه برنامج نشط (فوق balanced الأزرار متطابقة) */}
                    {programActive && (
                      <>
                        <p className="text-[11px] fb-gold">
                          ⚡ تدريب بالبرنامج ({PROGRAMS[activeProgram].icon} {PROGRAMS[activeProgram].label}) — متبقي {sessionsLeft}:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {TRAIN_STATS.filter((s) => s === "gk" ? p.position === "GK" : p.position !== "GK").map((s) => (
                            <button
                              key={s}
                              onClick={() => train(p, s, true)}
                              disabled={busyId !== null || sessionsLeft <= 0}
                              className="fb-chip text-xs disabled:opacity-40"
                              style={programStatBonus(activeProgram, s) ? { borderColor: "var(--fb-gold)", color: "var(--fb-gold)" } : undefined}
                              title={`تدريب بالبرنامج ${ATTR_META[s].label}${programStatBonus(activeProgram, s) ? " — بونص +١" : ""} — 🪙 ${progCost}`}
                            >
                              {ATTR_META[s].short} {p.attrs[s] ?? "—"} · 🪙{progCost}{programStatBonus(activeProgram, s) ? " ⚡" : ""}
                            </button>
                          ))}
                        </div>
                        {sessionsLeft <= 0 && (
                          <p className="text-xs text-red-400">خلصت جلسات البرنامج للأسبوع — التدريب العادي شغال</p>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-xs fb-muted">
          التدريب بيزود السمّة المختارة ١–٣ والـ Overall ١ لكل جلسة — التكلفة بتزيد مع مستوى اللاعب، والتطوير بيقف عند الـ Potential.
          {programActive && " جلسات البرنامج بيها بونص/خصم البرنامج وسقفها ٣٠ جلسة في الأسبوع."}
        </p>
      </section>
    </FootballShell>
  );
}
