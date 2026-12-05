"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { FootballShell } from "@/app/games/football/components/FootballShell";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import type { FootballClubRow } from "@/lib/games/football";
import {
  type PenaltyDuelAnswerResult,
  type PenaltyDuelFriend,
  type PenaltyDuelOpenRow,
  PENALTY_DUEL_SHOTS,
  duelOutcomeText,
} from "@/lib/games/football-duel";

/**
 * ⚽ Magic Penalty — لعبة ركلات الجزاء المهارية (Phase 2 من Football Universe).
 *
 * مش مجرد زرار تسديد — إحساس ضربة جزاء حقيقي:
 *   - التسديد: صوّب بالـ crosshair → دوس واستنى شريط القوة (بيتأرجح) →
 *     اسحب جانبيًا أثناء الشحن للمنحنى (spin) → سيب.
 *   - الحارس: النيّة بتتحسب من تاريخ تسديداتك (لو بتسدد نفس الجهة، الحارس
 *     بيقريها)، والقوة العالية في الزاوية القصوى هي اللي بتغلب الحارس —
 *     بس بتهدد تعدي المرمى.
 *   - وضع الحارس: AI بيجري Run-up وبيدي hint (lean) موثوق ٨٠٪ — تختار
 *     نقطة الاندفاع باللمس قبل الضربة.
 *
 * الأوضاع: Shootout (٥ جولات + موت مفاجئ) · موت مفاجئ · وضع الحارس ·
 * تحدي يومي (حارس نخبة).
 *
 * الفيزياء بخطوة زمنية ثابتة ٦٠Hz زي Magicly Run. النتيجة بتتسجل مرة
 * واحدة عبر arcade_submit_score('football_penalty') — السيرفر بيحسب
 * الـ XP والكوينز (db/138 مدّد قيد الألعاب).
 */

type Mode = "shootout" | "sudden" | "keeper" | "daily" | "duel";

/** أوضاع الخمس تسديدات ضد الحارس — التحدي اليومي ووضع رد التحدي بنفس القواعد */
function isFiveShotMode(m: Mode): boolean {
  return m === "daily" || m === "duel";
}

type SubmitResult = { xp: number; level: number; best: number; is_record: boolean; coins: number; achievements: string[]; message: string };

const W = 480;
const H = 640;
const STEP_MS = 1000 / 60;

// المرمى على الشاشة
const GOAL_L = 95, GOAL_R = 385, GOAL_T = 130, GROUND_Y = 425;
const CX = (GOAL_L + GOAL_R) / 2;

// نقطة الجزاء (منظر من خلف المسدد)
const BALL_X = 240, BALL_Y = 575;

const MODES: { id: Mode; emoji: string; title: string; desc: string }[] = [
  { id: "shootout", emoji: "⚔️", title: "Shootout", desc: "٥ تسديدات وتصدّي — والموت المفاجئ لو اتكسبتوا" },
  { id: "sudden", emoji: "💀", title: "موت مفاجئ", desc: "ضربة واحدة بتفرق — أول غلطة بتخلص" },
  { id: "keeper", emoji: "🧤", title: "وضع الحارس", desc: "١٠ تسديدات عليك — اصمد قدر ما تقدر" },
  { id: "daily", emoji: "🌟", title: "تحدي يومي", desc: "٥ تسديدات ضد حارس نخبة — ٣ أهداف للفوز" },
];

type Phase =
  | "aim"        // بنصوب
  | "fly"        // الكرة في الهوا (بنسدد)
  | "ai_runup"   // AI بيجري — إحنا حارس بنتحرك
  | "ai_fly"     // AI سدد — الاندفاع جاري
  | "flash";     // عرض نتيجة الضربة قبل الخطوة الجاية

type NextAction = "aim" | "ai_runup" | "end";

type Ball = {
  t: number;          // 0..1
  tf: number;         // مدة الطيران ms
  fromX: number; fromY: number;
  toX: number; toY: number;    // الهدف الفعلي (بعد الخطأ)
  aimedX: number; aimedY: number; // الهدف الأصلي (للعرض)
  spin: number;
  arcH: number;
  power: number;
  live: boolean;
};

type Keeper = {
  diveT: number;      // 0..1 خلال الاندفاع
  diving: boolean;
  startX: number; startY: number;
  handX: number; handY: number;
  reach: number;
};

type Engine = {
  mode: Mode;
  phase: Phase;
  flashT: number;
  msg: string;

  // التسديد
  aimX: number; aimY: number;
  charging: boolean;
  chargeT: number;
  pressX: number;
  spin: number;

  // الحارس (AI أو إحنا)
  keeper: Keeper;
  aiKeeperGuessSide: number;

  // اللعب
  round: number;
  maxRounds: number;
  myGoals: number; aiGoals: number;
  myLastSide: number;       // تاريخ التسديد لقراءة الحارس
  mySideStreak: number;

  // وضع الحارس / التصدّي
  aiPlanX: number; aiPlanY: number;
  aiTellShown: boolean; aiTellSide: number; aiTellAccurate: boolean;
  runupT: number;
  committed: boolean; commitX: number; commitY: number;
  aiShots: number; saves: number;

  ball: Ball;
  trail: { x: number; y: number; a: number }[];
  score: number;
  over: boolean;
  finalWon: boolean;
  nextAction: NextAction;
  aiPlanned: boolean;
};

