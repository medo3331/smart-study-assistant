"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  AI_CLUB_NAMES,
  CUP_WIN_COINS,
  ROUND_LABELS,
  type CupListItem,
  type CupPlayResult,
  type CupState,
} from "@/lib/games/football-cup";

/**
 * 🏆 Magic Cup (Phase 5 — خروج المغلوب).
 *
 * كل حاجة عبر RPCs سيرفر-أوثوريتيتيف (db/144): list / join / play / state.
 * المحاكاة والمكافأة (award_coins — ٥٠ كوين، سقف ١/يوم) كلها سيرفر-سايد.
 */

const STATUS_TAGS: Record<string, { label: string; cls: string }> = {
  open: { label: "مفتوحة للدخول", cls: "bg-marker/25 text-ink" },
  running: { label: "شغّالة", cls: "bg-paper-3 text-ink" },
  done: { label: "خلصت", cls: "bg-paper-3 text-ink-soft" },
};

export default function CupPage() {
  const { supabase, session } = useAuthUser();
  const [cups, setCups] = useState<CupListItem[]>([]);
  const [state, setState] = useState<CupState | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");
  const [last, setLast] = useState<CupPlayResult | null>(null);

  const loadList = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const { data, error } = await supabase.rpc("football_cup_list");
    if (!error) setCups(((Array.isArray(data) ? data : [data]) as CupListItem[]) ?? []);
    setReady(true);
    return !error;
  }, [supabase, session.status]);

  const loadState = useCallback(async (cupId: string) => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("football_cup_state", { p_cup_id: cupId });
    if (!error) {
      setState((Array.isArray(data) ? data[0] : data) as CupState);
      setLast(null);
    }
  }, [supabase]);

  useEffect(() => { void loadList(); }, [loadList]);

  const join = async (cupId: string | null) => {
    if (!supabase) return;
    setBusy(true); setNote(""); setLast(null);
    const { data, error } = await supabase.rpc("football_cup_join", { p_cup_id: cupId });
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as { cup_id: string; status: string };
    setNoteKind("ok");
    setNote(r.status === "running" ? "دخلت الكأس — الشجرة اتبنيت! العب دورك ⚽" : "دخلت الكأس — مستنين باقي الفرق…");
    await loadList();
    await loadState(r.cup_id);
  };

  const play = async () => {
    if (!supabase || !state) return;
    setBusy(true); setNote(""); setLast(null);
    const { data, error } = await supabase.rpc("football_cup_play");
    setBusy(false);
    if (error) { setNoteKind("err"); setNote(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as CupPlayResult;
    setLast(r);
    if (r.coins > 0) { setNoteKind("ok"); setNote(`🏆 كسبت الكأس! +${r.coins} 🪙`); }
    await loadList();
    await loadState(r.cup_id);
  };

  if (!ready) {
    return <PageShell eyebrow="Magic Football" title="🏆 كأس ماجِك"><p className="text-sm text-ink-soft">جاري التحميل…</p></PageShell>;
  }

  const champion = state?.entries.find((e) => e.placement === 1) ?? null;
  const myNextMatch = state?.rounds
    .flatMap((r) => r.matches)
    .find((m) => !m.played && (m.home.is_me || m.away.is_me)) ?? null;
  const canPlay = state?.cup.status === "running" && myNextMatch != null;

  return (
    <PageShell
      eyebrow="Magic Football — Magic Cup"
      title="🏆 كأس ماجِك"
      lede={`بطولة خروج المغلوب ٨ فرق — البطل ياخد 🪙 ${CUP_WIN_COINS} (سقف مرة/يوم).`}
      action={<Link href="/games/football" className="btn btn-quiet text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`rounded-xl border px-4 py-2 text-sm ${noteKind === "ok" ? "border-marker/60 bg-marker/10 text-ink" : "border-red-400/60 bg-red-500/10 text-ink"}`}>
          {note}
        </p>
      )}

      {/* قائمة البطولات */}
      <section className="space-y-3">
        {cups.length === 0 && (
          <p className="sheet-card px-4 py-3 text-sm text-ink-soft">
            مفيش بطولات مفتوحة — دخولك هيفتح كأس جديد فورًا ⚽
          </p>
        )}
        {cups.map((c) => {
          const tag = STATUS_TAGS[c.status] ?? STATUS_TAGS.open;
          return (
            <div key={c.id} className="sheet-card space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-extrabold text-ink">🏆 {c.name}</h3>
                <span className={`tag text-[11px] ${tag.cls}`}>{tag.label}</span>
                <span className="tag text-[11px]">{c.filled}/{c.size} فرق</span>
                {c.my_joined && <span className="tag border-marker bg-marker/15 text-[11px] font-extrabold">أنت داخل — slot {c.my_slot}</span>}
                <span className="ms-auto flex gap-2">
                  {!c.my_joined && c.status === "open" && (
                    <button onClick={() => join(c.id)} disabled={busy} className="btn btn-marker text-sm disabled:opacity-50">
                      🚪 ادخل الكأس
                    </button>
                  )}
                  <button
                    onClick={() => (state?.cup.id === c.id ? setState(null) : void loadState(c.id))}
                    className="btn btn-quiet text-sm"
                  >
                    {state?.cup.id === c.id ? "إخفاء الشجرة" : "عرض الشجرة"}
                  </button>
                </span>
              </div>
              {/* الأماكن الثمانية */}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {c.teams.map((t) => (
                  <div key={t.slot}
                    className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${
                      t.is_me ? "border-marker bg-marker/10 font-extrabold text-ink" : "border-paper-3 text-ink-soft"
                    }`}>
                    <span className="text-[10px] opacity-60">#{t.slot}</span>
                    <span className="truncate">{t.is_ai ? `🤖 ${t.name}` : t.name}</span>
                    {t.placement === 1 && <span>🏆</span>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </section>

      {/* شجرة البطولة */}
      {state && (
        <section className="space-y-4">
          {/* حالة البطل */}
          {state.cup.status === "done" && champion && (
            <div className={`sheet-card p-5 text-center ${champion.is_me ? "border-marker bg-marker/10" : ""}`}>
              <p className="text-2xl">🏆</p>
              <p className="text-lg font-black text-ink">
                البطل: {champion.name}
                {champion.is_me && " — ناديك بطل الكأس! 🎉"}
              </p>
              {state.entries.find((e) => e.placement === 2) && (
                <p className="text-xs text-ink-soft">
                  الوصيف: {state.entries.find((e) => e.placement === 2)!.name}
                </p>
              )}
            </div>
          )}

          {/* زر العب دورك */}
          {state.cup.status === "running" && state.entries.some((e) => e.is_me) && (
            <div className="sheet-card flex flex-wrap items-center gap-3 p-4">
              <button onClick={play} disabled={busy || !canPlay} className="btn btn-marker text-base disabled:opacity-50">
                {busy ? "⚽ الماتش بيلعب…" : "⚽ العب دورك"}
              </button>
              <span className="text-xs text-ink-soft">
                {canPlay
                  ? `دورك: ${ROUND_LABELS[myNextMatch.round]} ضد ${myNextMatch.home.is_me ? myNextMatch.away.name : myNextMatch.home.name}`
                  : "مفيش دور متاح لناديك دلوقتي — خرجت أو مستنى حسم المباريات."}
              </span>
            </div>
          )}

          {/* الأدوار */}
          <div className="space-y-4">
            {state.rounds.map((r) => (
              <div key={r.round} className="space-y-2">
                <h3 className="text-sm font-bold text-ink-soft">{ROUND_LABELS[r.round] ?? `الدور ${r.round}`}</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  {r.matches.map((m) => (
                    <div key={m.id} className="sheet-card space-y-1 px-4 py-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`truncate ${m.home.is_me ? "font-extrabold text-ink" : "text-ink-soft"}`}>
                          {m.home.is_ai ? "🤖 " : ""}{m.home.name}
                        </span>
                        <span className="font-black tabular-nums text-ink">
                          {m.played ? `${m.home_goals} – ${m.away_goals}` : "– : –"}
                        </span>
                        <span className={`truncate ${m.away.is_me ? "font-extrabold text-ink" : "text-ink-soft"}`}>
                          {m.away.name}{m.away.is_ai ? " 🤖" : ""}
                        </span>
                      </div>
                      {!m.played && (m.home.slot == null || m.away.slot == null) && (
                        <p className="text-center text-[11px] text-ink-soft">مستنية حسم الدور اللي فات…</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* نتيجة آخر مباراة لعبها المستخدم */}
      {last && (
        <section className="sheet-card space-y-3 p-5">
          <div className="flex items-center justify-center gap-4">
            <span className="font-extrabold text-ink">{state?.entries.find((e) => e.is_me)?.name ?? "ناديك"}</span>
            <span className={`rounded-xl px-4 py-1 text-2xl font-black tracking-widest text-ink ${
              last.result === "win" ? "bg-marker/20" : "bg-red-500/15"
            }`}>
              {last.my_goals} – {last.opp_goals}
            </span>
            <span className="font-extrabold text-ink">{last.opponent}</span>
          </div>
          {last.pens && (
            <p className="text-center text-sm font-bold text-ink">
              🥅 ركلات الترجيح: {last.pens_win ? "حسمها ناديك!" : "حسمها الخصم…"}
            </p>
          )}
          <p className="text-center text-xs text-ink-soft">
            {ROUND_LABELS[last.round] ?? `الدور ${last.round}`}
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

      {/* أسماء فرق الـ AI — للعرض المرجعي */}
      <section className="sheet-card p-4">
        <p className="text-xs text-ink-soft">
          🤖 فرق الـ AI في الكأس: {AI_CLUB_NAMES.join(" · ")}
        </p>
      </section>
    </PageShell>
  );
}
