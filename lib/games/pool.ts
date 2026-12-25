/**
 * 🎱 Magic Pool — فيزياء البلياردو (pure وقابلة للاختبار).
 *
 * نمط فيزيائي قياسي:
 *   - كرات بكتل متساوية → تصادم مرن بتبادل مركبة السرعة العمودية
 *     بعد فصل التداخل (مفيش كرتين بيتداخلو أبدًا).
 *   - احتكاك تدريجي لكل خطوة + توقف تحت سرعة دنيا (مفيش زحف لا نهائي).
 *   - كوشions بارتداد 0.9 و٦ جيوب بدقة التقاط محسوبة.
 */

export const W = 800;
export const H = 440;
export const BALL_R = 11;
export const POCKET_R = 19;
export const FRICTION = 0.988;
export const RESTITUTION_WALL = 0.9;
export const RESTITUTION_BALL = 0.95;
export const MIN_SPEED = 0.06;
export const MAX_SHOT = 19;

export type Ball = {
  x: number; y: number; vx: number; vy: number;
  kind: "cue" | "p" | "a" | "eight";
  potted: boolean;
};

export const POCKETS: [number, number][] = [
  [14, 14], [W / 2, 8], [W - 14, 14],
  [14, H - 14], [W / 2, H - 8], [W - 14, H - 14],
];

/** ترتيب البلك القياسي — السودا في النص (الصف التالت، الوسط) */
export function rackBalls(): Ball[] {
  const balls: Ball[] = [{ x: 200, y: H / 2, vx: 0, vy: 0, kind: "cue", potted: false }];
  const order: Ball["kind"][] = ["p", "a", "p", "a", "eight", "a", "p", "a", "p", "p", "a", "p", "a", "p", "a"];
  let i = 0;
  const dx = BALL_R * 2 * 0.87, dy = BALL_R * 2;
  for (let col = 0; col < 5; col++) {
    for (let row = 0; row <= col; row++) {
      if (i >= order.length) break;
      balls.push({
        x: 560 + col * dx,
        y: H / 2 + (row - col / 2) * dy,
        vx: 0, vy: 0,
        kind: order[i++],
        potted: false,
      });
    }
  }
  return balls;
}

/** خطوة فيزياء واحدة — حركة + احتكاك + كوشions + جيوب + تصادمات */
export function stepPhysics(balls: Ball[]): void {
  for (const b of balls) {
    if (b.potted) continue;
    b.x += b.vx;
    b.y += b.vy;
    b.vx *= FRICTION;
    b.vy *= FRICTION;
    if (Math.hypot(b.vx, b.vy) < MIN_SPEED) { b.vx = 0; b.vy = 0; }

    // كوشions — الحواف الداخلية للإطار
    if (b.x < BALL_R + 6) { b.x = BALL_R + 6; b.vx = Math.abs(b.vx) * RESTITUTION_WALL; }
    if (b.x > W - BALL_R - 6) { b.x = W - BALL_R - 6; b.vx = -Math.abs(b.vx) * RESTITUTION_WALL; }
    if (b.y < BALL_R + 6) { b.y = BALL_R + 6; b.vy = Math.abs(b.vy) * RESTITUTION_WALL; }
    if (b.y > H - BALL_R - 6) { b.y = H - BALL_R - 6; b.vy = -Math.abs(b.vy) * RESTITUTION_WALL; }

    // جيوب
    for (const [px, py] of POCKETS) {
      if (Math.hypot(b.x - px, b.y - py) < POCKET_R - 3) {
        b.potted = true; b.vx = 0; b.vy = 0;
        break;
      }
    }
  }

  // تصادم كرة بكرة — فصل التداخل ثم تبادل المركبة العمودية (مرن)
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      const a = balls[i], b = balls[j];
      if (a.potted || b.potted) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist === 0 || dist >= BALL_R * 2) continue;
      const nx = dx / dist, ny = dy / dist;
      const overlap = (BALL_R * 2 - dist) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const va = a.vx * nx + a.vy * ny;
      const vb = b.vx * nx + b.vy * ny;
      if (va - vb <= 0) continue; // بيبعدوا عن بعض أصلًا
      const e = RESTITUTION_BALL;
      a.vx += (vb * e - va) * nx; a.vy += (vb * e - va) * ny;
      b.vx += (va * e - vb) * nx; b.vy += (va * e - vb) * ny;
    }
  }
}

/** هل فيه كرة متحركة؟ — للانتظار قبل الحسم */
export function anyMoving(balls: Ball[]): boolean {
  return balls.some((b) => !b.potted && (b.vx !== 0 || b.vy !== 0));
}