function newEngine(mode: Mode): Engine {
  return {
    mode, phase: mode === "keeper" ? "ai_runup" : "aim",
    flashT: 0, msg: "",
    aimX: CX, aimY: 260, charging: false, chargeT: 0, pressX: 0, spin: 0,
    keeper: { diveT: 0, diving: false, startX: CX, startY: 355, handX: CX, handY: 355, reach: 46 },
    aiKeeperGuessSide: 0,
    round: 1, maxRounds: 5, myGoals: 0, aiGoals: 0, myLastSide: 0, mySideStreak: 0,
    aiPlanX: 0, aiPlanY: 0, aiTellShown: false, aiTellSide: 0, aiTellAccurate: false,
    runupT: 0, committed: false, commitX: 0, commitY: 0, aiShots: 0, saves: 0,
    ball: { t: 0, tf: 500, fromX: BALL_X, fromY: BALL_Y, toX: CX, toY: 260, aimedX: CX, aimedY: 260, spin: 0, arcH: 40, power: 60, live: false },
    trail: [], score: 0, over: false, finalWon: false, nextAction: "aim", aiPlanned: false,
  };
}

/** موجة مثلثية 0→100→0 لدورة الشحن */
function chargePower(t: number): number {
  const x = t % 2;
  return Math.round((x < 1 ? x : 2 - x) * 100);
}

