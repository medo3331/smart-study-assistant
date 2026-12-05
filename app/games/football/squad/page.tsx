"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import PlayerAvatar from "@/app/games/football/components/PlayerAvatar";
import PlayerCard from "../components/PlayerCard";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  FORMATIONS, FORMATION_IDS, POSITION_LABELS, positionGroup, teamRating,
  type FootballClubRow, type FootballPlayerRow,
} from "@/lib/games/football";
import { formatEgp, playerEgpValue } from "@/lib/games/football-cash";

/**
 * 👥 Squad & Tactics — الملعب البصري (Phase 1) — هوية Magic Football Night.
 *
 * اختيار التشكيل + توزيع اللاعبين على الـ slots (كل slot بيقبل لاعبين من
 * نفس المجموعة: GK/DEF/MID/ATT — نفس تحقق السيرفر في db/137)، والاحتياطي
 * تحت الملعب مع زر بيع (نص القيمة بالجنيه المصري — عملة داخل اللعبة مش
 * فلوس حقيقية — السيرفر هو اللي بيحسب ويكتب السجل في db/151).
 * اللاعبون على الملعب أفاتارات كاملة (وش + قميص ناديك بألوانه ورقم الـ
 * Overall) وتحته الاسم، والضغط يفتح قائمة اختيار (select شفاف فوق الأفاتار).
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

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with save-lineup refresh; setState is part of the async fetch lifecycle, not render sync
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
    // 💵 db/151: البيع بالجنيه المصري — السيرفر بيدفع نص القيمة (value_egp)
    const refund = Math.max(500_000, Math.round(playerEgpValue(p) / 2));
    if (!window.confirm(`بيع ${p.name}؟ هترجع بنص قيمته (${formatEgp(refund)})`)) return;
    setBusy(true); setNote("");
    const { data, error } = await supabase.rpc("football_market_sell", { p_player_id: p.id });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setNoteKind("ok");
    setNote(`تم بيع ${p.name} — وصلت الخزينة ${formatEgp(Number(data) || refund)} 💵`);
    await load();
  };

  const rating = teamRating(players);
  const xiCount = players.filter((p) => p.squad_slot).length;
  const filledCount = slots.filter((s) => assign[s.slot]).length;

  if (!ready) return <FootballShell eyebrow="Magic Football" title="👥 التشكيلة"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (!club) {
    return (
      <FootballShell eyebrow="Magic Football" title="👥 التشكيلة" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  return (
    <FootballShell
      eyebrow={`${club.name} — Squad & Tactics`}
      title="👥 التشكيلة والتكتيك"
      lede="اختار التشكيل، وزّع اللاعبين على المراكز، واحفظ. المراكز المرنة جوه نفس الخط مقبولة."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* ترويسة الفريق — Team Rating + شريط التشكيلات + الحفظ */}
      <section className="fb-card space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-[180px] flex-1 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold tracking-widest fb-muted">TEAM RATING</span>
              <span className="fb-score fb-gold text-2xl">{rating}</span>
            </div>
            <div className="fb-meter">
              <div style={{ width: `${Math.min(100, (rating / 99) * 100)}%` }} />
            </div>
            <p className="fb-muted text-[11px]">
              {filledCount}/11 على الملعب · {xiCount} أساسي محفوظ · {players.length} لاعب في القائمة
            </p>
          </div>
          <button onClick={save} disabled={busy} className="fb-btn fb-btn-gold text-sm ms-auto">
            {busy ? "…" : "💾 احفظ التشكيلة"}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-4">
          <span className="text-sm font-black fb-muted">التشكيل:</span>
          {FORMATION_IDS.map((f) => (
            <button key={f} onClick={() => changeFormation(f)} className="fb-chip" data-active={f === formation}>
              {f}
            </button>
          ))}
        </div>
      </section>

      {/* الملعب — قمصان اللاعبين فوق العشب الليلي */}
      <section className="fb-card overflow-hidden p-2 sm:p-3">
        <div className="fb-pitch">
          <div className="relative mx-auto aspect-[3/4] w-full max-w-2xl">
            {/* خطوط و مناطق الملعب */}
            <div className="fb-pitch-line" style={{ inset: "3%" }} />
            <div className="fb-pitch-line" style={{ left: "3%", right: "3%", top: "50%", borderLeft: 0, borderRight: 0, borderBottom: 0, borderRadius: 0 }} />
            <div className="fb-pitch-line" style={{ left: "50%", top: "50%", width: 64, height: 64, transform: "translate(-50%, -50%)", borderRadius: "50%" }} />
            <div className="fb-pitch-line" style={{ left: "24%", right: "24%", top: "3%", height: "13%", borderTop: 0, borderRadius: 0 }} />
            <div className="fb-pitch-line" style={{ left: "24%", right: "24%", bottom: "3%", height: "13%", borderBottom: 0, borderRadius: 0 }} />

            {/* الأفاتارات — select شفاف فوق الأفاتار */}
            {slots.map((s) => {
              const p = bySlot[s.slot];
              return (
                <div
                  key={s.slot}
                  className="fb-jersey absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${s.x}%`, top: `${s.y}%` }}
                >
                  {p ? (
                    <>
                      <PlayerAvatar
                        seed={p.id}
                        primary={club.primary_color}
                        secondary={club.secondary_color}
                        size={54}
                        number={p.overall}
                        position={p.position}
                      />
                      <div className="fb-jersey-name">{p.name}</div>
                    </>
                  ) : (
                    <>
                      <div className="fb-jersey-num" style={{ background: "rgba(0,0,0,0.55)", borderStyle: "dashed" }}>+</div>
                      <div className="fb-jersey-name">{POSITION_LABELS[s.position]}</div>
                    </>
                  )}
                  <select
                    value={p?.id ?? ""}
                    onChange={(e) => setAssign((prev) => ({ ...prev, [s.slot]: e.target.value }))}
                    className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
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
        </div>
      </section>

      {/* بنك الاحتياط — كروت FUT صغيرة */}
      <section className="space-y-3">
        <h2 className="text-sm font-extrabold fb-muted">🪑 الاحتياط والبيع ({bench.length})</h2>
        {bench.length === 0 ? (
          <p className="fb-card px-4 py-3 text-sm fb-muted">مفيش لاعبين احتياطي — كل اللي عندك في الملعب 👀</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {bench.map((p) => (
              <div key={p.id} className="flex flex-col gap-2">
                {/* القيمة بالجنيه تحت الكارت — من غير سعر كوينز */}
                <PlayerCard player={{ ...p, value: undefined }} compact clubColors={{ primary: club.primary_color, secondary: club.secondary_color }} />
                <p className="text-[11px] fb-muted text-center">القيمة: {formatEgp(playerEgpValue(p))}</p>
                <button onClick={() => sell(p)} disabled={busy} className="fb-btn fb-btn-danger text-sm">
                  بيع — {formatEgp(Math.max(500_000, Math.round(playerEgpValue(p) / 2)))}
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs fb-muted">
          البيع بيرجع نص القيمة بالجنيه المصري (عملة داخل اللعبة)، والسيرفر بيمنع الفريق ينزل تحت ١٤ لاعبًا أو حارسين 💪
        </p>
      </section>
    </FootballShell>
  );
}
