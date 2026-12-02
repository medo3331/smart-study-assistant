"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchEvent } from "@/lib/games/football";
import PlayerAvatar from "./PlayerAvatar";

/**
 * ⚽ العرض الحي للمباراة v2 — بث مباشر بأسلوب OSM.
 *
 * بياخد أحداث المباراة من السيرفر (من football_match_play / football_league_play
 * / football_cup_play) وبيعيدها دقيقة بدقيقة على ملعب فيه ٢٢ لاعب بيتحركوا
 * بتشكيلة منطقية، الكرة بتمرّ بينهم، شريط حيازة + شوتات + زخم مشتقين
 * deterministic من الأحداث والوقت، ولحظات كبيرة (هدف باسم المسجّل، كارت
 * مظلل، صافرة النهاية). السرعة ×1/×2/×4 وزر تخطي للنتيجة النهائية.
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

type Role = "GK" | "DEF" | "MID" | "ATT";
type Slot = { n: number; x: number; y: number; role: Role };
type PitchPlayer = Slot & { side: "me" | "opp"; key: string };

/** تشكيلة ٤-٤-٢ (نسب من الملعب — اتجاه LTR: نحن نهاجم يمين) */
const MY_SLOTS: Slot[] = [
  { n: 1, x: 5, y: 50, role: "GK" },
  { n: 2, x: 22, y: 16, role: "DEF" },
  { n: 4, x: 20, y: 38, role: "DEF" },
  { n: 5, x: 20, y: 62, role: "DEF" },
  { n: 3, x: 22, y: 84, role: "DEF" },
  { n: 7, x: 44, y: 14, role: "MID" },
  { n: 6, x: 42, y: 38, role: "MID" },
  { n: 8, x: 42, y: 62, role: "MID" },
  { n: 11, x: 44, y: 86, role: "MID" },
  { n: 9, x: 66, y: 35, role: "ATT" },
  { n: 10, x: 66, y: 65, role: "ATT" },
];
/** الخصم مرآة لنا — بيهاجم شمال */
const OPP_SLOTS: Slot[] = MY_SLOTS.map((s) => ({ ...s, x: 100 - s.x }));

/** هاش deterministic صحيح — نفس روح الخوارزمية القديمة بدون random */
const hash = (n: number): number => {
  let x = Math.imul(n | 0, 2654435761);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return (x ^ (x >>> 16)) >>> 0;
};

/** استخراج اسم مسجّل الهدف من نص السيرفر: "⚽ جول! {الاسم} يسجّل لـ {النادي}" */
const scorerFromText = (text: string): string | null => {
  const m = text.match(/جول!\s*(.+?)\s+يسجّ?ل/);
  const name = m?.[1]?.trim();
  return name ? name : null;
};