export default function MagicPenaltyPage() {
  const { supabase, session } = useAuthUser();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [screen, setScreen] = useState<"menu" | "play" | "over">("menu");
  const [mode, setMode] = useState<Mode>("shootout");
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [note, setNote] = useState("");
  const [clubColors, setClubColors] = useState<{ c1: string; c2: string }>({ c1: "#7c3aed", c2: "#f59e0b" });
  const submitted = useRef(false);

  // Penalty vs Friend — تبويبات + حالة التحديات (db/145)
  const [tab, setTab] = useState<"game" | "duels">("game");
  const [duelChallenge, setDuelChallenge] = useState<PenaltyDuelOpenRow | null>(null);
  const [duelResult, setDuelResult] = useState<PenaltyDuelAnswerResult | null>(null);
  const [finalGoals, setFinalGoals] = useState(0);
  const [friends, setFriends] = useState<PenaltyDuelFriend[]>([]);
  const [friendTarget, setFriendTarget] = useState("");
  const [publishedId, setPublishedId] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const eng = useRef<Engine>(newEngine("shootout"));

  // ألوان قميص الحارس من ناديك — Football Universe مربوطة ببعضها
  useEffect(() => {
    if (!supabase || session.status !== "ready") return;
    void supabase.from("football_clubs").select("primary_color,secondary_color").maybeSingle()
      .then(({ data }) => {
        if (data) setClubColors({ c1: (data as Pick<FootballClubRow, "primary_color">).primary_color, c2: (data as Pick<FootballClubRow, "secondary_color">).secondary_color });
      });
  }, [supabase, session.status]);

  const start = useCallback((m: Mode) => {
    eng.current = newEngine(m);
    submitted.current = false;
    setResult(null);
    setMode(m);
    setScreen("play");
  }, []);

  // ------------------------------ Penalty vs Friend ------------------------------
  // الأصدقاء للتحدي الموجّه — من نظام الأصدقاء (db/100: list_community_friends)
  useEffect(() => {
    if (screen !== "over" || mode !== "shootout" || !supabase || session.status !== "ready") return;
    void supabase.rpc("list_community_friends").then(({ data }) => {
      setFriends((Array.isArray(data) ? data : []) as PenaltyDuelFriend[]);
    });
  }, [screen, mode, supabase, session.status]);

  // نشر التحدي — نتيجتك من Shootout ضد الحارس بتتسلم للسيرفر (سقف ٣ مفتوحة)
  const publishChallenge = useCallback(async () => {
    if (!supabase || publishing) return;
    setPublishing(true);
    const { data, error } = await supabase.rpc("football_penalty_challenge_create", {
      p_goals: finalGoals, p_challenged: friendTarget || null,
    });
    setPublishing(false);
    if (error) setNote(error.message);
    else {
      setPublishedId((Array.isArray(data) ? data[0] : data)?.id ?? null);
      setNote("");
    }
  }, [supabase, finalGoals, friendTarget, publishing]);

  // قبول تحدٍّ: نفس اللعبة في وضع رد — ٥ تسديدات ونتيجتك تحسم عبر السيرفر
  const acceptChallenge = useCallback((row: PenaltyDuelOpenRow) => {
    setDuelChallenge(row);
    setDuelResult(null);
    start("duel");
  }, [start]);

  const backToDuels = useCallback(() => {
    setDuelChallenge(null);
    setDuelResult(null);
    setPublishedId(null);
    setScreen("menu");
    setTab("duels");
  }, []);

  // ------------------------------ تسجيل النتيجة ------------------------------
  const finish = useCallback(async (score: number, won: boolean) => {
    if (submitted.current) return;
    submitted.current = true;
    setScreen("over");
    const myGoals = eng.current.myGoals;
    setFinalGoals(myGoals);
    if (!supabase || session.status !== "ready") return;

    // وضع رد التحدي: نتيجتك بتتسلم للسيرفر وهو بيحسم الفائز — من غير تسجيل آركيد
    if (mode === "duel" && duelChallenge) {
      const { data, error } = await supabase.rpc("football_penalty_challenge_answer", {
        p_challenge_id: duelChallenge.id, p_goals: myGoals,
      });
      if (error) setNote(error.message);
      else setDuelResult((Array.isArray(data) ? data[0] : data) as PenaltyDuelAnswerResult);
      return;
    }

    const { data, error } = await supabase.rpc("arcade_submit_score", {
      p_game: "football_penalty", p_score: score, p_won: won,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error) setNote(error.message);
    else if (row) setResult(row as SubmitResult);
  }, [supabase, session.status, mode, duelChallenge]);

  // ------------------------------ منطق الضربة ------------------------------
  function resolveMyShot(e: Engine) {
    const b = e.ball;
    const p = b.power;
    // دقة الشحن: sweet spot ٥٥–٨٥ — بره السويت سبوت بيولّد خطأ
    const sweet = p < 55 ? (55 - p) * 1.1 : p > 85 ? (p - 85) * 2.4 : 0;
    const err = (Math.random() * 2 - 1) * sweet;
    const errY = (Math.random() * 2 - 1) * sweet * 0.6;
    // قوة مبالغ فيها → الكرة بتعلى فوق العارضة
    const lift = p > 92 ? (p - 92) * 9 + Math.random() * 12 : 0;

    const aimedX = e.aimX, aimedY = e.aimY;
    b.aimedX = aimedX; b.aimedY = aimedY;
    b.toX = Math.max(GOAL_L - 70, Math.min(GOAL_R + 70, aimedX + err + b.spin * 55 * (p / 100)));
    b.toY = Math.max(GOAL_T - lift - 40, Math.min(GROUND_Y - 8, aimedY + errY));

    // الحارس بيقرا تاريخك: تكرار نفس الجهة بيزود احتمال التخمين
    const side = Math.sign(aimedX - CX);
    let guess = Math.random() < (isFiveShotMode(e.mode) ? 0.55 : 0.42);
    if (side !== 0 && side === e.myLastSide) guess = Math.random() < 0.62;
    if (side === 0) guess = Math.random() < 0.25; // النص صعب يتخم
    e.myLastSide = side;
    e.aiKeeperGuessSide = guess ? (side === 0 ? 0 : side) : (side === 0 ? (Math.random() < 0.5 ? -1 : 1) : -side);

    // نقطة الاندفاع: الجهة المتخمّنة بارتفاع شبه عشوائي
    const kx = e.aiKeeperGuessSide === 0 ? CX : CX + e.aiKeeperGuessSide * 115;
    const ky = 355 - Math.random() * 90;
    e.keeper = { diveT: 0, diving: true, startX: CX, startY: 355, handX: kx, handY: ky, reach: 44 };
    b.live = true;
    b.t = 0;
    b.tf = Math.max(340, 760 - p * 4);
    e.phase = "fly";
  }

  function resolveFlight(e: Engine, mine: boolean) {
    const b = e.ball;
    const k = e.keeper;
    const outWide = b.toX < GOAL_L + 6 || b.toX > GOAL_R - 6;
    const overBar = b.toY < GOAL_T + 6;
    const dist = Math.hypot(b.toX - k.handX, b.toY - k.handY);
    const reach = mine ? k.reach * (1 - (b.power - 50) / 260) : k.reach;
    const saved = !outWide && !overBar && dist < reach;

    if (mine) {
      if (outWide || overBar) {
        e.msg = overBar ? "فوق العارضة! 😱" : "خارج المرمى! 😖";
        if (isFiveShotMode(e.mode)) return settleDaily(e);
        if (e.mode === "sudden") { e.over = true; return finishRound(e, false); }
        // الشوت آوت: تسديدنا خلص — دور التصدّي (AI يسدد وإحنا ننط)
        return startSavePhase(e);
      }
      if (saved) {
        e.msg = "الحارس تصدّى! 🧤";
        if (isFiveShotMode(e.mode)) return settleDaily(e);
        if (e.mode === "sudden") { e.over = true; return finishRound(e, false); }
        return startSavePhase(e);
      }
      e.myGoals++;
      e.score += 100;
      e.msg = "جول! ⚽";
      if (isFiveShotMode(e.mode)) return settleDaily(e);
      return startSavePhase(e);
    } else {
      // ضربة AI — إحنا حارس
      e.aiShots++;
      if (outWide || overBar) {
        e.msg = "طلعت بره! 😅";
        return e.mode === "keeper" ? settleKeeper(e) : settlePair(e);
      }
      if (saved) {
        e.saves++;
        e.score += 80;
        e.msg = "تصدي خارق! 🧤";
        return e.mode === "keeper" ? settleKeeper(e) : settlePair(e);
      }
      e.aiGoals++;
      e.msg = "دخلت الشباك 😔";
      return e.mode === "keeper" ? settleKeeper(e) : settlePair(e);
    }
  }

  /** بعد تسديدنا في الشوت آوت — مرحلة التصدّي */
  function startSavePhase(e: Engine) {
    resetForRound(e);
    e.phase = "ai_runup"; // planAiShot بتحصل في الستيب
  }

  /** وضع الحارس: استمرار أو نهاية (٤ أهداف اتحرقت أو ١٠ ضربات خلصت) */
  function settleKeeper(e: Engine) {
    const conceded = e.aiShots - e.saves;
    if (e.aiShots >= 10) {
      e.over = true;
      e.score = e.saves * 80 + (e.saves >= 8 ? 160 : 0);
      return finishRound(e, conceded <= 3);
    }
    if (conceded >= 4) {
      e.over = true;
      return finishRound(e, false);
    }
    e.round = e.aiShots + 1;
    e.nextAction = "ai_runup";
    e.phase = "flash"; e.flashT = 900;
  }

  /** الشوت آوت/الموت المفاجئ: نتيجة الزوج (تسديدنا + تصدينا) بتحدد */
  function settlePair(e: Engine) {
    const decided = e.myGoals !== e.aiGoals;
    const roundsDone = e.mode === "sudden" || e.round >= e.maxRounds;
    if (roundsDone && decided) {
      e.over = true;
      return finishRound(e, e.myGoals > e.aiGoals);
    }
    if (e.mode === "sudden" || (roundsDone && !decided)) {
      // موت مفاجئ: أزواج إضافية لحد الفصل
      if (e.mode !== "sudden") e.maxRounds++;
      e.round++;
      e.nextAction = "aim";
      e.phase = "flash"; e.flashT = 900;
      return;
    }
    e.round++;
    e.nextAction = "aim";
    e.phase = "flash"; e.flashT = 900;
  }

  /** التحدي اليومي: ٥ تسديدات — ٣ أهداف للفوز */
  function settleDaily(e: Engine) {
    if (e.round >= 5) {
      e.over = true;
      return finishRound(e, e.myGoals >= 3);
    }
    e.round++;
    e.nextAction = "aim";
    e.phase = "flash"; e.flashT = 900;
  }

  function finishRound(e: Engine, won: boolean) {
    if (e.mode === "keeper") e.score = e.saves * 80 + (e.saves >= 8 ? 160 : 0);
    e.finalWon = won;
    e.nextAction = "end";
    e.msg = won ? "كسبت! 🏆" : "خسرت الجولة 💔";
    e.phase = "flash";
    e.flashT = 1400;
  }

  function resetForRound(e: Engine) {
    e.ball = { t: 0, tf: 500, fromX: BALL_X, fromY: BALL_Y, toX: CX, toY: 260, aimedX: CX, aimedY: 260, spin: 0, arcH: 40, power: 60, live: false };
    e.trail = [];
    e.keeper = { diveT: 0, diving: false, startX: CX, startY: 355, handX: CX, handY: 355, reach: 46 };
    e.charging = false;
    e.chargeT = 0;
    e.spin = 0;
    e.committed = false;
    e.runupT = 0;
    e.aiPlanned = false;
  }

  /** بداية Run-up بتاع AI — التخطيط + الـ hint */
  function planAiShot(e: Engine) {
    const elite = e.mode === "daily";
    // AI بيستهدف زوايا أحسن: بعيد عن النص
    const wide = 95 + Math.random() * 45;
    const side = Math.random() < 0.5 ? -1 : 1;
    e.aiPlanX = CX + side * wide;
    e.aiPlanY = 190 + Math.random() * 200; // من تحت للعارضة
    // الـ hint: ظاهر ٨٠٪ ودقيق ٨٠٪
    e.aiTellShown = Math.random() < 0.8;
    e.aiTellAccurate = Math.random() < (elite ? 0.7 : 0.8);
    e.aiTellSide = e.aiTellAccurate ? side : -side;
    e.runupT = 0;
    e.committed = false;
    e.aiPlanned = true;
  }

  // ------------------------------ حلقة اللعبة ------------------------------
  useEffect(() => {
    if (screen !== "play" || tab !== "game") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let ended = false;

    const step = (dt: number) => {
      const e = eng.current;

      // فلاش نتيجة الضربة → الخطوة الجاية (عن طريق nextAction)
      if (e.phase === "flash") {
        e.flashT -= dt;
        if (e.flashT <= 0) {
          if (e.over) {
            if (!ended) {
              ended = true;
              void finish(e.score, e.finalWon);
            }
          } else if (e.nextAction === "ai_runup") {
            resetForRound(e);
            e.phase = "ai_runup";
          } else {
            resetForRound(e);
            e.phase = "aim";
          }
        }
      }

      // تخطيط ضربة AI أول ما نوصل لمرحلة الـ Run-up
      if (e.phase === "ai_runup" && !e.aiPlanned) {
        planAiShot(e);
      }

      if (e.phase === "aim" && e.charging) {
        e.chargeT += dt / 650;
      }

      // طيران كرتنا
      if (e.phase === "fly" && e.ball.live) {
        e.ball.t += dt / e.ball.tf;
        if (e.ball.t >= 1) {
          e.ball.t = 1;
          resolveFlight(e, true);
        }
      }

      // Run-up بتاع AI
      if (e.phase === "ai_runup") {
        e.runupT += dt;
        if (e.runupT > 1600) {
          // AI سدّد واللاعب معملش commit → اندفاع تلقائي نص المرمى
          e.committed = true;
          e.commitX = CX + (Math.random() * 2 - 1) * 120;
          e.commitY = 355;
          startAiFlight(e);
        }
      }

      // طيران كورة AI
      if (e.phase === "ai_fly" && e.ball.live) {
        e.ball.t += dt / e.ball.tf;
        if (e.ball.t >= 1) {
          e.ball.t = 1;
          resolveFlight(e, false);
        }
      }

      // أثر الكرة
      if (e.ball.live && e.ball.t < 1) {
        const b = e.ball;
        const bx = b.fromX + (b.toX - b.fromX) * b.t + b.spin * Math.sin(Math.PI * b.t) * 70;
        const arc = Math.sin(Math.PI * b.t) * b.arcH;
        const by = b.fromY + (b.toY - b.fromY) * b.t - arc;
        e.trail.push({ x: bx, y: by, a: 1 });
        if (e.trail.length > 18) e.trail.shift();
      }
      for (const t of e.trail) t.a -= dt / 500;
      e.trail = e.trail.filter((t) => t.a > 0);
    };

    function startAiFlight(e: Engine) {
      e.ball = {
        t: 0, tf: 520,
        fromX: BALL_X, fromY: BALL_Y,
        toX: e.aiPlanX, toY: e.aiPlanY,
        aimedX: e.aiPlanX, aimedY: e.aiPlanY,
        spin: 0, arcH: 30 + Math.random() * 25,
        power: 60 + Math.random() * 35, live: true,
      };
      e.keeper = {
        diveT: 0, diving: true,
        startX: CX, startY: 355,
        handX: e.commitX, handY: e.commitY,
        reach: 50,
      };
      e.phase = "ai_fly";
    }

    const loop = (now: number) => {
      acc += Math.min(100, now - last);
      last = now;
      while (acc >= STEP_MS) { step(STEP_MS); acc -= STEP_MS; }
      draw(ctx, eng.current, clubColors);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [screen, tab, clubColors, finish]);

  // ------------------------------ الإدخال ------------------------------
  const pointerPos = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const e = eng.current;
    const { x, y } = pointerPos(ev);
    if (e.phase === "aim") {
      e.aimX = Math.max(GOAL_L - 30, Math.min(GOAL_R + 30, x));
      e.aimY = Math.max(GOAL_T - 30, Math.min(GROUND_Y - 10, y));
    }
  };

  const onPointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const e = eng.current;
    const { x, y } = pointerPos(ev);
    if (e.phase === "aim" && !e.charging) {
      e.charging = true;
      e.chargeT = 0;
      e.pressX = x;
    } else if (e.phase === "ai_runup" && !e.committed) {
      // commit الاندفاع — نقطة اللمس هي نقطة اليدين
      e.committed = true;
      e.commitX = Math.max(GOAL_L - 20, Math.min(GOAL_R + 20, x));
      e.commitY = Math.max(GOAL_T - 10, Math.min(GROUND_Y, y));
      startAiFlightRef.current(e);
    }
  };

  const onPointerUp = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const e = eng.current;
    if (e.phase === "aim" && e.charging) {
      const { x } = pointerPos(ev);
      e.spin = Math.max(-1, Math.min(1, (x - e.pressX) / 110));
      e.ball.power = chargePower(e.chargeT);
      e.ball.fromX = BALL_X; e.ball.fromY = BALL_Y;
      e.ball.spin = e.spin;
      e.ball.arcH = 30 + (100 - e.ball.power) * 0.35;
      e.ball.live = false;
      resolveMyShot(e);
      e.charging = false;
    }
  };

  // startAiFlight محتاجة تتشارك بين الـ effect والإدخال — ref
  const startAiFlightRef = useRef<(e: Engine) => void>(() => {});
  useEffect(() => {
    startAiFlightRef.current = (e: Engine) => {
      e.ball = {
        t: 0, tf: 520,
        fromX: BALL_X, fromY: BALL_Y,
        toX: e.aiPlanX, toY: e.aiPlanY,
        aimedX: e.aiPlanX, aimedY: e.aiPlanY,
        spin: 0, arcH: 30 + Math.random() * 25,
        power: 60 + Math.random() * 35, live: true,
      };
      e.keeper = {
        diveT: 0, diving: true,
        startX: CX, startY: 355,
        handX: e.commitX, handY: e.commitY,
        reach: 50,
      };
      e.phase = "ai_fly";
    };
  }, []);

  // دخول Run-up أول الجولة بيتخطط في الستيب نفسه — مفيش polling

  // ------------------------------ الرسم ------------------------------
  function draw(ctx: CanvasRenderingContext2D, e: Engine, colors: { c1: string; c2: string }) {
    // السما والأرض
    const sky = ctx.createLinearGradient(0, 0, 0, GROUND_Y);
    sky.addColorStop(0, "#0f172a"); sky.addColorStop(1, "#1e3a5f");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, GROUND_Y);
    const grass = ctx.createLinearGradient(0, GROUND_Y, 0, H);
    grass.addColorStop(0, "#166534"); grass.addColorStop(1, "#15803d");
    ctx.fillStyle = grass;
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    // خطوط القص العشبية
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.moveTo(0, GROUND_Y + 10 + i * 26);
      ctx.lineTo(W, GROUND_Y + 14 + i * 26);
      ctx.stroke();
    }

    drawGoal(ctx);
    drawNet(ctx);
    drawKeeper(ctx, e, colors);
    drawTrail(ctx, e);
    drawBall(ctx, e);
    drawHud(ctx, e);
    if (e.phase === "aim" && !e.over) drawCrosshair(ctx, e);
    if (e.phase === "ai_runup") drawTell(ctx, e);
    if (e.phase === "flash") drawFlash(ctx, e);
  }

  function drawGoal(ctx: CanvasRenderingContext2D) {
    // العارضة والقائمين
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(GOAL_L - 3, GROUND_Y);
    ctx.lineTo(GOAL_L - 3, GOAL_T);
    ctx.lineTo(GOAL_R + 3, GOAL_T);
    ctx.lineTo(GOAL_R + 3, GROUND_Y);
    ctx.stroke();
    // منطقة الجزاء
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(60, GROUND_Y, W - 120, 120);
  }

  function drawNet(ctx: CanvasRenderingContext2D) {
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1;
    for (let x = GOAL_L; x <= GOAL_R; x += 16) {
      ctx.beginPath(); ctx.moveTo(x, GOAL_T); ctx.lineTo(x, GROUND_Y); ctx.stroke();
    }
    for (let y = GOAL_T; y <= GROUND_Y; y += 16) {
      ctx.beginPath(); ctx.moveTo(GOAL_L, y); ctx.lineTo(GOAL_R, y); ctx.stroke();
    }
  }

  function drawKeeper(ctx: CanvasRenderingContext2D, e: Engine, colors: { c1: string; c2: string }) {
    const k = e.keeper;
    let kx = k.startX, ky = k.startY;
    if (k.diving) {
      const kp = Math.min(1, (e.ball.live ? e.ball.t / 0.75 : 1));
      kx = k.startX + (k.handX - k.startX) * kp;
      ky = k.startY + (k.handY - k.startY) * kp;
    }
    // الجسم
    ctx.fillStyle = colors.c1;
    ctx.fillRect(kx - 16, ky - 34, 32, 52);
    // الرأس
    ctx.fillStyle = "#fcd34d";
    ctx.beginPath(); ctx.arc(kx, ky - 44, 11, 0, Math.PI * 2); ctx.fill();
    // اليدين نحو نقطة الاندفاع
    ctx.strokeStyle = colors.c2;
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    const hx = k.diving ? k.handX : kx + 26;
    const hy = k.diving ? k.handY : ky - 28;
    ctx.beginPath(); ctx.moveTo(kx, ky - 24); ctx.lineTo(hx, hy); ctx.stroke();
    // القفازات
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill();
  }

  function drawTrail(ctx: CanvasRenderingContext2D, e: Engine) {
    for (const t of e.trail) {
      ctx.fillStyle = `rgba(250,250,250,${t.a * 0.5})`;
      ctx.beginPath(); ctx.arc(t.x, t.y, 4 * t.a + 2, 0, Math.PI * 2); ctx.fill();
    }
  }

  function drawBall(ctx: CanvasRenderingContext2D, e: Engine) {
    const b = e.ball;
    let bx = BALL_X, by = BALL_Y;
    if (b.live) {
      bx = b.fromX + (b.toX - b.fromX) * b.t + b.spin * Math.sin(Math.PI * b.t) * 70;
      by = b.fromY + (b.toY - b.fromY) * b.t - Math.sin(Math.PI * b.t) * b.arcH;
    }
    const scale = b.live ? 1 - 0.4 * b.t : 1;
    // الظل
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.beginPath(); ctx.ellipse(bx, by + 9 * scale, 10 * scale, 4 * scale, 0, 0, Math.PI * 2); ctx.fill();
    // الكرة
    ctx.fillStyle = "#fafafa";
    ctx.beginPath(); ctx.arc(bx, by, 9 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#111827";
    ctx.beginPath(); ctx.arc(bx + 2 * scale, by - 1 * scale, 3 * scale, 0, Math.PI * 2); ctx.fill();
  }

  function drawHud(ctx: CanvasRenderingContext2D, e: Engine) {
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 15px system-ui";
    ctx.textAlign = "center";
    const label =
      e.mode === "keeper" ? `تصديات ${e.saves}/${e.aiShots} — ضربة ${e.round}/10`
      : e.mode === "daily" ? `تحدي يومي — هدف ${e.myGoals}/${e.round}/5`
      : e.mode === "duel" ? `رد التحدي — هدف ${e.myGoals}/${e.round}/5`
      : e.mode === "sudden" ? `موت مفاجئ — انت ${e.myGoals} × ${e.aiGoals} الخصم`
      : `الجولة ${Math.min(e.round, e.maxRounds)}/${e.maxRounds} — انت ${e.myGoals} × ${e.aiGoals} الخصم`;
    ctx.fillText(label, W / 2, 34);
    ctx.fillText(`النقاط: ${e.score}`, W / 2, 56);

    // تعليمات السياق
    ctx.font = "12px system-ui";
    ctx.fillStyle = "rgba(248,250,252,0.75)";
    const hint =
      e.phase === "aim" ? "صوّب · دوس وشيل للقوة · اسحب جانبيًا للمنحنى"
      : e.phase === "ai_runup" ? "دوس على المكان اللي هتنطله قبل ما يسدد!"
      : e.phase === "ai_fly" ? "…"
      : "";
    if (hint) ctx.fillText(hint, W / 2, H - 14);

    // شريط القوة
    if (e.charging) {
      const p = chargePower(e.chargeT);
      const bw = 200, bx0 = (W - bw) / 2;
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(bx0 - 2, H - 44, bw + 4, 18);
      const col = p > 92 ? "#ef4444" : p > 85 ? "#f59e0b" : p < 40 ? "#38bdf8" : "#22c55e";
      ctx.fillStyle = col;
      ctx.fillRect(bx0, H - 42, (bw * p) / 100, 14);
      ctx.strokeStyle = "#f8fafc"; ctx.lineWidth = 1;
      // سويت سبوت ٥٥–٨٥
      ctx.strokeRect(bx0 + (bw * 55) / 100, H - 42, (bw * 30) / 100, 14);
    }
  }

  function drawCrosshair(ctx: CanvasRenderingContext2D, e: Engine) {
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(e.aimX, e.aimY, 14, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(e.aimX - 22, e.aimY); ctx.lineTo(e.aimX - 6, e.aimY);
    ctx.moveTo(e.aimX + 6, e.aimY); ctx.lineTo(e.aimX + 22, e.aimY);
    ctx.moveTo(e.aimX, e.aimY - 22); ctx.lineTo(e.aimX, e.aimY - 6);
    ctx.moveTo(e.aimX, e.aimY + 6); ctx.lineTo(e.aimX, e.aimY + 22);
    ctx.stroke();
  }

  function drawTell(ctx: CanvasRenderingContext2D, e: Engine) {
    if (!e.aiTellShown) return;
    const ax = CX + e.aiTellSide * 60;
    ctx.fillStyle = "rgba(239,68,68,0.85)";
    ctx.beginPath();
    ctx.moveTo(ax, GROUND_Y - 8);
    ctx.lineTo(ax - 12, GROUND_Y - 28);
    ctx.lineTo(ax + 12, GROUND_Y - 28);
    ctx.closePath(); ctx.fill();
    ctx.font = "11px system-ui"; ctx.textAlign = "center";
    ctx.fillText("؟", ax, GROUND_Y - 34);
  }

  function drawFlash(ctx: CanvasRenderingContext2D, e: Engine) {
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(0, H / 2 - 60, W, 120);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 30px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(e.msg, W / 2, H / 2 + 10);
  }

  // ------------------------------ الواجهة ------------------------------
  return (
    <FootballShell
      eyebrow="Magic Football Universe"
      title="🎯 Magic Penalty"
      lede="إحساس ضربة جزاء حقيقي — تصويب وقوة ومنحنى وتوقيت، وكمان وضع الحارس."
      action={<Link href="/games/football" className="fb-btn fb-btn-ghost text-sm">← النادي</Link>}
    >
      {note && <p className="fb-card px-4 py-2 text-sm text-red-300">{note}</p>}

      {/* تبويبات أعلى الصفحة: اللعبة / التحديات */}
      <div className="flex justify-center gap-2">
        <button onClick={() => setTab("game")} className="fb-chip px-5 py-2 text-sm" data-active={tab === "game"}>⚽ اللعبة</button>
        <button onClick={() => setTab("duels")} className="fb-chip px-5 py-2 text-sm" data-active={tab === "duels"}>🥊 التحديات</button>
      </div>

      {tab === "game" && (
        <>
      {screen === "menu" && (
        <section className="grid gap-4 sm:grid-cols-2">
          {MODES.map((m) => (
            <button key={m.id} onClick={() => start(m.id)} className="fb-card fb-card-hover cursor-pointer p-5 text-start">
              <div className="flex items-center gap-3">
                <span className="text-4xl">{m.emoji}</span>
                <div>
                  <h2 className="text-base font-black">{m.title}</h2>
                  <p className="fb-muted text-sm">{m.desc}</p>
                </div>
              </div>
            </button>
          ))}
          <p className="fb-muted text-xs sm:col-span-2">
            🎮 التحكم: صوّب بالماوس/اللمس · دوس مطوّل لشحن القوة (السويت سبوت الأخضر هو الأدق) ·
            اسحب جانبيًا وأنت شايل للمنحنى. في وضع الحارس: دوس على المكان اللي هتنط له أثناء الجري.
          </p>
        </section>
      )}

      {screen === "play" && (
        <div className="mx-auto w-full max-w-[480px]">
          <div className="fb-card overflow-hidden p-1.5">
            <canvas
              ref={canvasRef}
              style={{ width: "100%", aspectRatio: `${W}/${H}`, touchAction: "none" }}
              className="block rounded-xl"
              onPointerMove={onPointerMove}
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
            />
          </div>
        </div>
      )}
        </>
      )}

      {tab === "duels" && (
        <DuelsPanel
          supabase={supabase}
          authed={session.status === "ready"}
          onAnswer={acceptChallenge}
        />
      )}

      {screen === "over" && mode === "duel" && duelChallenge && (
        <section className="fb-card mx-auto max-w-md space-y-4 p-6 text-center">
          <span className="text-5xl">🥊</span>
          {duelResult ? (
            <>
              <h2 className="text-xl font-black">{duelOutcomeText(duelResult.outcome, duelResult.you_won)}</h2>
              <p className="fb-muted text-sm">
                تحدي {duelChallenge.challenger_name ?? "الخصم"}: {duelResult.challenger_goals} × {duelResult.challenged_goals} انت
              </p>
              {duelResult.outcome === "coin_flip" && (
                <p className="fb-muted text-xs">التعادل اتحسم بقرعة عشوائية على السيرفر</p>
              )}
            </>
          ) : (
            <h2 className="text-xl font-black">جاري حسم التحدي…</h2>
          )}
          <div className="flex justify-center gap-3">
            <button onClick={backToDuels} className="fb-btn fb-btn-gold">🥊 التحديات</button>
            <button onClick={() => setScreen("menu")} className="fb-btn fb-btn-ghost">الأوضاع</button>
          </div>
        </section>
      )}

      {screen === "over" && !(mode === "duel" && duelChallenge) && (
        <section className="fb-card mx-auto max-w-md space-y-4 p-6 text-center">
          <span className="text-5xl">{result?.is_record ? "🏆" : "⚽"}</span>
          {result ? (
            <>
              <h2 className="text-xl font-black">{result.message}</h2>
              <div className="grid grid-cols-3 gap-2">
                <Stat label="XP" value={`+${result.xp}`} />
                <Stat label="المستوى" value={String(result.level)} />
                <Stat label="الكوينز" value={`+${result.coins} 🪙`} />
              </div>
              <p className="fb-muted text-sm">أفضل نتيجة ليك: <span className="fb-score fb-gold">{result.best}</span></p>
            </>
          ) : (
            <h2 className="text-xl font-black">خلصت الجولة — النتيجة اتسجلت</h2>
          )}

          {/* نشر التحدي — بعد Shootout ضد AI بنتيجة مسجّلة (db/145) */}
          {mode === "shootout" && supabase && session.status === "ready" && (
            <div className="space-y-3 rounded-xl border border-[var(--fb-line)] bg-black/25 px-4 py-4">
              <p className="text-sm font-bold">نتيجتك: <span className="fb-gold">{finalGoals}/{PENALTY_DUEL_SHOTS}</span> — تحّدي صاحبك يغلبها 🥊</p>
              <select
                value={friendTarget}
                onChange={(ev) => setFriendTarget(ev.target.value)}
                className="fb-input w-full"
                aria-label="اختيار الخصم"
              >
                <option value="">🌍 تحدٍّ مفتوح — أي حد يقدر يرد عليه</option>
                {friends.map((f) => (
                  <option key={f.friend_id} value={f.friend_id}>👥 {f.display_name ?? "صديق"}</option>
                ))}
              </select>
              {publishedId ? (
                <p className="fb-chip mx-auto" data-active="true">✅ التحدي انشر — هتلاقيه في تبويب التحديات</p>
              ) : (
                <button onClick={() => void publishChallenge()} disabled={publishing} className="fb-btn fb-btn-gold w-full">
                  {publishing ? "جاري النشر…" : "🥊 انشر التحدي"}
                </button>
              )}
            </div>
          )}

          <div className="flex justify-center gap-3">
            <button onClick={() => start(mode)} className="fb-btn fb-btn-gold">🎮 تاني</button>
            <button onClick={() => setScreen("menu")} className="fb-btn fb-btn-ghost">الأوضاع</button>
          </div>
        </section>
      )}
    </FootballShell>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[var(--fb-line)] bg-black/25 px-3 py-2">
      <p className="fb-muted text-xs">{label}</p>
      <p className="fb-score text-lg">{value}</p>
    </div>
  );
}

/**
 * تبويب التحديات — قائمة التحديات المفتوحة عبر football_penalty_challenge_open
 * (security definer). كل الكتابة عبر RPCs — مفيش وصول مباشر للجدول.
 */
function DuelsPanel({
  supabase,
  authed,
  onAnswer,
}: {
  supabase: ReturnType<typeof useAuthUser>["supabase"];
  authed: boolean;
  onAnswer: (row: PenaltyDuelOpenRow) => void;
}) {
  const [rows, setRows] = useState<PenaltyDuelOpenRow[] | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- guard + loading reset when supabase/authed change; loading toggles are part of the duels fetch lifecycle
    if (!supabase || !authed) { setLoading(false); return; }
    setLoading(true);
    void supabase.rpc("football_penalty_challenge_open").then(({ data, error }) => {
      if (!alive) return;
      setLoading(false);
      if (error) setErr(error.message);
      else { setErr(""); setRows((Array.isArray(data) ? data : []) as PenaltyDuelOpenRow[]); }
    });
    return () => { alive = false; };
  }, [supabase, authed]);

  if (!authed) {
    return (
      <section className="fb-card mx-auto max-w-md space-y-2 p-6 text-center">
        <span className="text-4xl">🥊</span>
        <h2 className="text-base font-black">تحدّى أصحابك في ركلات الجزاء</h2>
        <p className="fb-muted text-sm">سجّل حساب — النشر والرد بيتسجلوا باسمك عشان التحديات تبقى حقيقية.</p>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-md space-y-3">
      <p className="fb-muted text-sm">
        كل تحدٍّ = ٥ تسديدات ضد الحارس — غلب أهداف المتحدّي تكسب. التعادل بيتحسم بقرعة على السيرفر.
        عندك سقف ٣ تحديات مفتوحة في نفس الوقت.
      </p>
      {loading && <p className="fb-muted text-center text-sm">جاري التحميل…</p>}
      {err && <p className="fb-card px-4 py-2 text-sm text-red-300">{err}</p>}
      {!loading && !err && rows && rows.length === 0 && (
        <div className="fb-card p-6 text-center">
          <span className="text-4xl">⚽</span>
          <p className="fb-muted text-sm">مفيش تحديات مفتوحة دلوقتي — العب Shootout وانشر نتيجتك الأول.</p>
        </div>
      )}
      {rows?.map((row) => (
        <article key={row.id} className="fb-card fb-card-hover flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="font-black">
              {row.challenger_name ?? "متحدّي مجهول"}{" "}
              <span className="fb-gold fb-score">{row.challenger_goals}/{row.challenger_shots}</span>
              <span className="fb-muted"> أهداف</span>
            </p>
            <p className="fb-muted mt-0.5 text-xs">
              {row.is_targeted ? <span className="fb-chip" data-active="true">موجّه ليك</span> : "تحدٍّ مفتوح"} ·{" "}
              {new Date(row.created_at).toLocaleDateString("ar-EG")}
            </p>
          </div>
          <button onClick={() => onAnswer(row)} className="fb-btn fb-btn-gold shrink-0 text-sm">العب ورد ⚽</button>
        </article>
      ))}
    </section>
  );
}
