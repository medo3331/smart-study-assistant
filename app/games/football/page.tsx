"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  FORMATIONS, POSITION_LABELS, teamRating,
  type FootballClubRow, type FootballPlayerRow,
} from "@/lib/games/football";
import { formatEgp } from "@/lib/games/football-cash";

/**
 * ⚽ Magic Football — Dashboard النادي.
 *
 * أول ما المدير يدخل ومالوش نادي → نموذج إنشاء النادي (اسم/اختصار/ألوان/
 * موتّو/ملعب). أول ما يعمل نادي، السيرفر بيولّد له تشكيلة بداية ١٦ لاعب.
 * كل الكتابة عبر RPCs (db/137) — الواجهة للعرض والقرار بس.
 * 💵 الخزينة = الجنيه المصري — عملة كرة القدم داخل اللعبة (مش فلوس حقيقية
 * ولا شرا بالفلوس) — db/151. الكوينز فضلهم للمتجر التجميلي والأركيد.
 * الهوية: Magic Football Night (football.css + FootballShell).
 */

const COMING_SOON = [
  { emoji: "🎓", title: "مسابقات جامعية", desc: "بطولات بين طلاب نفس الجامعة" },
];

const PRESET_NAMES = ["Magic FC", "Cairo Eagles", "Thunder United", "Pharaoh FC", "Neon City", "Shadow Wolves"];