/** نوع شريط الحدث — الكارت الأحمر بيتعرف من النص (السيرفر مش بيبعته كنوع) */
const eventKind = (e: MatchEvent): "goal" | "yellow" | "red" | "injury" => {
  if (e.type === "yellow") return /حمرا|أحمر/.test(e.text) ? "red" : "yellow";
  if (e.type === "goal") return "goal";
  return "injury";
};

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

  // ---- إحصاءات البث (كلها deterministic من الدقائق + الأحداث) ----

  /** حيازة الدقيقة الواحدة: قاعدة هاش + دفعة لصاحب الجول في نفس الدقيقة */
  const minutePoss = (m: number): number => {
    let p = 41 + (hash(m * 7919 + 13) % 18); // 41..58 — تمايل محايد
    const g = playEvents.find((e) => e.minute === m && e.type === "goal");
    if (g) p += g.side === "me" ? 18 : -18;
    return p;
  };

  const possession = useMemo(() => {
    if (minute <= 1) return 50;
    let sum = 0;
    for (let m = 1; m <= minute; m++) sum += minutePoss(m);
    return Math.max(22, Math.min(78, Math.round(sum / minute)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minute, playEvents]);

  const shots = useMemo(() => {
    let me = 0, opp = 0;
    for (let m = 1; m <= minute; m++) {
      const h = hash(m * 104729 + 7);
      if (h % 7 === 0) { if (h % 2 === 0) me++; else opp++; } // تسديدة من غير جول
      const g = playEvents.find((e) => e.minute === m && e.type === "goal");
      if (g) { if (g.side === "me") me++; else opp++; } // الجول تسديدة برضه
    }
    return { me, opp };
  }, [minute, playEvents]);

  const momentum = useMemo(() => {
    if (minute === 0) return 0;
    let acc = 0, wsum = 0;
    for (let m = Math.max(1, minute - 9); m <= minute; m++) {
      const w = m - (minute - 10); // وزن أكبر للأحداث الأقرب
      let v = (hash(m * 31337) % 100) / 100 - 0.5;
      for (const e of playEvents) {
        if (e.minute !== m) continue;
        v += e.side === "me" ? 0.7 : e.side === "opp" ? -0.7 : 0;
      }
      acc += v * w;
      wsum += w;
    }
    return Math.max(-1, Math.min(1, acc / wsum / 0.9));
  }, [minute, playEvents]);

  // ---- اللاعبون: تشكيلة + تمايل هاش لكل دقيقة + اندفاع هجومي ناحية المرمى ----

  const recentGoal = playEvents.find((e) => minute - e.minute <= 2 && minute - e.minute >= 0 && e.type === "goal");
  const pushMe = recentGoal?.side === "me" ? 8 : momentum > 0.18 ? 3.5 : 0;
  const pushOpp = recentGoal?.side === "opp" ? 8 : momentum < -0.18 ? 3.5 : 0;

  const pitchPlayers = useMemo<PitchPlayer[]>(() => {
    const build = (slots: Slot[], side: "me" | "opp", push: number, salt: number): PitchPlayer[] =>
      slots.map((s, i) => {
        const h = hash(minute * 131 + i * 17 + salt);
        const jx = s.role === "GK" ? 0 : ((h % 7) - 3) * 0.9;
        const jy = s.role === "GK" ? 0 : ((Math.floor(h / 16) % 9) - 4) * 0.9;
        const x = Math.min(97, Math.max(3, s.x + (side === "me" ? push : -push) + jx));
        const y = Math.min(92, Math.max(8, s.y + jy));
        return { ...s, side, x, y, key: `${side}-${s.n}` };
      });
    return [...build(MY_SLOTS, "me", pushMe, 1), ...build(OPP_SLOTS, "opp", pushOpp, 509)];
  }, [minute, pushMe, pushOpp]);

  // ---- الكرة: بتمرّ بين لاعبي الفريق اللي معاه الحيازة + عند المرمى بعد جول ----

  const ballPos = useMemo<[number, number]>(() => {
    if (minute === 0) return [50, 50];
    const g = playEvents.find((e) => minute - e.minute <= 1 && e.type === "goal");
    if (g) return g.side === "me" ? [95.5, 50] : [4.5, 50];
    const side: "me" | "opp" = hash(minute * 7919 + 13) % 100 < minutePoss(minute) ? "me" : "opp";
    const outfield = pitchPlayers.filter((p) => p.side === side && p.role !== "GK");
    const p = outfield[hash(minute * 104729 + 3) % outfield.length];
    return [p.x + (side === "me" ? 1.6 : -1.6), p.y];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minute, playEvents, pitchPlayers]);
// eslint-disable-next-line react-hooks/set-state-in-effect -- derived event: phase transition when the match clock reaches half/full time

  // ---- لحظات كبيرة ----

  const goalNow = playEvents.find((e) => e.minute === minute && e.type === "goal");
  const flashKey = goalNow ? minute : -1;
  const scorer = goalNow ? scorerFromText(goalNow.text) : null;
  const visibleEvents = playEvents.filter((e) => e.minute <= minute).slice(-5).reverse();
// eslint-disable-next-line react-hooks/set-state-in-effect -- half-time reset: intentional synchronous restart of ball/player state at the phase change

  const skip = () => setMinute(finalMinute);
  const moveMs = `${Math.round(900 / speed)}ms`;

  return (
    <div className="fb-card overflow-hidden">
      {/* شريط البث — السكوربورد */}
      <div className="fb-broadcast" dir="rtl">
        <div className="fb-broadcast-team">
          <span className="fb-crest" style={{ background: myColor }} />
          <span className="fb-broadcast-name">{myName}</span>
        </div>
        <div className="fb-broadcast-mid">
          <span className={`fb-clock ${finished ? "" : "fb-clock-live"}`}>{finished ? "FT" : `${minute}'`}</span>
          <span
            key={`${myScore}-${oppScore}`}
            className={`fb-score fb-score-live ${flashKey > -1 ? "fb-score-bump" : ""}`}
          >
            {myScore} <span className="fb-muted">–</span> {oppScore}
          </span>
        </div>
        <div className="fb-broadcast-team fb-broadcast-team-end">
          <span className="fb-broadcast-name">{oppName}</span>
          <span className="fb-crest" style={{ background: oppColor }} />
        </div>
      </div>

      {/* الملعب + المدرجات */}
      <div className="p-4">
        <div className="fb-stadium" dir="ltr">
          <div className="fb-crowd" aria-hidden="true" />
          <div className="fb-pitch fb-pitch-live aspect-[16/10]">
            {/* خطوط الملعب */}
            <div className="fb-pitch-line inset-3 rounded-md" />
            <div className="fb-pitch-line left-1/2 top-3 bottom-3 w-0" style={{ borderWidth: "0 2px" }} />
            <div className="fb-pitch-line left-1/2 top-1/2 w-16 h-16 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ borderWidth: "2px" }} />
            <div className="fb-pitch-dot left-1/2 top-1/2" />
            {/* منطقتا الجزاء + المرمى */}
            <div className="fb-pitch-line left-3 top-1/2 w-[9%] h-[34%] -translate-y-1/2" style={{ borderRadius: "0 4px 4px 0" }} />
            <div className="fb-pitch-line right-3 top-1/2 w-[9%] h-[34%] -translate-y-1/2" style={{ borderRadius: "4px 0 0 4px" }} />
            <div className="fb-goal-frame left-3 top-1/2 -translate-y-1/2" />
            <div className="fb-goal-frame right-3 top-1/2 -translate-y-1/2" />
            {/* اللاعبون (٢٢) — أفاتارات بالقميص بألوان الفريقين ورقم تحتي */}
            {pitchPlayers.map((p) => (
              <div
                key={p.key}
                className="fb-player"
                data-side={p.side}
                data-role={p.role}
                style={{ left: `${p.x}%`, top: `${p.y}%`, transitionDuration: moveMs }}
              >
                <PlayerAvatar
                  seed={`${p.side}-${p.n}-${p.side === "me" ? myName : oppName}`}
                  primary={p.side === "me" ? myColor : oppColor}
                  size={22}
                  position={p.role === "GK" ? "GK" : undefined}
                />
                <span className="fb-player-num">{p.n}</span>
              </div>
            ))}
            {/* الكرة */}
            <div className="fb-ball" style={{ left: `${ballPos[0]}%`, top: `${ballPos[1]}%`, transitionDuration: moveMs }} />
            {/* فلاش الهدف */}
            {flashKey > -1 && <div key={flashKey} className="fb-goal-flash" />}
            {/* لافتة الهدف باسم المسجّل لو موجود */}
            {flashKey > -1 && (
              <div className="fb-goal-banner" key={`b${flashKey}`} dir="rtl">
                <span className="fb-goal-banner-title">⚽ جوووول!</span>
                {scorer && <span className="fb-goal-banner-scorer">{scorer}</span>}
              </div>
            )}
            {/* صافرة النهاية */}
            {finished && (
              <div className="fb-ft-banner" dir="rtl">
                <span className="fb-ft-title">📢 صافرة النهاية</span>
                <span className="fb-ft-score">{myScore} – {oppScore}</span>
              </div>
            )}
          </div>
          <div className="fb-crowd fb-crowd-bottom" aria-hidden="true" />
        </div>
      </div>

      {/* إحصاءات البث: حيازة + شوتات + زخم */}
      <div className="fb-live-stats" dir="rtl">
        <div className="fb-stat">
          <span className="fb-stat-label">الحيازة</span>
          <span className="fb-stat-val">{possession}%</span>
          <div className="fb-poss" dir="ltr">
            <div className="fb-poss-seg" style={{ width: `${possession}%`, background: myColor }} />
            <div className="fb-poss-seg" style={{ width: `${100 - possession}%`, background: oppColor }} />
          </div>
        </div>
        <div className="fb-stat">
          <span className="fb-stat-label">التسديدات</span>
          <span className="fb-stat-val">{shots.me} – {shots.opp}</span>
          <div className="fb-stat-sub">🎯 على المرمى</div>
        </div>
        <div className="fb-stat">
          <span className="fb-stat-label">الزخم</span>
          <span className="fb-stat-val">{momentum > 0.12 ? myName : momentum < -0.12 ? oppName : "متوازن"}</span>
          <div className="fb-momentum" dir="ltr">
            <div
              className="fb-momentum-marker"
              data-side={momentum > 0.12 ? "me" : momentum < -0.12 ? "opp" : "none"}
              style={{
                left: `${50 + momentum * 45}%`,
                background: momentum > 0.12 ? myColor : momentum < -0.12 ? oppColor : "var(--fb-muted)",
              }}
            />
          </div>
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
        <ol className="fb-feed space-y-1.5 text-sm" aria-live="polite">
          {visibleEvents.map((e, i) => (
            <li
              key={`${e.minute}-${i}`}
              data-kind={eventKind(e)}
              className={`flex items-baseline gap-2 ${i === 0 ? "font-bold" : "opacity-70"}`}
            >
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
