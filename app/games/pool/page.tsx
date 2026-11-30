"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PageShell } from "@/app/dashboard/components/PageShell";
import { recordGamePlay } from "@/lib/games/recent";
import { useAuthUser } from "@/app/dashboard/components/use-page-data";
import {
  W, H, BALL_R, POCKET_R, MAX_SHOT, POCKETS, rackBalls, stepPhysics, anyMoving, type Ball,
} from "@/lib/games/pool";

/**
 * 🎱 Magic Pool — بلياردو حقيقي بفيزياء مضبوطة (ضد الكمبيوتر).
 *
 * الفيزياء (في lib/games/pool.ts — pure وقابلة للاختبار):
 *   - كرات بكتل متساوية — تصادم مرن (0.95) بفصل التداخل أولًا ثم تبادل
 *     مركبة السرعة العمودية (نمط pool الفيزيائي القياسي).
 *   - احتكاك تدريجي + توقف تحت السرعة الدنيا + كوشions بارتداد 0.9
 *   - ٦ جيوب بدقة التقاط محسوبة — ومفيش كرتين بيتداخلو أبدًا.
 *
 * اللعب: اسحب على الطاولة (slingshot) — الخط المتقطع بيوريك الاتجاه،
 * الكرة الشبح مكان الاصطدام، والعصا بتتراجع حسب القوة. افلص للتسديد.
 *
 * القواعد (مبسطة 8-ball): أنت الحمرا والكمبيوتر الأزرا — افلص كراتك
 * وبعدين السودا. اللي يودّع السودا وكراته لسه موجودة = خسارة فورية.
 * البيضا في الجيب = foul: بترجع للنص والدور بيتعدى.
 *
 * النتيجة بتتسجل مرة واحدة عبر arcade_submit_score('pool') — XP سيرفري.
 */

type SubmitResult = { xp: number; level: number; best: number; is_record: boolean; coins: number; achievements: string[]; message: string };

type Phase = "ready" | "aim" | "moving" | "ai" | "over";

