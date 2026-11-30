import type { FootballClubDetail } from "@/lib/admin/football";
import { AdminCard, AdminNotice, AdminTableWrap } from "@/components/admin/ui";
import { formatEgp, toArabicDigits } from "@/lib/games/football-cash";

/**
 * ⚽ كارت لاعبي نادٍ محدد — server component قراءة فقط.
 * بطاقات البيانات كاملة: المركز/الندرة/Overall/Potential/القيمة/الراحة/المعنويات/الفورمة.
 */

/** أرقام منسقة بالعربي */
function ar(n: number): string {
  return toArabicDigits(String(n));
}

const RARITY_AR: Record<string, string> = {
  common: "عادي",
  uncommon: "غير شائع",
  rare: "نادر",
  epic: "ملحمي",
  legendary: "أسطوري",
  mythic: "خرافي",
};

const POSITION_AR: Record<string, string> = {
  GK: "حارس",
  CB: "قلب دفاع",
  LB: "ظهير أيسر",
  RB: "ظهير أيمن",
  DM: "وسط مدافع",
  CM: "وسط",
  AM: "وسط هجومي",
  LM: "جناح أيسر",
  RM: "جناح أيمن",
  LW: "جناح أيسر",
  RW: "جناح أيمن",
  ST: "مهاجم",
};

const RARITY_TONE: Record<string, string> = {
  common: "bg-slate-800 text-slate-300",
  uncommon: "bg-emerald-500/10 text-emerald-300",
  rare: "bg-blue-500/10 text-blue-300",
  epic: "bg-purple-500/10 text-purple-300",
  legendary: "bg-amber-500/10 text-amber-300",
  mythic: "bg-rose-500/10 text-rose-300",
};

export function rarityLabel(rarity: string): string {
  return RARITY_AR[rarity] ?? rarity;
}

export function positionLabel(position: string): string {
  return POSITION_AR[position] ?? position;
}

export default function ClubPlayersSection({ club }: { club: FootballClubDetail }) {
  return (
    <AdminCard
      title={`لاعبو نادي «${club.name}» (${club.shortName})`}
      description={`المالك: ${club.ownerName ?? "—"}${club.ownerEmail ? ` · ${club.ownerEmail}` : ""} · التشكيل: ${club.formation} · الملعب: ${club.stadiumName}${club.motto ? ` · «${club.motto}»` : ""}`}
      tone="purple"
    >
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-3">
          <p className="text-[11px] text-slate-400">خزينة الجنيه</p>
          <p className="text-lg font-bold text-emerald-300">{formatEgp(club.cashBalance)}</p>
        </div>
        <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-3">
          <p className="text-[11px] text-slate-400">عدد اللاعبين</p>
          <p className="text-lg font-bold text-slate-200">{ar(club.players.length)}</p>
        </div>
        <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-3">
          <p className="text-[11px] text-slate-400">خبرة المدير (XP)</p>
          <p className="text-lg font-bold text-slate-200">{ar(club.managerXp)}</p>
        </div>
        <div className="bg-slate-950/40 border border-slate-800 rounded-xl p-3">
          <p className="text-[11px] text-slate-400">الأساسيون (squad_slot)</p>
          <p className="text-lg font-bold text-slate-200">{ar(club.players.filter((p) => p.squadSlot).length)}</p>
        </div>
      </div>

      {club.players.length === 0 ? (
        <AdminNotice tone="amber">النادي مفيهوش لاعبين.</AdminNotice>
      ) : (
        <AdminTableWrap>
          <thead>
            <tr className="text-slate-400 border-b border-slate-800">
              <th className="p-2">الاسم</th>
              <th className="p-2">المركز</th>
              <th className="p-2">الندرة</th>
              <th className="p-2">OVR</th>
              <th className="p-2">POT</th>
              <th className="p-2">العمر</th>
              <th className="p-2">القدم</th>
              <th className="p-2">القيمة</th>
              <th className="p-2">الراتب</th>
              <th className="p-2">المكان</th>
              <th className="p-2">الراحة</th>
              <th className="p-2">المعنويات</th>
              <th className="p-2">الفورمة</th>
              <th className="p-2">السمات</th>
            </tr>
          </thead>
          <tbody>
            {club.players.map((p) => (
              <tr key={p.id} className="border-b border-slate-800/60">
                <td className="p-2 font-bold text-slate-100">{p.name}</td>
                <td className="p-2 text-slate-300">{positionLabel(p.position)}</td>
                <td className="p-2">
                  <span className={`text-[10px] px-2 py-0.5 rounded ${RARITY_TONE[p.rarity] ?? "bg-slate-800 text-slate-300"}`}>
                    {rarityLabel(p.rarity)}
                  </span>
                </td>
                <td className="p-2 font-mono text-slate-100">{ar(p.overall)}</td>
                <td className="p-2 font-mono text-slate-300">{ar(p.potential)}</td>
                <td className="p-2 text-slate-300">{ar(p.age)}</td>
                <td className="p-2 text-slate-300">{p.foot === "left" ? "يسرى" : "يمنى"}</td>
                <td className="p-2 text-emerald-300">{formatEgp(p.valueEgp)}</td>
                <td className="p-2 text-slate-400">{ar(p.salary)} 🪙</td>
                <td className="p-2 font-mono text-[10px] text-slate-400" dir="ltr">
                  {p.squadSlot ?? "—"}
                </td>
                <td className="p-2 text-slate-300">{ar(p.fatigue)}</td>
                <td className="p-2 text-slate-300">{ar(p.morale)}</td>
                <td className="p-2 text-slate-300">{ar(p.form)}</td>
                <td className="p-2 font-mono text-[10px] text-slate-500" dir="ltr">
                  {Object.entries(p.attrs)
                    .map(([k, v]) => `${k}:${v}`)
                    .join(" ")}
                </td>
              </tr>
            ))}
          </tbody>
        </AdminTableWrap>
      )}
    </AdminCard>
  );
}
