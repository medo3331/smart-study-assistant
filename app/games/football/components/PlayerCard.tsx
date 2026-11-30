"use client";

import { ATTR_META, RARITY_META, type FootballPlayerRow, type FootballMarketRow, type Rarity } from "@/lib/games/football";
import PlayerAvatar from "./PlayerAvatar";

/**
 * بطاقة لاعب Magic Football — ستايل FUT: تدرج داكن حسب الندرة، تقييم
 * كبير فوق، سمات في شبكة، ولمعة متحركة للأسطوريين+. بتشتغل مع لاعب
 * فريق (FootballPlayerRow) أو قائمة سوق (FootballMarketRow).
 */

type CardPlayer = Pick<
  FootballPlayerRow,
  "id" | "name" | "position" | "age" | "foot" | "rarity" | "overall" | "attrs" | "potential"
> & { value?: number; salary?: number; price?: number };

const FOOT_LABEL = { right: "يمنى", left: "شمال" } as const;
/** الندرة اللي بياخد لمعة متحركة */
const SHINY: Rarity[] = ["legendary", "mythic"];

export default function PlayerCard({
  player,
  compact = false,
  clubColors,
}: {
  player: CardPlayer;
  compact?: boolean;
  /** ألوان قميص نادي صاحب الكارت — لما مش متاحة بنستخدم لون الندرة */
  clubColors?: { primary: string; secondary: string };
}) {
  const meta = RARITY_META[player.rarity as Rarity] ?? RARITY_META.common;
  const attrs = Object.entries(player.attrs ?? {})
    .filter(([k]) => ATTR_META[k])
    .sort((a, b) => b[1] - a[1])
    .slice(0, compact ? 3 : 6);

  return (
    <div
      className={`fb-fut p-3.5 ${SHINY.includes(player.rarity as Rarity) ? "fb-fut-shine" : ""}`}
      data-rarity={player.rarity}
    >
      {/* الترويسة: التقييم والمركز — هوية FUT — والأفاتار في النص */}
      <div className="flex items-start justify-between gap-2">
        <div className="text-center leading-none">
          <p className="fb-fut-ovr">{player.overall}</p>
          <p className="fb-fut-pos text-white/85 mt-1">{player.position}</p>
          <span className="fb-pill mt-1.5" style={{ background: `${meta.color}2e`, color: meta.color }}>
            {meta.label}
          </span>
        </div>
        <PlayerAvatar
          seed={player.id}
          primary={clubColors?.primary ?? meta.color}
          secondary={clubColors?.secondary}
          size={compact ? 46 : 58}
          position={player.position}
        />
        <div className="text-left">
          <p className="truncate text-sm font-black text-white max-w-[120px]">{player.name}</p>
          <p className="text-[10px] text-white/60 mt-0.5">
            {player.age} سنة · {FOOT_LABEL[player.foot]} · Pot. {player.potential}
          </p>
        </div>
      </div>

      {/* السمات */}
      <div className={`grid gap-1.5 ${compact ? "grid-cols-3" : "grid-cols-3"}`}>
        {attrs.map(([k, v]) => (
          <div key={k} className="rounded-lg bg-black/35 border border-white/10 px-1 py-1.5 text-center">
            <p className="text-[9px] font-bold text-white/55">{ATTR_META[k].short}</p>
            <p className="text-sm font-black text-white">{v}</p>
          </div>
        ))}
      </div>

      {/* السعر/القيمة */}
      {(player.price ?? player.value) != null && (
        <div className="flex items-center justify-between border-t border-white/15 pt-2 text-[11px]">
          {player.price != null ? (
            <span className="font-black fb-gold">🪙 {player.price.toLocaleString("en")}</span>
          ) : (
            <span className="text-white/70">القيمة: 🪙 {player.value?.toLocaleString("en")}</span>
          )}
          {player.salary != null && <span className="text-white/50">راتب {player.salary}/ماتش</span>}
        </div>
      )}
    </div>
  );
}