export default function PoolPage() {
  const { supabase, session } = useAuthUser();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const balls = useRef<Ball[]>(rackBalls());
  const [phase, setPhase] = useState<Phase>("ready");
  const [turn, setTurn] = useState<"p" | "a">("p");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<SubmitResult | null>(null);
  const [status, setStatus] = useState("");
  const submitted = useRef(false);

  // حالة الحلقة — refs
  const aimGuide = useRef<{ angle: number; power: number } | null>(null);
  const aiming = useRef<{ x: number; y: number } | null>(null);
  const awaitingResolve = useRef(false);
  const lastShotBy = useRef<"p" | "a">("p");
  const pottedAtShotStart = useRef({ p: 0, a: 0 });

  const counts = useCallback(() => {
    const b = balls.current;
    return {
      pLeft: b.filter((x) => x.kind === "p" && !x.potted).length,
      aLeft: b.filter((x) => x.kind === "a" && !x.potted).length,
      cuePotted: b.find((x) => x.kind === "cue")!.potted,
    };
  }, []);

  const finish = useCallback(async (score: number, won: boolean) => {
    if (submitted.current) return;
    submitted.current = true;
    setPhase("over");
    if (!supabase || session.status !== "ready") return;
    const { data, error } = await supabase.rpc("arcade_submit_score", {
      p_game: "pool", p_score: score, p_won: won,
    });
    const row = Array.isArray(data) ? data[0] : data;
    if (error) setNote(error.message);
    else if (row) setResult(row as SubmitResult);
  }, [supabase, session.status]);

  const start = useCallback(() => {
    submitted.current = false;
    recordGamePlay("pool");
    balls.current = rackBalls();
    setResult(null); setStatus(""); setNote("");
    aimGuide.current = null; aiming.current = null; awaitingResolve.current = false;
    setTurn("p");
    setPhase("aim");
  }, []);

  // حسم ما بعد الضربة — لما كل الكرات تقف
  const resolveTurn = useCallback(() => {
    const c = counts();
    const shooter = lastShotBy.current;
    const startPotted = pottedAtShotStart.current;

    // ١) السودا وقعت — حسم فوري
    const eight = balls.current.find((b) => b.kind === "eight")!;
    if (eight.potted) {
      const shooterHadOwnLeft = (shooter === "p" ? startPotted.p : startPotted.a) === 0;
      const playerWon = shooter === "p" ? shooterHadOwnLeft : !shooterHadOwnLeft;
      const loserLeft = playerWon ? c.aLeft : c.pLeft;
      const score = (7 - loserLeft) * 100 + (playerWon ? 500 : 0);
      setStatus(playerWon ? "🏆 كسبت! السودا في الجيب في وقتها" : "😢 خسرت — السودا نزلت قبل ما تخلّص كراتك");
      void finish(score, playerWon);
      return;
    }

    // ٢) foul — الكرة البيضا في الجيب: ترجع للنص والدور بيتعدى
    if (c.cuePotted) {
      const cue = balls.current.find((b) => b.kind === "cue")!;
      cue.potted = false; cue.x = 200; cue.y = H / 2; cue.vx = 0; cue.vy = 0;
      setStatus("⚠️ foul — الكرة البيضا رجعت للنص والدور عدّى");
      if (shooter === "p") { setTurn("a"); setPhase("ai"); }
      else { setTurn("p"); setPhase("aim"); }
      return;
    }

    // ٣) اللي دخل كرة من كراته بيكمل — وإلا الدور بيتعدى
    const shooterOwnPotted = shooter === "p"
      ? balls.current.filter((b) => b.kind === "p" && b.potted).length - startPotted.p
      : balls.current.filter((b) => b.kind === "a" && b.potted).length - startPotted.a;

    if (shooter === "p") {
      if (shooterOwnPotted > 0) { setStatus("🎯 كرة! لعب تاني"); setPhase("aim"); }
      else { setTurn("a"); setPhase("ai"); }
    } else {
      if (shooterOwnPotted > 0) { setTurn("a"); setPhase("ai"); }
      else { setTurn("p"); setPhase("aim"); }
    }
  }, [counts, finish]);

  // حلقة الفيزياء + الرسم — خطوة ثابتة
  useEffect(() => {
    if (phase === "ready" || phase === "over") return;
    let raf = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const loop = () => {
      if (awaitingResolve.current && !anyMoving(balls.current)) {
        awaitingResolve.current = false;
        draw(ctx, balls.current, null);
        resolveTurn();
        return; // الحلقة بتتقفل — تغيير الـ phase بيفتح واحدة جديدة
      }
      if (phase === "moving") stepPhysics(balls.current);
      draw(ctx, balls.current, phase === "aim" ? aimGuide.current : null);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, resolveTurn]);

  // تسديد اللاعب — من نهاية السحب
  const shoot = useCallback((power: number, angle: number) => {
    const cue = balls.current.find((x) => x.kind === "cue" && !x.potted);
    if (!cue) return;
    cue.vx = Math.cos(angle) * power;
    cue.vy = Math.sin(angle) * power;
    lastShotBy.current = "p";
    pottedAtShotStart.current = {
      p: balls.current.filter((x) => x.kind === "p" && x.potted).length,
      a: balls.current.filter((x) => x.kind === "a" && x.potted).length,
    };
    awaitingResolve.current = true;
    aimGuide.current = null;
    setPhase("moving");
  }, []);

  // دور الكمبيوتر — أقرب كرة ليه لأفضل جيب + زغة بشرية
  useEffect(() => {
    if (phase !== "ai") return;
    const timer = setTimeout(() => {
      const cue = balls.current.find((x) => x.kind === "cue" && !x.potted);
      if (!cue) return;
      const eightOn = balls.current.some((b) => b.kind === "eight" && !b.potted);
      const targets = balls.current.filter((b) => (eightOn ? b.kind === "a" : b.kind === "eight") && !b.potted);
      let bestShot: { angle: number; power: number; score: number } | null = null;
      for (const t of targets) {
        for (const [px, py] of POCKETS) {
          // نقطة التلامس: خلف الكرة الهدف في اتجاه الجيب (ghost ball)
          const dxp = px - t.x, dyp = py - t.y;
          const dpl = Math.hypot(dxp, dyp) || 1;
          const ghostX = t.x - (dxp / dpl) * BALL_R * 2;
          const ghostY = t.y - (dyp / dpl) * BALL_R * 2;
          const ang = Math.atan2(ghostY - cue.y, ghostX - cue.x);
          const dist = Math.hypot(ghostX - cue.x, ghostY - cue.y) + dpl;
          const score = -dist;
          if (!bestShot || score > bestShot.score) {
            bestShot = { angle: ang, power: Math.min(MAX_SHOT * 0.85, 7 + dist * 0.02), score };
          }
        }
      }
      if (bestShot) {
        const err = (Math.random() - 0.5) * 0.06; // زغة بشرية
        cue.vx = Math.cos(bestShot.angle + err) * bestShot.power;
        cue.vy = Math.sin(bestShot.angle + err) * bestShot.power;
        lastShotBy.current = "a";
        pottedAtShotStart.current = {
          p: balls.current.filter((x) => x.kind === "p" && x.potted).length,
          a: balls.current.filter((x) => x.kind === "a" && x.potted).length,
        };
        awaitingResolve.current = true;
        setPhase("moving");
      } else {
        setTurn("p"); setPhase("aim");
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [phase]);

  // إدخال التصويب — slingshot: اسحب بعيد عن الكرة البيضا
  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== "aim") return;
    aiming.current = toCanvas(e);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!aiming.current || phase !== "aim") return;
    const cue = balls.current.find((x) => x.kind === "cue" && !x.potted);
    if (!cue) return;
    const p = toCanvas(e);
    const dx = cue.x - p.x, dy = cue.y - p.y; // الاتجاه معاكس للسحب
    const dist = Math.hypot(dx, dy);
    aimGuide.current = dist < 8 ? null : { angle: Math.atan2(dy, dx), power: Math.min(MAX_SHOT, dist / 14) };
  };
  const onUp = () => {
    if (!aiming.current) return;
    aiming.current = null;
    const g = aimGuide.current;
    aimGuide.current = null;
    if (g && g.power > 0.8) shoot(g.power, g.angle);
  };

  return (
    <PageShell
      eyebrow="Magic Pool"
      title="🎱 ماجِك بول"
      lede="بلياردو حقيقي بفيزياء مضبوطة: اسحب بعيد عن الكرة البيضا لتحدد الاتجاه والقوة، وافلص. أنت الحمرا — فوّض كراتك وبعدين السودا."
      action={
        phase === "over" || phase === "ready" ? (
          <button className="btn btn-marker text-sm" onClick={start}>{phase === "over" ? "مباراة جديدة" : "ابدأ المباراة"}</button>
        ) : (
          <span className="tag">{turn === "p" ? "🔴 دورك — أنت الأحمر" : "🤖 الكمبيوتر بيلعب..."}</span>
        )
      }
    >
      {note && <p className="text-sm text-red-600">{note}</p>}
      {status && <p className="text-sm text-ink">{status}</p>}

      <div className="mx-auto w-full max-w-3xl" dir="ltr">
        <div className="relative overflow-hidden rounded-2xl border-4 border-[#5d4037] shadow-md">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            className="block h-auto w-full touch-none select-none"
            style={{ aspectRatio: `${W}/${H}` }}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
          />
          {(phase === "ready" || phase === "over") && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-paper/85 p-6 text-center">
              {phase === "over" && (
                <>
                  <h2 className="h2 font-extrabold">{status.includes("🏆") ? "🏆 فوز!" : "🏁 خلصت المباراة"}</h2>
                  <p className="text-sm">{status}</p>
                  {result && (
                    <p className="text-sm">
                      <strong>+{result.xp} XP</strong> · مستوى {result.level}
                      {result.coins > 0 && <> · +{result.coins} 🪙</>}
                    </p>
                  )}
                </>
              )}
              {phase === "ready" && (
                <>
                  <h2 className="h2 font-extrabold">🎱 Magic Pool</h2>
                  <p className="text-sm text-ink-soft">اسحب من أي مكان على الطاولة لتصويب — المسافة = القوة. أنت الكرات الحمرا والكمبيوتر الأزرا، والسودا في الآخر!</p>
                </>
              )}
              <button className="btn btn-marker" onClick={start}>{phase === "over" ? "مباراة جديدة" : "ابدأ المباراة"}</button>
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-2 text-xs text-ink-soft sm:grid-cols-3">
        <p>🎯 أنت الأحمر — افلص الـ ٧ وبعدين السودا تكسبك المباراة</p>
        <p>⚠️ الكرة البيضا في الجيب = foul وترجع للنص والدور بيتعدى</p>
        <p>💀 السودا قبل ما تخلّص كراتك = خسارة فورية</p>
      </div>
    </PageShell>
  );
}

/* ------------------------------------------------------------------ */
/* الرسم — الطاولة + الكرات + خط التصويب                                */
/* ------------------------------------------------------------------ */

function draw(
  ctx: CanvasRenderingContext2D,
  balls: Ball[],
  guide: { angle: number; power: number } | null,
) {
  // جوخ الطاولة
  const felt = ctx.createRadialGradient(W / 2, H / 2, 60, W / 2, H / 2, W / 2);
  felt.addColorStop(0, "#15803d");
  felt.addColorStop(1, "#14532d");
  ctx.fillStyle = felt;
  ctx.fillRect(0, 0, W, H);
  // إطار خشب
  ctx.strokeStyle = "#5d4037";
  ctx.lineWidth = 12;
  ctx.strokeRect(6, 6, W - 12, H - 12);

  // الجيوب
  for (const [px, py] of POCKETS) {
    ctx.beginPath();
    ctx.arc(px, py, POCKET_R, 0, Math.PI * 2);
    ctx.fillStyle = "#0a0a0a";
    ctx.fill();
    ctx.strokeStyle = "#c9a24b";
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // خط إرشاد التصويب — متقطع + كرة شبح + عصا بتراجع حسب القوة
  if (guide) {
    const cue = balls.find((b) => b.kind === "cue" && !b.potted);
    if (cue) {
      const dirX = Math.cos(guide.angle), dirY = Math.sin(guide.angle);
      // أقرب اصطدام على مسار الكرة البيضا (ray-circle)
      let hitDist = 2000, hitBall: Ball | null = null;
      for (const b of balls) {
        if (b === cue || b.potted) continue;
        const relX = b.x - cue.x, relY = b.y - cue.y;
        const proj = relX * dirX + relY * dirY;
        if (proj <= 0) continue;
        const perp = Math.abs(relX * dirY - relY * dirX);
        if (perp < BALL_R * 2) {
          const t = proj - Math.sqrt(BALL_R * BALL_R * 4 - perp * perp);
          if (t > 0 && t < hitDist) { hitDist = t; hitBall = b; }
        }
      }
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cue.x, cue.y);
      ctx.lineTo(cue.x + dirX * hitDist, cue.y + dirY * hitDist);
      ctx.stroke();
      ctx.setLineDash([]);
      if (hitBall) {
        const gx = cue.x + dirX * hitDist, gy = cue.y + dirY * hitDist;
        ctx.beginPath();
        ctx.arc(gx, gy, BALL_R, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      const pull = 30 + guide.power * 6;
      ctx.strokeStyle = "#d6b25e";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cue.x - dirX * (BALL_R + 4), cue.y - dirY * (BALL_R + 4));
      ctx.lineTo(cue.x - dirX * (BALL_R + pull), cue.y - dirY * (BALL_R + pull));
      ctx.stroke();
    }
  }

  // الكرات — جسم بتدرج + ظل + حلقة بيضا زي البلياردو الحقيقي
  for (const b of balls) {
    if (b.potted) continue;
    ctx.beginPath();
    ctx.arc(b.x + 2, b.y + 3, BALL_R, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fill();

    const g = ctx.createRadialGradient(b.x - BALL_R * 0.35, b.y - BALL_R * 0.4, 2, b.x, b.y, BALL_R);
    const base = b.kind === "cue" ? "#f8f8f4" : b.kind === "eight" ? "#1f2937" : b.kind === "p" ? "#dc2626" : "#2563eb";
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.25, base);
    g.addColorStop(1, b.kind === "cue" ? "#c8c8c0" : "#000000");
    ctx.beginPath();
    ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    if (b.kind !== "cue") {
      ctx.beginPath();
      ctx.arc(b.x, b.y, BALL_R * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = b.kind === "eight" ? "#f8f8f4" : "#f8f8f4";
      ctx.fill();
    }
  }
}
