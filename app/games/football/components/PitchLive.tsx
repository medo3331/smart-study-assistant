"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchEvent } from "@/lib/games/football";

/**
 * ⚽ العرض الحي للمباراة — قلب إحساس "لعبة" في Match Engine.
 *
 * بياخد أحداث المباراة من السيرفر (من football_match_play / football_league_play
 * / football_cup_play) وبيعيدها دقيقة بدقيقة على ملعب: السكوربورد بيعد،
 * الكرة بتتحرك بين المناطق، الهدف بيفلّش، وشريط الأحداث بيتحدث تحت.
 * السرعة ×1/×2/×4 وزر تخطي للنتيجة النهائية.
 */

type PitchLiveProps = {
  events: MatchEvent[];
  myGoals: number;
  oppGoals: number;
  myName: string;
  oppName: string;
  myColor?: string;
  oppColor?: string;
  /** بعد وصول الصافرة */
  onDone?: () => void;
};

/** نقاط مناطق الكرة (نسب من الملعب — اتجاه LTR: نحن نهاجم يمين) */
const ZONES: [number, number][] = [
  [12, 30], [12, 70], [28, 22], [28, 50], [28, 78],
  [44, 35], [44, 65], [50, 50], [58, 28], [58, 72],
  [72, 40], [72, 60], [84, 25], [84, 50], [84, 75], [92, 50],
];

export default function PitchLive({
  events, myGoals, oppGoals, myName, oppName, myColor = "#f5c518", oppColor = "#94a3b8", onDone,
}: PitchLiveProps) {
  const [minute, setMinute] = useState(0);
  const [speed, setSpeed] = useState(1);
  const doneRef = useRef(false);

  const finalMinute = 90;
  // الأحداث بدون صافرة النهاية — الصافرة بنضيفها نحن عند الدقيقة 90
  const playEvents = useMemo(() => events.filter((e) => e.type !== "fulltime"), [events]);
  const finished = minute >= finalMinute;

  // عدّاد الدقائق
  useEffect(() => {
    if (finished) return;
    const id = window.setInterval(() => setMinute((m) => Math.min(finalMinute, m + 1)), 180 / speed);
    return () => window.clearInterval(id);
  }, [finished, speed]);

  // إشعار الانتهاء مرة واحدة
  useEffect(() => {
    if (finished && !doneRef.current) { doneRef.current = true; onDone?.(); }
  }, [finished, onDone]);

  const goalEvents = playEvents.filter((e) => e.type === "goal");
  const goalsBy = (side: "me" | "opp") => goalEvents.filter((e) => e.side === side && e.minute <= minute).length;
  const myScore = finished ? myGoals : goalsBy("me");
  const oppScore = finished ? oppGoals : goalsBy("opp");

  // الكرة: موضع شبه عشوائي ثابت لكل دقيقة (deterministic) + موجة نحو المرمى عند هدف
  const ballPos = useMemo(() => {
    if (minute === 0) return [50, 50] as const;
    const h = (minute * 2654435761) % 997;
    const [x, y] = ZONES[h % ZONES.length];
    // بعد هدف/تسديدة بنتوجّه لمرمى الخصم
    const recent = playEvents.find((e) => minute - e.minute <= 1 && (e.type === "goal"));
    if (recent) return recent.side === "me" ? [96, 50] : [4, 50] as const;
    return [x, y] as const;
  }, [minute, playEvents]);

  const flashKey = goalEvents.filter((e) => e.minute === minute).length > 0 ? minute : -1;
  const visibleEvents = playEvents.filter((e) => e.minute <= minute).slice(-5).reverse();
  const lastEvent = visibleEvents[0];

  const skip = () => setMinute(finalMinute);

  return (
    <div className="fb-card overflow-hidden">
      {/* السكوربورد */}
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/10 bg-black/30">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-3 h-3 rounded-full shrink-0" style={{ background: myColor }} />
          <span className="truncate font-extrabold">{myName}</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="fb-clock text-xs">{finished ? "FT" : `${minute}'`}</span>
          <span className="fb-score text-3xl text-white">
            {myScore} <span className="fb-muted text-xl">–</span> {oppScore}
          </span>
        </div>
        <div className="flex items-center gap-2 min-w-0 justify-end">
          <span className="truncate font-extrabold">{oppName}</span>
          <span className="w-3 h-3 rounded-full shrink-0" style={{ background: oppColor }} />
        </div>
      </div>

      {/* الملعب */}
      <div className="p-4">
        <div className="fb-pitch aspect-[16/10]" dir="ltr">
          {/* خطوط الملعب */}
          <div className="fb-pitch-line inset-3 rounded-md" />
          <div className="fb-pitch-line left-1/2 top-3 bottom-3 w-0" style={{ borderWidth: "0 2px" }} />
          <div className="fb-pitch-line left-1/2 top-1/2 w-16 h-16 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ borderWidth: "2px" }} />
          {/* منطقتا الجزاء */}
          <div className="fb-pitch-line left-3 top-1/2 w-[9%] h-[34%] -translate-y-1/2" style={{ borderRadius: "0 4px 4px 0" }} />
          <div className="fb-pitch-line right-3 top-1/2 w-[9%] h-[34%] -translate-y-1/2" style={{ borderRadius: "4px 0 0 4px" }} />
          {/* الكرة */}
          <div className="fb-ball" style={{ left: `${ballPos[0]}%`, top: `${ballPos[1]}%` }} />
          {/* فلاش الهدف */}
          {flashKey > -1 && <div key={flashKey} className="fb-goal-flash" />}
          {/* لافتة الهدف */}
          {flashKey > -1 && lastEvent?.type === "goal" && (
            <div className="absolute inset-x-0 top-[38%] text-center z-30 pointer-events-none">
              <span className="inline-block rounded-xl bg-black/75 px-6 py-2 text-2xl font-black fb-gold" style={{ border: "1px solid rgba(245,197,24,0.6)" }} dir="rtl">
                ⚽ جوووول!
              </span>
            </div>
          )}
        </div>
      </div>

      {/* شريط الأحداث + التحكم */}
      <div className="px-5 pb-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="fb-chip" data-active={speed === 1} onClick={() => setSpeed(1)}>×1</span>
          <span className="fb-chip" data-active={speed === 2} onClick={() => setSpeed(2)}>×2</span>
          <span className="fb-chip" data-active={speed === 4} onClick={() => setSpeed(4)}>×4</span>
          {!finished && (
            <button onClick={skip} className="fb-btn fb-btn-ghost text-xs ms-auto">⏭️ تخطي للنتيجة</button>
          )}
          {finished && <span className="fb-pill ms-auto" style={{ background: "rgba(245,197,24,0.15)", color: "var(--fb-gold)" }}>انتهت المباراة</span>}
        </div>
        <ol className="space-y-1.5 text-sm" aria-live="polite">
          {visibleEvents.map((e, i) => (
            <li key={`${e.minute}-${i}`} className={`flex items-baseline gap-2 ${i === 0 ? "font-bold" : "opacity-70"}`}>
              <span className="w-9 shrink-0 text-end fb-clock text-[10px]">{e.minute}&apos;</span>
              <span className="text-white/90">{e.text}</span>
            </li>
          ))}
          {visibleEvents.length === 0 && <li className="fb-muted text-xs">صافرة البداية — المباراة بتبدأ الآن…</li>}
        </ol>
      </div>
    </div>
  );
}
