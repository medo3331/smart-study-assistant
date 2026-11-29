"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  FORMATIONS, FORMATION_IDS, POSITION_LABELS, positionGroup,
  rarityColor, type FootballClubRow, type FootballPlayerRow,
} from "@/lib/games/football";

/**
 * 👥 Squad & Tactics — الملعب البصري (Phase 1).
 *
 * اختيار التشكيل + توزيع اللاعبين على الـ slots (كل slot بيقبل لاعبين من
 * نفس المجموعة: GK/DEF/MID/ATT — نفس تحقق السيرفر في db/137)، والاحتياطي
 * تحت الملعب مع زر بيع (نص القيمة — السيرفر هو اللي بيحسب ويكتب السجل).
 */

export default function SquadPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [players, setPlayers] = useState<FootballPlayerRow[]>([]);
  const [formation, setFormation] = useState("4-3-3");
  const [assign, setAssign] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, p] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_players").select("*").order("overall", { ascending: false }),
    ]);
    if (!c.error && c.data) {
      const cl = c.data as FootballClubRow;
      setClub(cl);
      setFormation(FORMATIONS[cl.formation] ? cl.formation : "4-3-3");
    }
    if (!p.error) setPlayers((p.data as FootballPlayerRow[]) ?? []);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(); }, [load]);

  // عند تغيير التشكيل: حافظ على اللاعبين اللي مراكزهم متوافقة مع الـ slots الجديدة
  const changeFormation = (next: string) => {
    setFormation(next);
    setAssign((prev) => {
      const used = new Set<string>();
      const out: Record<string, string> = {};
      for (const s of FORMATIONS[next]) {
        const pid = prev[s.slot];
        if (pid && !used.has(pid) && players.some((p) => p.id === pid && positionGroup(p.position) === positionGroup(s.position))) {
          out[s.slot] = pid; used.add(pid);
        }
      }
      return out;
    });
  };

  const slots = FORMATIONS[formation] ?? FORMATIONS["4-3-3"];
  const assignedIds = new Set(Object.values(assign));

  const bench = useMemo(
    () => players.filter((p) => !assignedIds.has(p.id)),
    [players, assignedIds],
  );

  const bySlot = useMemo(() => {
    const map: Record<string, FootballPlayerRow | undefined> = {};
    for (const s of slots) {
      const pid = assign[s.slot];
      map[s.slot] = pid ? players.find((p) => p.id === pid) : undefined;
    }
    return map;
  }, [slots, assign, players]);

  const compatible = (slotPos: string) =>
    players.filter((p) => positionGroup(p.position) === positionGroup(slotPos));

  const save = async () => {
    if (!supabase || !club) return;
    const filled = slots.filter((s) => assign[s.slot]).length;
    if (filled < 11) { setNoteKind("err"); setNote(`التشكيلة ناقصة — فعّل الـ ١١ (${filled}/11)`); return; }
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_squad_save", {
      p_formation: formation, p_assignments: assign,
    });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تم حفظ التشكيلة ✅ (${formation})`);
    await load();
  };

  const sell = async (p: FootballPlayerRow) => {
    if (!supabase || !club) return;
    if (!window.confirm(`بيع ${p.name}؟ هترجع بنص قيمته (🪙 ${Math.max(10, Math.round(p.value / 2))})`)) return;
    setBusy(true); setNote("");
    const { error } = await supabase.rpc("football_market_sell", { p_player_id: p.id });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تم بيع ${p.name} 🪙`);
    await load();
  };

  if (!ready) return <PageShell eyebrow="Magic Football" title="👥 التشكيلة"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  if (!club) {
    return (
      <PageShell eyebrow="Magic Football" title="👥 التشكيلة" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  return (
    <PageShell
      eyebrow={`${club.name} — Squad & Tactics`}
      title="👥 التشكيلة والتكتيك"
      lede="اختار التشكيل، وزّع اللاعبين على المراكز، واحفظ. المراكز المرنة جوه نفس الخط مقبولة."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      {/* اختيار التشكيل + حفظ */}
      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <span className="text-sm font-bold text-ink">التشكيل:</span>
        {FORMATION_IDS.map((f) => (
          <button key={f} onClick={() => changeFormation(f)}
            className={`tag cursor-pointer ${f === formation ? "border-marker bg-marker/10 font-extrabold" : ""}`}>
            {f}
          </button>
        ))}
        <button onClick={save} disabled={busy} className="btn btn-marker ms-auto text-sm">
          {busy ? "…" : "💾 احفظ التشكيلة"}
        </button>
      </section>

      {/* الملعب */}
      <section className="sheet-card relative overflow-hidden p-0" style={{ background: "linear-gradient(180deg, #166534, #15803d)" }}>
        <div className="relative mx-auto aspect-[3/4] w-full max-w-2xl">
          {/* خطوط الملعب */}
          <div className="absolute inset-3 rounded-lg border-2 border-paper/30" />
          <div className="absolute inset-x-3 top-1/2 h-0 border-t-2 border-paper/30" />
          <div className="absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper/30" />
          {/* اللاعبون */}
          {slots.map((s) => {
            const p = bySlot[s.slot];
            return (
              <div key={s.slot} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${s.x}%`, top: `${s.y}%` }}>
                <select
                  value={p?.id ?? ""}
                  onChange={(e) => setAssign((prev) => ({ ...prev, [s.slot]: e.target.value }))}
                  className="w-24 cursor-pointer appearance-none rounded-lg border-2 bg-paper/95 px-1.5 py-1 text-center text-[11px] font-extrabold text-ink shadow"
                  style={{ borderColor: p ? rarityColor(p.rarity) : "#ffffff66" }}
                  aria-label={`${POSITION_LABELS[s.position]} — ${s.slot}`}
                >
                  <option value="">({POSITION_LABELS[s.position]}) فاضي</option>
                  {compatible(s.position).map((c) => (
                    <option key={c.id} value={c.id} disabled={assignedIds.has(c.id) && c.id !== p?.id}>
                      {c.overall} {c.name}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      </section>

      {/* بنك الاحتياط */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-ink-soft">🪑 الاحتياط والبيع ({bench.length})</h2>
        {bench.length === 0 ? (
          <p className="text-sm text-ink-soft">مفيش لاعبين احتياطي — كل اللي عندك في الملعب 👀</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {bench.map((p) => (
              <div key={p.id} className="sheet-card flex items-center gap-3 p-3">
                <span className="rounded-md px-2 py-1 text-xs font-extrabold text-paper" style={{ background: rarityColor(p.rarity) }}>
                  {p.overall}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-ink">{p.name}</p>
                  <p className="text-xs text-ink-soft">{POSITION_LABELS[p.position]} · القيمة 🪙 {p.value}</p>
                </div>
                <button onClick={() => sell(p)} disabled={busy} className="btn btn-quiet text-xs">بيع</button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-ink-soft">
          البيع بيرجع نص القيمة، والسيرفر بيمنع الفريق ينزل تحت ١٤ لاعبًا أو حارسين 💪
        </p>
      </section>
    </PageShell>
  );
}