export default function FootballPage() {
  const { supabase, session } = useAuthUser();
  const [club, setClub] = useState<FootballClubRow | null>(null);
  const [players, setPlayers] = useState<FootballPlayerRow[]>([]);
  const [balance, setBalance] = useState<number | null>(null);
  const [cash, setCash] = useState<number | null>(null); // خزينة الجنيه (عملة داخل اللعبة)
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
    const [c, p, b, cb] = await Promise.all([
      supabase.from("football_clubs").select("*").maybeSingle(),
      supabase.from("football_players").select("*").order("overall", { ascending: false }),
      supabase.rpc("coin_balance"),
      supabase.rpc("football_cash_balance"),
    ]);
    if (!c.error) setClub((c.data as FootballClubRow | null) ?? null);
    if (!p.error) setPlayers((p.data as FootballPlayerRow[]) ?? []);
    if (!b.error) setBalance((b.data as number) ?? 0);
    if (!cb.error) setCash(Number((cb.data as bigint | number) ?? 0));
    setReady(true);
  }, [supabase, session.status]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load is shared with club creation refresh; setState is part of the async fetch lifecycle, not render sync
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
    <FootballShell
      eyebrow="Magic Football Universe"
      title="⚽ Magic Football"
      lede="ابنِ ناديك. اشترِ لاعبيك. واضبط تشكيلتك — رحلة المدير بتبدأ من هنا."
      action={<Link href="/games" className="fb-btn fb-btn-ghost text-sm">🕹️ Arcade</Link>}
    >
      {note && <p className="fb-card px-4 py-2 text-sm">{note}</p>}

      {!ready ? (
        <p className="fb-muted text-sm">جاري التحميل…</p>
      ) : !club ? (
        /* ---------------------------------- إنشاء النادي ---------------------------------- */
        <section className="fb-card mx-auto max-w-xl space-y-4 p-6">
          <div className="text-center">
            <span className="text-5xl">🏟️</span>
            <h2 className="mt-2 text-2xl font-black">اعمل ناديك</h2>
            <p className="fb-muted text-sm">
              نادي واحد لكل مدير — هتيجي بتشكيلة بداية ١٦ لاعب، وتطورها بالشرا والتدريب.
            </p>
          </div>
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-sm font-bold">اسم النادي *</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24}
                placeholder="مثال: Magic FC" className="fb-input" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_NAMES.map((n) => (
                <button key={n} type="button" onClick={() => { setName(n); setShortName(n.slice(0, 3).toUpperCase()); }}
                  className="fb-chip">{n}</button>
              ))}
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-bold">الاختصار * (٢–٤ حروف)</span>
              <input value={shortName} onChange={(e) => setShortName(e.target.value.toUpperCase())} maxLength={4}
                placeholder="MFC" className="fb-input" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-sm font-bold">اللون الأساسي</span>
                <input type="color" value={primary} onChange={(e) => setPrimary(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-lg border border-white/20 bg-transparent" />
              </label>
              <label className="space-y-1">
                <span className="text-sm font-bold">اللون الثانوي</span>
                <input type="color" value={secondary} onChange={(e) => setSecondary(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-lg border border-white/20 bg-transparent" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-bold">موتّو النادي</span>
              <input value={motto} onChange={(e) => setMotto(e.target.value)} maxLength={80}
                placeholder="ابنِ فريقك. اصنع إرثك." className="fb-input" />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-bold">اسم الملعب</span>
              <input value={stadium} onChange={(e) => setStadium(e.target.value)} maxLength={40}
                placeholder="ملعب ماجِك" className="fb-input" />
            </label>
          </div>
          <button onClick={createClub} disabled={busy || name.trim().length < 2 || shortName.trim().length < 2}
            className="fb-btn fb-btn-gold w-full">
            {busy ? "جاري الإنشاء…" : "🏟️ أنشئ النادي وابدأ"}
          </button>
        </section>
      ) : (
        /* ---------------------------------- Dashboard ---------------------------------- */
        <>
          {/* هوية النادي — بانر بألوان النادي */}
          <section className="fb-card overflow-hidden p-0">
            <div
              className="relative p-6"
              style={{ background: `linear-gradient(120deg, ${club.primary_color} 0%, ${club.primary_color}cc 45%, ${club.secondary_color} 130%)` }}
            >
              {/* أضواء الملعب */}
              <div className="pointer-events-none absolute inset-0 opacity-40"
                style={{ background: "radial-gradient(400px 180px at 80% -20%, rgba(255,255,255,0.35), transparent 70%)" }} />
              <div className="relative flex items-center gap-4">
                <span
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-xl font-black text-white shadow-lg"
                  style={{ background: "rgba(0,0,0,0.35)", border: "2px solid rgba(255,255,255,0.4)" }}
                >
                  {club.short_name}
                </span>
                <div className="min-w-0">
                  <h2 className="text-2xl font-black text-white drop-shadow">{club.name}</h2>
                  <p className="text-sm text-white/85">{club.motto || "ابنِ فريقك. اصنع إرثك."}</p>
                </div>
                <div className="ms-auto text-center shrink-0">
                  <p className="text-[10px] font-extrabold tracking-widest text-white/70">TEAM RATING</p>
                  <p className="text-4xl font-black text-white drop-shadow">{rating}</p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-px sm:grid-cols-4" style={{ background: "rgba(255,255,255,0.08)" }}>
              <Stat label="الخزينة (الجنيه)" value={cash != null ? formatEgp(cash) : "—"} />
              <Stat label="الرصيد" value={balance != null ? `🪙 ${balance.toLocaleString("en")}` : "—"} />
              <Stat label="القائمة" value={`${players.length} لاعب`} />
              <Stat label="التشكيلة" value={`${xiCount}/11 أساسي`} />
            </div>
          </section>

          {/* Magic Penalty — البوابة الأبرز */}
          <Link href="/games/football/penalty" className="block">
            <section className="fb-card fb-card-hover flex flex-col gap-3 p-6">
              <span className="fb-pill w-fit" style={{ background: "rgba(245,197,24,0.15)", color: "var(--fb-gold)" }}>
                مهارة حية — Penalty
              </span>
              <div className="flex items-center gap-4">
                <span className="text-5xl">🎯</span>
                <div>
                  <h2 className="text-2xl font-black">Magic Penalty</h2>
                  <p className="fb-muted text-sm">Shootout · موت مفاجئ · وضع الحارس · تحديات الأصدقاء — إحساس ضربة جزاء حقيقي</p>
                </div>
              </div>
            </section>
          </Link>

          {/* أنشطة النادي */}
          <section className="grid gap-4 md:grid-cols-2">
            <NavCard href="/games/football/squad" emoji="👥" title="التشكيلة والتكتيك"
              desc={`التشكيل الحالي: ${FORMATIONS[club.formation] ? club.formation : "4-3-3"} — وزّع لاعبيك على الملعب`} />
            <NavCard href="/games/football/match" emoji="⚔️" title="Match Center"
              desc="محاكاة ٩٠ دقيقة بعرض حي متحرك — سكوربورد وكرة بتتحرك وفلاش أهداف" />
            <NavCard href="/games/football/market" emoji="🛒" title="Transfer Market"
              desc="سوق سريع — اشترِ لاعبين جدد بالجنيه المصري وبِع اللي مش محتاجه" />
            <NavCard href="/games/football/training" emoji="📈" title="Training & Academy"
              desc="درّب لاعبيك لحد الـ Potential — واكتشف مواهب شباب جديدة" />
            <NavCard href="/games/football/league" emoji="🏆" title="Magic League"
              desc="دوري ١٠ فرق ضد مديرين حقيقيين — جدول وجولات وترتيب" />
            <NavCard href="/games/football/cup" emoji="🥇" title="Magic Cup"
              desc="بطولة خروج المغلوب ٨ فرق — ربع ونصف ونهائي" />
            <NavCard href="/games/football/season" emoji="📈" title="المواسم والصعود"
              desc="دوري النيل الممتاز ودوري القارات — ١٧ جولة وترقية وهبوط كل موسم" />
            <NavCard href="/games/football/transfers" emoji="🤝" title="سوق الفاوضات"
              desc="فاوض على لاعبين العالم، واعرض لاعبيك للبيع واستقبل العروض" />
            <NavCard href="/games/football/manager" emoji="🎖️" title="ملف المدير"
              desc="مستواك وخبرتك وخزانة الكؤوس — وتحدَّ أصحابك في ودّيات" />
            <NavCard href="/games/football/stadium" emoji="🏟️" title="الملعب والمنشآت"
              desc="طوّر الملعب والتدريب والأكاديمية والطبي — ٦ منشآت بمستويات" />
            <NavCard href="/games/football/store" emoji="🏪" title="Football Store"
              desc="أطقم وشعارات واحتفالات — و Legend Pack للاعب أسطوري" />
          </section>

          {/* أفضل اللاعبين */}
          {players.length > 0 && (
            <section className="fb-card space-y-3 p-5">
              <h3 className="text-lg font-black">⭐ نجوم النادي</h3>
              <div className="divide-y divide-white/10">
                {players.slice(0, 5).map((p) => (
                  <div key={p.id} className="flex items-center gap-3 py-2 text-sm">
                    <span className="rounded-md px-2 py-0.5 text-xs font-black text-white"
                      style={{ background: "rgba(255,255,255,0.12)" }}>{p.overall}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{p.name}</span>
                    <span className="fb-muted text-xs">{POSITION_LABELS[p.position]}</span>
                    {p.squad_slot && (
                      <span className="fb-pill" style={{ background: "rgba(245,197,24,0.15)", color: "var(--fb-gold)" }}>أساسي</span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ندرة الفريق */}
          {Object.keys(byRarity).length > 0 && (
            <section className="flex flex-wrap gap-2">
              {Object.entries(byRarity).map(([r, n]) => (
                <span key={r} className="fb-chip">{r}: {n}</span>
              ))}
            </section>
          )}

          {/* قادم */}
          <section className="space-y-3">
            <h2 className="text-sm font-extrabold fb-muted">على الطريق — Football Universe</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {COMING_SOON.map((g) => (
                <div key={g.title} className="fb-card flex h-full cursor-default flex-col gap-2 p-5 opacity-55">
                  <div className="flex items-center justify-between">
                    <span className="text-3xl">{g.emoji}</span>
                    <span className="fb-pill" style={{ background: "rgba(255,255,255,0.08)", color: "var(--fb-muted)" }}>قريب ✨</span>
                  </div>
                  <h3 className="font-black">{g.title}</h3>
                  <p className="fb-muted text-sm">{g.desc}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </FootballShell>
  );
}

function NavCard({ href, emoji, title, desc }: { href: string; emoji: string; title: string; desc: string }) {
  return (
    <Link href={href} className="block">
      <div className="fb-card fb-card-hover flex h-full flex-col gap-2 p-5">
        <div className="flex items-center gap-3">
          <span className="text-4xl">{emoji}</span>
          <div>
            <h3 className="font-black">{title}</h3>
            <p className="fb-muted text-sm">{desc}</p>
          </div>
        </div>
      </div>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-3 text-center" style={{ background: "rgba(255,255,255,0.04)" }}>
      <p className="fb-muted text-xs">{label}</p>
      <p className="text-lg font-black">{value}</p>
    </div>
  );
}
