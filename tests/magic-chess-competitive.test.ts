/**
 * عقد Magic Chess Competitive — Phase 4 (Master Spec) — static:
 *   - db/127: بطولات Arena (فوز 3 · تعادل 1) + قفل lazy + متصدرون أسبوعي.
 *   - الألقاب Bronze → Magic Legend في lib.
 *   - صفحة البطولات + الألقاب في الواجهات.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { CHESS_RANKS, rankFor } from "@/lib/games/chess/online";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("db/127-chess-competitive.sql");
const tournamentsPage = read("app/games/chess/tournaments/page.tsx");
const leaderboardPage = read("app/games/chess/leaderboard/page.tsx");
const onlinePage = read("app/games/chess/online/page.tsx");

describe("db/127 — البطولات والحماية", () => {
  it("الجدولان موجودان والقراءة عامة والكتابة RPCs بس", () => {
    expect(sql).toContain("create table if not exists public.chess_tournaments");
    expect(sql).toContain("create table if not exists public.chess_tournament_players");
    expect(sql).toContain("create policy \"chess_tournaments_read\" on public.chess_tournaments");
    expect(sql).toContain("create policy \"chess_tournament_players_read\" on public.chess_tournament_players");
    // مفيش أي policy كتابة — الإدراج/التحديث من security definer فقط
    expect(sql).not.toMatch(/for (insert|update|all)[^;]*on public\.chess_tournaments?_?p?l?a?y?e?r?s?[^;]*;/);
  });

  it("إنشاء بطولة: فئة صحيحة + مدة 1..72 + المنشئ مشترك تلقائيًا", () => {
    expect(sql).toContain("create or replace function public.chess_tournament_create");
    expect(sql).toContain("p_duration_hours < 1 or p_duration_hours > 72");
    expect(sql).toContain("BAD_DURATION");
    expect(sql).toContain("values (tid, uid) on conflict do nothing");
  });

  it("الانضمام للبطولات الشغالة بس", () => {
    expect(sql).toContain("t.status <> 'active' or t.ends_at < now() then raise exception 'TOURNAMENT_CLOSED'");
  });

  it("نقاط Arena في chess_finish_game — فوز 3 · تعادل 1 · خسارة 0", () => {
    expect(sql).toContain("points = points + case when p_result = 'draw' then 1");
    expect(sql).toContain("then 3");
    // النقاط بتحصل فقط في بطولة نشطة بنفس فئة المباراة
    expect(sql).toContain("t.status = 'active'");
    expect(sql).toContain("t.category = g.category");
  });

  it("القفل lazy — أول قراءة بعد المدة بتقفل البطولة", () => {
    expect(sql).toContain("set status = 'finished'");
    expect(sql).toContain("ends_at < now()");
  });

  it("متصدرين أسبوعي — آخر ٧ أيام بنفس نظام النقاط", () => {
    expect(sql).toContain("create or replace function public.chess_top_weekly");
    expect(sql).toContain("interval '7 days'");
    expect(sql).toContain("g.status = 'finished' and g.rated and g.category = p_category");
  });

  it("الدوال التقييمية revoked من anon — authenticated بس", () => {
    for (const fn of [
      "chess_tournament_list()",
      "chess_tournament_standings(uuid)",
      "chess_top_weekly(text)",
    ]) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon`);
    }
  });
});

describe("الألقاب — Bronze → Magic Legend", () => {
  it("٨ ألقاب بعتبات متصاعدة", () => {
    expect(CHESS_RANKS).toHaveLength(8);
    for (let i = 1; i < CHESS_RANKS.length; i++) {
      expect(CHESS_RANKS[i].min).toBe(CHESS_RANKS[i - 1].max + 1);
    }
    expect(CHESS_RANKS[0].id).toBe("bronze");
    expect(CHESS_RANKS[CHESS_RANKS.length - 1].id).toBe("legend");
  });

  it("rankFor — الرينج 1200 المبدئي = فضي، والحدود شغالة", () => {
    expect(rankFor(1200).id).toBe("silver");
    expect(rankFor(100).id).toBe("bronze");
    expect(rankFor(1350).id).toBe("gold");
    expect(rankFor(1750).id).toBe("diamond");
    expect(rankFor(2400).id).toBe("legend");
    expect(rankFor(5).id).toBe("bronze"); // أقل من 100 — برونز
    expect(rankFor(99999).id).toBe("legend");
  });
});

describe("الواجهات — Phase 4", () => {
  it("صفحة البطولات: إنشاء + انضمام + ترتيب حي + عداد وقت", () => {
    expect(tournamentsPage).toContain('rpc("chess_tournament_create"');
    expect(tournamentsPage).toContain('rpc("chess_tournament_join"');
    expect(tournamentsPage).toContain('rpc("chess_tournament_standings"');
    expect(tournamentsPage).toContain('rpc("chess_tournament_list"');
    expect(tournamentsPage).toContain("فوز 3 · تعادل 1");
  });

  it("صفحة المتصدرين فيها قسم أسبوعي + ألقاب في القايمة", () => {
    expect(leaderboardPage).toContain('rpc("chess_top_weekly"');
    expect(leaderboardPage).toContain("rankFor(r.rating)");
    expect(leaderboardPage).toContain('"/games/chess/tournaments"');
  });

  it("صفحة الأونلاين تعرض لقبي", () => {
    expect(onlinePage).toContain("rankFor(ratingFor(tc.category)");
  });
});
