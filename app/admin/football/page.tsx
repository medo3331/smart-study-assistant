import Link from "next/link";
import { requireAdminPermission } from "@/lib/admin/auth-check";
import { isPgConfigured } from "@/lib/admin/pg";
import {
  getActiveSeasonManagers,
  getFootballClubs,
  getFootballClubDetail,
  getFootballOverview,
} from "@/lib/admin/football";
import { AdminCard, AdminNotice, AdminPageHeader, AdminStatCard, AdminTableWrap } from "@/components/admin/ui";
import { formatEgp, toArabicDigits } from "@/lib/games/football-cash";
import ClubPlayersSection, { rarityLabel } from "./ClubPlayersSection";

/**
 * ⚽ لوحة كرة القدم — قراءة فقط.
 *
 * رؤية شاملة للمالك/الأدمن عن بيانات Magic Football: مين بيلعب، مين مسجّل
 * نادي، لاعبين مين — بدون أي إجراء أو تعديل بيانات (قراءة عبر pgQuery).
 * الحماية: users.read (نفس مفتاح صفحات التحليلات القرائية — الأصول المستعلامة
 * بيانات لعب مرتبطة بالمستخدم، ومفيش إجراء حساس محتاج audit.read/manage).
 */

const CASH_SOURCE_AR: Record<string, string> = {
  club_opening: "رصيد بداية النادي",
  football_tickets: "تذاكر المباريات",
  football_match_cash: "جوائز المباريات",
  football_league_title: "بطل الدوري",
  football_cup_win_cash: "بطل الكأس",
  football_sell: "بيع لاعب (سوق سريع)",
  football_transfer_sell: "بيع لاعب (فاوضات)",
};

const TIER_AR: Record<number, string> = {
  1: "دوري النيل الممتاز",
  2: "دوري القارات",
};

function ar(n: number): string {
  return toArabicDigits(String(n));
}

function fmtDate(ts: string | null): string {
  if (!ts) return "—";
  return toArabicDigits(ts.replace("T", " ").slice(0, 16));
}

