"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  FORMATIONS, POSITION_LABELS, teamRating,
  type FootballClubRow, type FootballPlayerRow,
} from "@/lib/games/football";

/**
 * ⚽ Magic Football — Dashboard النادي (Phase 1 — Football Core).
 *
 * أول ما المدير يدخل ومالوش نادي → نموذج إنشاء النادي (اسم/اختصار/ألوان/
 * موتّو/ملعب). أول ما يعمل نادي، السيرفر بيولّد له تشكيلة بداية ١٦ لاعب.
 * كل الكتابة عبر RPCs (db/137) — الواجهة للعرض والقرار بس.
 */

const COMING_SOON = [
  { emoji: "📈", title: "مواسم وصعود/هبوط", desc: "ترقية بين درجات الدوريات — موسم جديد كل فترة" },
  { emoji: "🎓", title: "مسابقات جامعية", desc: "بطولات بين طلاب نفس الجامعة" },
];

const PRESET_NAMES = ["Magic FC", "Cairo Eagles", "Thunder United", "Pharaoh FC", "Neon City", "Shadow Wolves"];

export default function FootballPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [players, setPlayers] = useState<FootballPlayerRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  // نموذج الإنشاء
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [primary, setPrimary] = useState("#7c3aed");
  const [secondary, setSecondary] = useState("#f59e0b");
  const [motto, setMotto] = useState("");
  const [stadium, setStadium] = useState("");

  const load = useCallback(async () => {
    if (!supabase || session.status !== "ready") return;
    const [c, p, b] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_players").select("*").order("overall", { ascending: false }),
      supabase.rpc("coin_balance"),
    ]);
    if (!c.error) setClub((c.data as FootballClubRow | null) ?? null);
    if (!p.error) setPlayers((p.data as FootballPlayerRow[]) ?? []);
    if (!b.error) setBalance((b.data as number) ?? 0);
    setReady(true);
  }, [supabase, session.status]);

  useEffect(() => { void load(); }, [load]);

  const createClub = async () => {
    if (!supabase) return;
    setBusy(true); setNote("");
    const { error } = await supabase.rpc("football_club_create", {
      p_name: name, p_short_name: shortName,
      p_primary_color: primary, p_secondary_color: secondary,
      p_motto: motto, p_stadium_name: stadium,
    });
    setBusy(false);
    if (error) { setNote(error.message); return; }
    await load();
  };

  const rating = teamRating(players);
  const xiCount = players.filter((p) => p.squad_slot).length;
  const byRarity = players.reduce<Record<string, number>>((acc, p) => {
    acc[p.rarity] = (acc[p.rarity] ?? 0) + 1; return acc;
  }, {});

  return (
    <PageShell
      eyebrow="Magic Football Universe"
      title="⚽ Magic Football"
      lede="ابنِ ناديك. اشترِ لاعبيك. واضبط تشكيلتك — رحلة المدير بتبدأ من هنا."
      action={<Link href="/games" className="btn btn-quiet text-sm">🕹️ Arcade</Link>}
    >
      {note && <p className="rounded-xl border border-rule bg-paper-2/60 px-4 py-2 text-sm text-ink">{note}</p>}

      {!ready ? (
        <p className="text-sm text-ink-soft">جاري التحميل…</p>
      ) : !club ? (
        /* ---------------------------------- إنشاء النادي ---------------------------------- */
        <section className="sheet-card mx-auto max-w-xl space-y-4 p-6">
          <div className="text-center">
            <span className="text-5xl">🏟️</span>
            <h2 className="h3 mt-2">اعمل ناديك</h2>
            <p className="text-sm text-ink-soft">
              نادي واحد لكل مدير — هتيجي بتشكيلة بداية ١٦ لاعب، وتطورها بالشرا والتدريب.
            </p>
          </div>
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-bold text-ink">اسم النادي *</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24}
                placeholder="مثال: Magic FC" className="field w-full" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_NAMES.map((n) => (
                <button key={n} type="button" onClick={() => { setName(n); setShortName(n.slice(0, 3).toUpperCase()); }}
                  className="tag cursor-pointer hover:border-marker">{n}</button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-bold text-ink">الاختصار * (٢–٤ حروف)</span>
              <input value={shortName} onChange={(e) => setShortName(e.target.value.toUpperCase())} maxLength={4}
                placeholder="MFC" className="field w-full" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-sm font-bold text-ink">اللون الأساسي</span>
                <input type="color" value={primary} onChange={(e) => setPrimary(e.target.value)} className="h-10 w-full rounded-lg border border-rule" />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-bold text-ink">اللون الثانوي</span>
                <input type="color" value={secondary} onChange={(e) => setSecondary(e.target.value)} className="h-10 w-full rounded-lg border border-rule" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-bold text-ink">موتّو النادي</span>
              <input value={motto} onChange={(e) => setMotto(e.target.value)} maxLength={80}
                placeholder="ابنِ فريقك. اصنع إرثك." className="field w-full" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-bold text-ink">اسم الملعب</span>
              <input value={stadium} onChange={(e) => setStadium(e.target.value)} maxLength={40}
                placeholder="ملعب ماجِك" className="field w-full" />
            </label>
          </div>
          <button onClick={createClub} disabled={busy || name.trim().length < 2 || shortName.trim().length < 2}
            className="btn btn-marker w-full">
            {busy ? "جاري الإنشاء…" : "🏟️ أنشئ النادي وابدأ"}
          </button>
        </section>
      ) : (
        /* ---------------------------------- Dashboard ---------------------------------- */
        <>
          {/* هوية النادي */}
          <section className="sheet-card overflow-hidden p-0">
            <div className="p-6 text-paper" style={{ background: `linear-gradient(135deg, ${club.primary_color}, ${club.secondary_color})` }}>
              <div className="flex items-center gap-4">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-paper/90 text-xl font-black text-ink">
                  {club.short_name}
                </span>
                <div className="min-w-0">
                  <h2 className="text-2xl font-black">{club.name}</h2>
                  <p className="text-sm opacity-90">{club.motto || "ابنِ فريقك. اصنع إرثك."}</p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-px bg-rule/40 sm:grid-cols-4">
              <Stat label="Team Rating" value={String(rating)} />
              <Stat label="الرصيد" value={balance != null ? `🪙 ${balance.toLocaleString("en")}` : "—"} />
              <Stat label="التشكيلة" value={`${players.length} لاعب`} />
              <Stat label="الأساسيون" value={`${xiCount}/11`} />
            </div>
          </section>

          {/* إجراءات سريعة */}
          <Link href="/games/football/penalty" className="block">
            <section className="sheet-card flex flex-col gap-3 border-marker/50 bg-gradient-to-l from-marker/10 to-transparent p-6 transition hover:border-marker">
              <span className="tag w-fit">جديدة — Phase 2</span>
              <div className="flex items-center gap-4">
                <span className="text-5xl">🎯</span>
                <div>
                  <h2 className="h2 font-extrabold">Magic Penalty</h2>
                  <p className="text-sm text-ink-soft">Shootout · موت مفاجئ · وضع الحارس · تحدي يومي — إحساس ضربة جزاء حقيقي</p>
                </div>
              </div>
            </section>
          </Link>
          <section className="grid gap-4 md:grid-cols-2">
            <Link href="/games/football/squad" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">👥</span>
                  <div>
                    <h3 className="h4 font-extrabold">التشكيلة والتكتيك</h3>
                    <p className="text-sm text-ink-soft">
                      التشكيل الحالي: {FORMATIONS[club.formation] ? club.formation : "4-3-3"} — وزّع لاعبيك على الملعب
                    </p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/market" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">🛒</span>
                  <div>
                    <h3 className="h4 font-extrabold">Transfer Market</h3>
                    <p className="text-sm text-ink-soft">سوق سريع — اشترِ لاعبين جدد بالكوينز وبِع اللي مش محتاجه</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/training" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">📈</span>
                  <div>
                    <h3 className="h4 font-extrabold">Training & Academy</h3>
                    <p className="text-sm text-ink-soft">درّب لاعبيك لحد الـ Potential — واكتشف مواهب شباب جديدة</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/match" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">⚔️</span>
                  <div>
                    <h3 className="h4 font-extrabold">Match Center</h3>
                    <p className="text-sm text-ink-soft">ظبط التكتيك والعب — محاكاة ٩٠ دقيقة بأحداث حية ومكافأة فوز</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/stadium" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">🏟️</span>
                  <div>
                    <h3 className="h4 font-extrabold">الملعب والمنشآت</h3>
                    <p className="text-sm text-ink-soft">طوّر الملعب والتدريب والأكاديمية والطبي — ٦ منشآت بمستويات</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/league" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">🏆</span>
                  <div>
                    <h3 className="h4 font-extrabold">Magic League</h3>
                    <p className="text-sm text-ink-soft">دوري ١٠ فرق ضد مديرين حقيقيين — جدول وجولات وترتيب</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/cup" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">🥇</span>
                  <div>
                    <h3 className="h4 font-extrabold">Magic Cup</h3>
                    <p className="text-sm text-ink-soft">بطولة خروج المغلوب ٨ فرق — ربع ونصف ونهائي</p>
                  </div>
                </div>
              </div>
            </Link>
            <Link href="/games/football/store" className="block">
              <div className="sheet-card flex h-full flex-col gap-2 p-5 transition hover:border-marker">
                <div className="flex items-center gap-3">
                  <span className="text-4xl">🏪</span>
                  <div>
                    <h3 className="h4 font-extrabold">Football Store</h3>
                    <p className="text-sm text-ink-soft">أطقم وشعارات واحتفالات — و Legend Pack للاعب أسطوري</p>
                  </div>
                </div>
              </div>
            </Link>
          </section>

          {/* أفضل اللاعبين */}
          {players.length > 0 && (
            <section className="sheet-card space-y-3 p-5">
              <h3 className="h3">⭐ نجوم النادي</h3>
              <div className="divide-y divide-rule/60">
                {players.slice(0, 5).map((p) => (
                  <div key={p.id} className="flex items-center gap-3 py-2 text-sm">
                    <span className="rounded-md bg-paper-2 px-2 py-0.5 text-xs font-extrabold text-ink">{p.overall}</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-ink">{p.name}</span>
                    <span className="text-xs text-ink-soft">{POSITION_LABELS[p.position]}</span>
                    {p.squad_slot && <span className="tag text-[10px]">أساسي</span>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ندرة الفريق */}
          {Object.keys(byRarity).length > 0 && (
            <section className="flex flex-wrap gap-2">
              {Object.entries(byRarity).map(([r, n]) => (
                <span key={r} className="tag text-sm">{r}: {n}</span>
              ))}
            </section>
          )}

          {/* قادم */}
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-ink-soft">على الطريق — Football Universe</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {COMING_SOON.map((g) => (
                <div key={g.title} className="sheet-card flex h-full cursor-default flex-col gap-2 p-5 opacity-60">
                  <div className="flex items-center justify-between">
                    <span className="text-3xl">{g.emoji}</span>
                    <span className="tag opacity-70">قريب ✨</span>
                  </div>
                  <h3 className="h4 font-extrabold">{g.title}</h3>
                  <p className="text-sm text-ink-soft">{g.desc}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </PageShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-paper px-4 py-3 text-center">
      <p className="text-xs text-ink-soft">{label}</p>
      <p className="text-lg font-extrabold text-ink">{value}</p>
    </div>
  );
}
