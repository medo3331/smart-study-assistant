/**
 * فيكسات الإنتاج db/132 + db/133 — static:
 *   - db/132: arcade_submit_score كان بيفشل بـ «column reference "xp" is
 *     ambiguous» (متغير RETURNS TABLE ضد عمود) → كل نتايج الألعاب (400).
 *     الفيكس: تأهيل RETURNING باسم الجدول — نفس نمط db/130.
 *   - db/133: view public_profiles كان ناقص في الإنتاج → 404 على
 *     xp=gt.0 في المتصدرون والمسابقات.
 *   - عقد db/124 بيفضل سليم: التوقيع والصلاحيات زي ما هما.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const fix132 = readFileSync(join(root, "db", "132-arcade-ambiguity-fix.sql"), "utf8").replace(/\r\n/g, "\n");
const fix133 = readFileSync(join(root, "db", "133-public-profiles-view.sql"), "utf8").replace(/\r\n/g, "\n");
const hub = readFileSync(join(root, "db", "124-gaming-hub.sql"), "utf8").replace(/\r\n/g, "\n");

describe("db/132 — فيكس غموض xp في arcade_submit_score", () => {
  it("الـ RETURNING متأهل باسم الجدول (مفيش returning xp مجرد)", () => {
    expect(fix132).toContain("returning game_profiles.xp, game_profiles.best_score into v_xp, v_best");
    const code = fix132.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/returning xp,/);
  });

  it("نفس التوقيع والصلاحيات — عقد db/124 زي ما هو", () => {
    expect(fix132).toContain("p_game  text");
    expect(fix132).toContain("p_score integer");
    expect(fix132).toContain("p_won   boolean default false");
    expect(fix132).toContain("grant execute on function public.arcade_submit_score(text, integer, boolean) to authenticated");
  });

  it("نفس منطق db/124: clamp + XP سيرفري + إنجازات + مكافأة أول فوز", () => {
    expect(fix132).toContain("least(coalesce(p_score, 0), 100000)");
    expect(fix132).toContain("award_coins('arcade_win'");
    expect(fix132).toContain("arcade_first_win");
    expect(fix132).toContain("notify pgrst, 'reload schema'");
  });
});

describe("db/133 — view public_profiles بدون email", () => {
  it("بيكشف الأعمدة العامة فقط — مفيش email", () => {
    expect(fix133).toContain("create or replace view public.public_profiles");
    const viewBody = fix133.slice(fix133.indexOf("public.public_profiles as"), fix133.indexOf("revoke all"));
    expect(viewBody).toContain("display_name");
    expect(viewBody).toContain("xp");
    expect(viewBody).toContain("streak");
    expect(viewBody).not.toContain("email");
  });

  it("صلاحيات قراءة لعام anon و authenticated فقط", () => {
    expect(fix133).toContain("grant select on public.public_profiles to anon, authenticated");
  });
});
