"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  TACTIC_OPTIONS,
  type FootballClubRow,
  type FootballMatchRow,
  type MatchResultRow,
} from "@/lib/games/football";

/**
 * ⚔️ Match Center (Phase 4 — Match Engine).
 *
 * التكتيك (mentality/pressing/tempo) بيتحفظ على النادي عبر football_tactics_set
 * (db/140)، والمباراة بتتلعب عبر football_match_play — محاكاة ٩٠ دقيقة بأحداث
 * حية على السيرفر، ومكافأة الفوز بتترصص من award_coins (سقف ٢ فوز/يوم).
 */

const TACTIC_GROUPS = [
  { key: "mentality", label: "العقلية", emoji: "🧠" },
  { key: "pressing", label: "الضغط", emoji: "🔥" },
  { key: "tempo", label: "الإيقاع", emoji: "⏱️" },
] as const;

type TacticKey = (typeof TACTIC_GROUPS)[number]["key"];

export default function MatchPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [history, setHistory] = useState<FootballMatchRow[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [last, setLast] = useState<MatchResultRow | null>(null);

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, m] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_matches").select("*").order("created_at", { ascending: false }).limit(10),
    ]);
    if (!c.error) setClub((c.data as FootballClubRow) ?? null);
    if (!m.error) setHistory((m.data as FootballMatchRow[]) ?? []);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(); }, [load]);

  const setTactic = async (key: TacticKey, value: string) => {
    if (!supabase || !club) return;
    setNote("");
    const body = {
      mentality: key === "mentality" ? value : club.mentality ?? "balanced",
      pressing: key === "pressing" ? value : club.pressing ?? "medium",
      tempo: key === "tempo" ? value : club.tempo ?? "medium",
    };
    const { error } = await supabase.rpc("football_tactics_set", {
      p_mentality: body.mentality,
      p_pressing: body.pressing,
      p_tempo: body.tempo,
    });
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    setClub({ ...club, ...body });
  };

  const play = async () => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLast(null);
    const { data, error } = await supabase.rpc("football_match_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as MatchResultRow;
    setLast(r);
    if (r.coins > 0) { setNoteKind("ok"); setNote(`فوز! 🏆 +${r.coins} 🪙`); }
    await load();
  };

  if (!ready) return <PageShell eyebrow="Magic Football" title="⚔️ المباريات"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  if (!club) {
    return (
      <PageShell eyebrow="Magic Football" title="⚔️ المباريات" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="btn btn-marker w-fit">🏟️ اعمل ناديك</Link>
      </PageShell>
    );
  }

  const label = (group: TacticKey, id: string) =>
    TACTIC_OPTIONS[group].find((o) => o.id === id)?.label ?? id;

  return (
    <PageShell
      eyebrow="Magic Football — Match Engine"
      title="⚔️ مركز المباريات"
      lede="ظبط تكتيكك، العب الماتش، وعيش الأحداث دقيقة بدقيقة."
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      {/* التكتيك */}
      <section className="sheet-card space-y-4 p-4">
        <h3 className="h4">🎛️ التكتيك</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          {TACTIC_GROUPS.map((g) => (
            <div key={g.key} className="space-y-1.5">
              <p className="text-xs font-bold text-ink-soft">{g.emoji} {g.label}</p>
              <div className="flex gap-1.5">
                {TACTIC_OPTIONS[g.key].map((o) => {
                  const current = club[g.key] ?? (g.key === "pressing" || g.key === "tempo" ? "medium" : "balanced");
                  const active = current === o.id;
                  return (
                    <button key={o.id} onClick={() => setTactic(g.key, o.id)}
                      className={`tag cursor-pointer text-xs ${active ? "border-marker bg-marker/15 font-extrabold" : "hover:border-marker"}`}>
                      {o.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* زر المباراة */}
      <section className="sheet-card flex flex-wrap items-center gap-3 p-4">
        <button onClick={play} disabled={busy} className="btn btn-marker text-base disabled:opacity-50">
          {busy ? "⚽ الماتش بيلعب…" : "⚽ العب مباراة"}
        </button>
        <span className="text-xs text-ink-soft">
          التكتيك وقوة لاعبيك بيحددوا النتيجة — مكافأة الفوز 🪙 15 (سقف فوزين/يوم)
        </span>
      </section>

      {/* نتيجة آخر مباراة */}
      {last && (
        <section className="sheet-card space-y-3 p-5">
          <div className="flex items-center justify-center gap-4">
            <span className="font-extrabold text-ink">{club.name}</span>
            <span className={`rounded-xl px-4 py-1 text-2xl font-black tracking-widest ${
              last.result === "win" ? "bg-marker/20 text-ink" : last.result === "loss" ? "bg-red-500/15 text-ink" : "bg-paper-3 text-ink"
            }`}>
              {last.my_goals} – {last.opp_goals}
            </span>
            <span className="font-extrabold text-ink">{last.opponent}</span>
          </div>
          <p className="text-center text-xs text-ink-soft">
            قوتك {last.team_rating} · قوة الخصم {last.opp_rating}
            {last.coins > 0 && <> · 🪙 +{last.coins}</>}
          </p>
          <ol className="space-y-1 border-t border-paper-3 pt-3 text-sm">
            {last.events.map((e, i) => (
              <li key={i} className="flex items-baseline gap-2">
                <span className="w-10 shrink-0 text-end font-bold text-ink-soft">{e.minute}&apos;</span>
                <span>{e.text}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* آخر ١٠ مباريات */}
      {history.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-bold text-ink-soft">📋 آخر المباريات</h2>
          <div className="space-y-2">
            {history.map((m) => (
              <div key={m.id} className="sheet-card flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
                <span className={`rounded-md px-2 py-0.5 text-[11px] font-extrabold ${
                  m.result === "win" ? "bg-marker/25 text-ink" : m.result === "loss" ? "bg-red-500/20 text-ink" : "bg-paper-3 text-ink"
                }`}>
                  {m.result === "win" ? "فوز" : m.result === "loss" ? "خسارة" : "تعادل"}
                </span>
                <span className="font-extrabold text-ink">{m.my_goals} – {m.opp_goals}</span>
                <span className="text-ink-soft">ضد {m.opponent}</span>
                <span className="ms-auto text-[11px] text-ink-soft">
                  {label("mentality", m.tactics?.mentality ?? "balanced")} · {label("pressing", m.tactics?.pressing ?? "medium")} · {label("tempo", m.tactics?.tempo ?? "medium")}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </PageShell>
  );
}