export default async function AdminFootballPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; club?: string }>;
}) {
  await requireAdminPermission("users.read");

  const sp = await searchParams;
  const q = (sp.q ?? "").trim();
  const clubId = (sp.club ?? "").trim();

  if (!isPgConfigured()) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          title="⚽ Football — لوحة كرة القدم"
          subtitle="رؤية شاملة على بيانات اللعبة (قراءة فقط)"
          badge="users.read"
          permissionKey="users.read"
        />
        <AdminNotice tone="rose">DATABASE_URL غير متاح — غير قابل للتحقق من هنا.</AdminNotice>
      </div>
    );
  }

  const [overviewRes, clubsRes, seasonsRes, clubDetailRes] = await Promise.all([
    getFootballOverview(),
    getFootballClubs(q),
    getActiveSeasonManagers(),
    clubId ? getFootballClubDetail(clubId) : Promise.resolve({ data: null, error: null }),
  ]);

  const overview = overviewRes.data;
  const clubs = clubsRes.data;
  const seasons = seasonsRes.data;
  const clubDetail = clubDetailRes.data;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="⚽ Football — لوحة كرة القدم"
        subtitle="رؤية شاملة على بيانات Magic Football: مين بيلعب، مين مسجّل نادي، لاعبين مين — قراءة فقط بدون أي إجراء."
        badge="users.read"
        permissionKey="users.read"
      />

      {overviewRes.error ? <AdminNotice tone="rose">خطأ نظرة عامة: {overviewRes.error}</AdminNotice> : null}
      {clubsRes.error ? <AdminNotice tone="rose">خطأ قائمة النوادي: {clubsRes.error}</AdminNotice> : null}
      {seasonsRes.error ? <AdminNotice tone="rose">خطأ المواسم: {seasonsRes.error}</AdminNotice> : null}
      {clubId && clubDetailRes.error ? <AdminNotice tone="rose">خطأ النادي: {clubDetailRes.error}</AdminNotice> : null}

      {clubDetail ? <ClubPlayersSection club={clubDetail} /> : null}

      {overview ? (
        <>
          <AdminCard title="نظرة عامة" description="أرقام حية من قاعدة البيانات لحظة العرض" tone="emerald">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              <AdminStatCard label="النوادي المسجّلة" value={ar(overview.totalClubs)} />
              <AdminStatCard label="إجمالي اللاعبين" value={ar(overview.totalPlayers)} />
              <AdminStatCard label="متوسط قوة الفرق" value={ar(overview.avgStrength)} hint="متوسط الـ Overall على مستوى النوادي" />
              <AdminStatCard label="مديرون نشطون آخر ٢٤ ساعة" value={ar(overview.activeManagers24h)} hint="لعبوا ماتشًا واحدًا على الأقل" tone="blue" />
            </div>

            <div>
              <p className="text-xs font-bold text-amber-300 mb-2">توزيع ندرة اللاعبين</p>
              {overview.rarityDistribution.length === 0 ? (
                <p className="text-[11px] text-slate-500">مفيش لاعبين بعد.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {overview.rarityDistribution.map((r) => (
                    <span key={r.rarity} className="text-[11px] bg-slate-950/40 border border-slate-800 rounded-lg px-3 py-1.5">
                      {rarityLabel(r.rarity)}: <span className="font-bold text-slate-100">{ar(r.count)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </AdminCard>

          <AdminCard title="آخر حركات الجنيه (آخر ٢٠)" description="موجب = كسب / سالب = صرف — من football_cash_ledger" tone="amber">
            {overview.recentCash.length === 0 ? (
              <p className="text-[11px] text-slate-500">مفيش حركات جنيه بعد.</p>
            ) : (
              <AdminTableWrap>
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="p-2">المدير</th>
                    <th className="p-2">المصدر</th>
                    <th className="p-2">المبلغ</th>
                    <th className="p-2">الوقت</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.recentCash.map((m) => (
                    <tr key={m.id} className="border-b border-slate-800/60">
                      <td className="p-2 text-slate-200">
                        {m.ownerName ?? "—"}
                        {m.ownerEmail ? <span className="text-slate-500 text-[10px] block" dir="ltr">{m.ownerEmail}</span> : null}
                      </td>
                      <td className="p-2 text-slate-300">{CASH_SOURCE_AR[m.source] ?? m.source}</td>
                      <td className={`p-2 font-mono font-bold ${m.amount >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                        {formatEgp(m.amount)}
                      </td>
                      <td className="p-2 text-slate-400" dir="ltr">{fmtDate(m.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </AdminTableWrap>
            )}
          </AdminCard>
        </>
      ) : (
        <AdminNotice tone="rose">لا توجد بيانات نظرة عامة.</AdminNotice>
      )}

      <AdminCard
        title="المسجلون في مواسم/دوريات نشطة"
        description="صف المدير الحقيقي (is_user) من جدول ترتيب المواسم النشطة"
        tone="purple"
      >
        {seasons.length === 0 ? (
          <p className="text-[11px] text-slate-500">مفيش مديرين مسجلين في مواسم نشطة حاليًا.</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="p-2">المدير</th>
                <th className="p-2">النادي</th>
                <th className="p-2">الدوري</th>
                <th className="p-2">الموسم</th>
                <th className="p-2">الجولة</th>
                <th className="p-2">لعب/ف/ت/خ</th>
                <th className="p-2">له/عليه</th>
                <th className="p-2">النقاط</th>
                <th className="p-2">قوة الفريق</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {seasons.map((s) => (
                <tr key={`${s.seasonId}-${s.userClubId ?? s.clubName}`} className="border-b border-slate-800/60">
                  <td className="p-2 text-slate-200">
                    {s.ownerName ?? "—"}
                    {s.ownerEmail ? <span className="text-slate-500 text-[10px] block" dir="ltr">{s.ownerEmail}</span> : null}
                  </td>
                  <td className="p-2 text-slate-200 font-bold">{s.clubName}</td>
                  <td className="p-2 text-slate-300">{TIER_AR[s.tier] ?? ar(s.tier)}</td>
                  <td className="p-2 text-slate-300">{ar(s.seasonNumber)}</td>
                  <td className="p-2 text-slate-300">{ar(s.matchday)}</td>
                  <td className="p-2 text-slate-300">{ar(s.played)}/{ar(s.won)}/{ar(s.drawn)}/{ar(s.lost)}</td>
                  <td className="p-2 text-slate-300">{ar(s.goalsFor)}/{ar(s.goalsAgainst)}</td>
                  <td className="p-2 font-mono font-bold text-emerald-300">{ar(s.points)}</td>
                  <td className="p-2 font-mono text-slate-300">{ar(s.baseRating)}</td>
                  <td className="p-2">
                    {s.userClubId ? (
                      <Link href={`/admin/football?club=${s.userClubId}`} className="text-blue-300 hover:text-blue-200 underline text-[11px]">
                        اللاعبون
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </AdminTableWrap>
        )}
      </AdminCard>

      <AdminCard
        title="النوادي (آخر ١٠٠)"
        description="اسم النادي، المالك، قوة الفريق، عدد اللاعبين، خزينة الجنيه، آخر ماتش، تاريخ الإنشاء — مع بحث بالاسم/الإيميل."
        tone="blue"
      >
        <form method="GET" action="/admin/football" className="flex flex-wrap gap-2 items-end mb-4">
          <label className="flex flex-col gap-1 grow min-w-[220px]">
            <span className="text-[11px] text-slate-400">بحث بالاسم / الإيميل / اسم المالك</span>
            <input
              name="q"
              type="text"
              defaultValue={q}
              placeholder="اسم النادي أو إيميل المالك..."
              className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-100"
            />
          </label>
          <button
            type="submit"
            className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-lg px-4 py-2"
          >
            بحث
          </button>
          {q ? (
            <Link href="/admin/football" className="text-slate-400 hover:text-slate-200 text-xs underline">
              مسح البحث
            </Link>
          ) : null}
        </form>

        {clubs.length === 0 ? (
          <p className="text-[11px] text-slate-500">{q ? "مفيش نتائج مطابقة للبحث." : "مفيش نوادي مسجلة بعد."}</p>
        ) : (
          <AdminTableWrap>
            <thead>
              <tr className="text-slate-400 border-b border-slate-800">
                <th className="p-2">النادي</th>
                <th className="p-2">المالك</th>
                <th className="p-2">التشكيل</th>
                <th className="p-2">قوة الفريق</th>
                <th className="p-2">اللاعبون</th>
                <th className="p-2">خزينة الجنيه</th>
                <th className="p-2">آخر ماتش</th>
                <th className="p-2">أُنشئ</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {clubs.map((c) => (
                <tr key={c.id} className="border-b border-slate-800/60">
                  <td className="p-2 font-bold text-slate-100">{c.name}</td>
                  <td className="p-2 text-slate-300">
                    {c.ownerName ?? "—"}
                    {c.ownerEmail ? <span className="text-slate-500 text-[10px] block" dir="ltr">{c.ownerEmail}</span> : null}
                  </td>
                  <td className="p-2 font-mono text-slate-400" dir="ltr">{c.formation}</td>
                  <td className="p-2 font-mono text-slate-200">{ar(c.avgOverall)}</td>
                  <td className="p-2 text-slate-300">{ar(c.playerCount)}</td>
                  <td className={`p-2 font-mono font-bold ${c.cashBalance >= 0 ? "text-emerald-300" : "text-rose-300"}`}>
                    {formatEgp(c.cashBalance)}
                  </td>
                  <td className="p-2 text-slate-400" dir="ltr">{fmtDate(c.lastMatchAt)}</td>
                  <td className="p-2 text-slate-400" dir="ltr">{fmtDate(c.createdAt)}</td>
                  <td className="p-2">
                    <Link href={`/admin/football?club=${c.id}`} className="text-blue-300 hover:text-blue-200 underline text-[11px]">
                      اللاعبون
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </AdminTableWrap>
        )}
      </AdminCard>
    </div>
  );
}
