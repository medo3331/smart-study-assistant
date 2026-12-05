"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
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
 *
 * الهوية: ملعب ليلي — معاينة ملعب مصغرة فوق بتكبر مع main_stadium،
 * وكل منشأة كارت فيه رسمة كبيرة وعداد مستوى مقسوم ٦ خانات.
 */

const FACILITY_IDS = Object.keys(FACILITY_META) as FootballFacility[];

export default function StadiumPage() {
  const { supabase, session } = useAuthUser();
  const [levels, setLevels] = useState<Record<string, number>>({});
  const [clubName, setClubName] = useState<string>("");
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteKind, setNoteKind] = useState<"ok" | "err">("ok");

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, b] = await Promise.all([
      supabase.from("football_clubs").select("id, name").maybeSingle(),
      supabase.rpc("coin_balance"),
    ]);
    if (c.error || !c.data) { setReady(true); return; }
    const clubId = (c.data as { id: string; name?: string }).id;
    if ((c.data as { name?: string }).name) setClubName((c.data as { name: string }).name);
    const [f, bal] = await Promise.all([
      supabase.from("football_facilities").select("facility, level").eq("club_id", clubId),
      b,
    ]);
    if (!f.error) setLevels(Object.fromEntries((f.data as { facility: string; level: number }[]).map((r) => [r.facility, r.level])));
    if (!bal.error) setBalance((bal.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with upgrade refresh; setState is part of the async fetch lifecycle, not render sync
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

  if (!ready) return <FootballShell eyebrow="Magic Football" title="🏟️ الملعب"><p className="fb-muted text-sm">جاري التحميل…</p></FootballShell>;
  if (balance === null && Object.keys(levels).length === 0) {
    return (
      <FootballShell eyebrow="Magic Football" title="🏟️ الملعب" lede="محتاج نادي الأول.">
        <Link href="/games/football" className="fb-btn fb-btn-gold w-fit">🏟️ اعمل ناديك</Link>
      </FootballShell>
    );
  }

  const stadiumLevel = levels["main_stadium"] ?? 0;
  const capacity = 5000 + stadiumLevel * 8000; // تقريبي للعرض فقط

  return (
    <FootballShell
      eyebrow="Magic Football — Club Management"
      title="🏟️ الملعب والمنشآت"
      lede="طوّر ناديك حاجة حاجة — كل منشأة ليها دور حقيقي في أداء الفريق واقتصاده."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && (
        <p className={`fb-card px-4 py-2 text-sm ${noteKind === "ok" ? "fb-gold" : "text-red-300"}`}>
          {note}
        </p>
      )}

      {/* معاينة الملعب الرئيسي — بتكبر مع مستوى main_stadium */}
      <section className="fb-card overflow-hidden p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-black">
            🏟️ {clubName ? `ملعب ${clubName}` : "الملعب الرئيسي"}
          </h3>
          <span className="fb-chip" data-active={stadiumLevel > 0}>
            مستوى {stadiumLevel}/{FACILITY_MAX_LEVEL} · سعة ≈ {capacity.toLocaleString("en")} متفرج
          </span>
        </div>
        {/* عرض تقريبي — السعة الحقيقية بتتحسب على السيرفر */}
        <div className="fb-pitch h-40 sm:h-48" style={{ opacity: 0.55 + stadiumLevel * 0.09 }}>
          <span className="fb-pitch-line" style={{ left: "50%", top: "8%", bottom: "8%", width: 0 }} />
          <span
            className="fb-pitch-line rounded-full"
            style={{ left: "50%", top: "50%", width: 64, height: 64, transform: "translate(-50%, -50%)" }}
          />
          <span className="fb-pitch-line" style={{ left: 0, top: "28%", bottom: "28%", width: 56, borderLeft: "none" }} />
          <span className="fb-pitch-line" style={{ right: 0, top: "28%", bottom: "28%", width: 56, borderRight: "none" }} />
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-black/45 py-1.5">
            <span className="fb-score text-xs text-white/90">سعة ≈ {capacity.toLocaleString("en")}</span>
          </div>
        </div>
      </section>

      {/* شريط الرصيد */}
      <section className="fb-card flex flex-wrap items-center gap-3 px-5 py-4">
        <span className="fb-score fb-gold text-3xl">🪙 {balance?.toLocaleString("en") ?? "—"}</span>
        <span className="fb-muted text-xs">رصيدك — سعر الترقية بيتضاعف مع كل مستوى</span>
      </section>

      {/* منشآت النادي */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {FACILITY_IDS.map((f) => {
          const level = levels[f] ?? 0;
          const maxed = level >= FACILITY_MAX_LEVEL;
          const cost = facilityUpgradeCost(f, level);
          const meta = FACILITY_META[f];
          return (
            <div
              key={f}
              className="fb-card fb-card-hover flex h-full flex-col gap-3 p-4"
              style={
                maxed
                  ? { borderColor: "rgba(245,197,24,0.55)", boxShadow: "0 0 18px rgba(245,197,24,0.18), 0 10px 30px rgba(0,0,0,0.35)" }
                  : undefined
              }
            >
              <div className="flex items-center gap-3">
                <span
                  className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-3xl"
                  style={{
                    background: maxed ? "rgba(245,197,24,0.12)" : "rgba(255,255,255,0.06)",
                    border: `1px solid ${maxed ? "rgba(245,197,24,0.4)" : "var(--fb-line)"}`,
                  }}
                >
                  {meta.emoji}
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-black">{meta.label}</h3>
                  <span className="fb-pill mt-1" style={{ background: "rgba(255,255,255,0.08)", color: maxed ? "var(--fb-gold)" : "var(--fb-text)" }}>
                    مستوى {level}/{FACILITY_MAX_LEVEL}{maxed ? " 💫" : ""}
                  </span>
                </div>
              </div>

              <p className="fb-muted flex-1 text-xs leading-relaxed">{meta.desc}</p>

              {/* عداد المستوى — ٦ خانات (٠–٥) */}
              <div className="fb-meter flex gap-1">
                {Array.from({ length: FACILITY_MAX_LEVEL + 1 }, (_, i) => (
                  <span
                    key={i}
                    className="h-full flex-1"
                    style={{
                      borderRadius: 4,
                      background: i < level ? "linear-gradient(180deg, #f5c518, #f59e0b)" : "rgba(255,255,255,0.08)",
                      transition: "background 0.3s ease",
                    }}
                  />
                ))}
              </div>

              <div className="mt-auto">
                {maxed ? (
                  <p className="text-center text-xs font-black fb-gold">أقصى مستوى 💫</p>
                ) : (
                  <button
                    onClick={() => upgrade(f)}
                    disabled={busyId !== null}
                    className="fb-btn fb-btn-gold w-full text-sm disabled:opacity-40"
                  >
                    {busyId === f ? "…" : `طوّر — 🪙 ${cost.toLocaleString("en")}`}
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
