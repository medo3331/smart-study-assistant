"use client";

import { ATTR_META, RARITY_META, type FootballPlayerRow, type FootballMarketRow, type Rarity } from "@/lib/games/football";

/**
 * بطاقة لاعب Magic Football — الندرة ليها لون، والسمات تظهر في شبكة.
 * بتشتغل مع لاعب فريق (FootballPlayerRow) أو قائمة سوق (FootballMarketRow).
 */

type CardPlayer = Pick<
  FootballPlayerRow,
  "name" | "position" | "age" | "foot" | "rarity" | "overall" | "attrs" | "potential"
> & { value?: number; salary?: number; price?: number };

const FOOT_LABEL = { right: "يمنى", left: "شمال" } as const;

export default function PlayerCard({ player, compact = false }: { player: CardPlayer; compact?: boolean }) {
  const meta = RARITY_META[player.rarity as Rarity] ?? RARITY_META.common;
  const attrs = Object.entries(player.attrs ?? {})
    .filter(([k]) => ATTR_META[k])
    .sort((a, b) => b[1] - a[1])
    .slice(0, compact ? 3 : 7);

  return (
    <div
      className="sheet-card flex flex-col gap-2 p-3"
      style={{ borderColor: meta.color, boxShadow: `inset 0 0 0 1px ${meta.color}33` }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-md px-2 py-0.5 text-xs font-extrabold" style={{ background: `${meta.color}1f`, color: meta.color }}>
          {player.position} · {player.overall}
        </span>
        <span className="text-[11px] font-bold" style={{ color: meta.color }}>{meta.label}</span>
      </div>
      <div>
        <p className="truncate text-sm font-extrabold text-ink">{player.name}</p>
        <p className="text-[11px] text-ink-soft">
          {player.age} سنة · {FOOT_LABEL[player.foot]} · Pot. {player.potential}
        </p>
      </div>
      <div className={`grid gap-1 ${compact ? "grid-cols-3" : "grid-cols-4"}`}>
        {attrs.map(([k, v]) => (
          <div key={k} className="rounded-lg bg-paper-2 px-1.5 py-1 text-center">
            <p className="text-[10px] text-ink-soft">{ATTR_META[k].short}</p>
            <p className="text-sm font-extrabold text-ink">{v}</p>
          </div>
        ))}
      </div>
      {(player.price ?? player.value) != null && (
        <div className="flex items-center justify-between border-t border-rule/60 pt-1.5 text-xs">
          {player.price != null ? (
            <span className="font-bold text-marker">🪙 {player.price.toLocaleString("en")}</span>
          ) : (
            <span className="text-ink-soft">القيمة: 🪙 {player.value?.toLocaleString("en")}</span>
          )}
          {player.salary != null && <span className="text-ink-soft">راتب {player.salary}/ماتش</span>}
        </div>
      )}
    </div>
  );
}
