/**
 * 🎱 Magic Pool — فيزياء البلياردو (lib/games/pool) + عقد الصفحة:
 *   - تصادم مرن بكتل متساوية: تبادل مركبة السرعة العمودية + منع التداخل.
 *   - احتكاك تدريجي والتوقف تحت سرعة دنيا.
 *   - الجيوب بدقة التقاط محسوبة + الكرات المكتملة بتفضل خارج اللعب.
 *   - الصفحة بتسجل عبر arcade_submit_score('pool') مرة واحدة.
 */
import { describe, it, expect } from "vitest";
import {
  BALL_R, POCKETS, rackBalls, stepPhysics, anyMoving, type Ball,
} from "@/lib/games/pool";

function ball(x: number, y: number, kind: Ball["kind"], vx = 0, vy = 0): Ball {
  return { x, y, vx, vy, kind, potted: false };
}

describe("Magic Pool — الفيزياء", () => {
  it("rackBalls: ١٦ كرة (بيضا + ٧ حمرا + ٧ زرقا + سودا في نص البلك)", () => {
    const b = rackBalls();
    expect(b).toHaveLength(16);
    expect(b.filter((x) => x.kind === "cue")).toHaveLength(1);
    expect(b.filter((x) => x.kind === "p")).toHaveLength(7);
    expect(b.filter((x) => x.kind === "a")).toHaveLength(7);
    expect(b.filter((x) => x.kind === "eight")).toHaveLength(1);
    // السودا في منتصف البلك
    const eight = b.find((x) => x.kind === "eight")!;
    expect(eight.x).toBeGreaterThan(500);
  });

  it("تصادم مرن: كرة بتضرب كرة ساكنة على المحور — بتتبادل السرعة بالظبط", () => {
    const a = ball(300, 200, "cue", 5);
    const b = ball(400, 200, "p");
    const balls = [a, b];
    for (let i = 0; i < 20; i++) stepPhysics(balls);
    // بعد التفريق والتبادل: أ بقت بطيئة وب بقت بتتحرك لليمين
    expect(b.vx).toBeGreaterThan(3);
    expect(a.vx).toBeLessThan(b.vx);
    // مفيش تداخل
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThanOrEqual(BALL_R * 2 - 0.01);
  });

  it("الاحتكاك بيقف الكرات — مفيش زحف لا نهائي", () => {
    const a = ball(300, 200, "cue", 15, 3);
    const balls = [a];
    let steps = 0;
    while (anyMoving(balls) && steps < 2000) { stepPhysics(balls); steps++; }
    expect(anyMoving(balls)).toBe(false);
    expect(steps).toBeLessThan(1500);
  });

  it("الكرة بتقف في الجيب (potted) — والجيوب الستة على الطاولة", () => {
    expect(POCKETS).toHaveLength(6);
    // كرة جوه نط الجيب مباشرة
    const [px, py] = POCKETS[0];
    const a = ball(px + 2, py + 2, "p", 1);
    stepPhysics([a]);
    expect(a.potted).toBe(true);
    // كرة بعيدة عن كل الجيوب
    const b = ball(400, 220, "p", 0.2);
    stepPhysics([b]);
    expect(b.potted).toBe(false);
  });

  it("الكوشions بترجع الكرة — مفيش خروج عن الطاولة", () => {
    const a = ball(400, 220, "cue", 20);
    const balls = [a];
    for (let i = 0; i < 60; i++) stepPhysics(balls);
    expect(a.x).toBeGreaterThanOrEqual(BALL_R);
    expect(a.x).toBeLessThanOrEqual(800 - BALL_R);
  });
});

describe("Magic Pool — عقد الصفحة", () => {
  it("بتسجل عبر arcade_submit_score('pool') مرة واحدة + foul + حسم السودا", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const page = readFileSync(join(__dirname, "..", "app", "games", "pool", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
    expect(page).toContain('p_game: "pool"');
    expect(page).toContain("submitted");
    expect(page).toContain("foul");
    expect(page).toContain("shooterHadOwnLeft"); // حسم السودا قانوني
    expect(page).toContain("stepPhysics"); // فيزياء lib مشتركة
  });
});
