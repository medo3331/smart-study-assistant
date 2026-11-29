/**
 * عقد Magic Chess Social — Phase 3 (Master Spec) — static:
 *   - db/126: chess_rooms + سياسة spectate + RPCs (غرف/ريماتش/متصدرين/مباشر).
 *   - BoardView المشترك في الصفحات.
 *   - تبويب الغرف (كود/لينك) + ريماتش + صفحة المتصدرين والمشاهدة.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");
const sql = read("db/126-chess-social.sql");
const onlinePage = read("app/games/chess/online/page.tsx");
const leaderboardPage = read("app/games/chess/leaderboard/page.tsx");
const boardView = read("app/games/chess/BoardView.tsx");

import { describe, it, expect } from "vitest";

describe("db/126 — الغرف والحماية", () => {
  it("chess_rooms موجودة بكود فريد وRLS للأعضاء بس", () => {
    expect(sql).toContain("create table if not exists public.chess_rooms");
    expect(sql).toContain("code text not null unique");
    expect(sql).toContain("alter table public.chess_rooms enable row level security");
    expect(sql).toContain("create policy \"chess_rooms_members_read\" on public.chess_rooms");
    expect(sql).toContain("auth.uid() = host or auth.uid() = guest");
  });

  it("المشاهدة: سياسة spectate بدل سياسة اللاعبين-بس", () => {
    expect(sql).toContain("add column if not exists spectate boolean not null default true");
    expect(sql).toContain("drop policy if exists \"chess_games_players_read\" on public.chess_games");
    expect(sql).toContain("create policy \"chess_games_spectate_read\" on public.chess_games");
    expect(sql).toContain("spectate = true or auth.uid() = white or auth.uid() = black");
  });

  it("دورة الغرفة: إنشاء بكود فريد + انضمام بإنشاء مباراة فورًا + رفض/إلغاء", () => {
    expect(sql).toContain("create or replace function public.chess_room_create");
    expect(sql).toContain("create or replace function public.chess_room_poll");
    expect(sql).toContain("create or replace function public.chess_room_decline");
    expect(sql).toContain("create or replace function public.chess_room_cancel");
    expect(sql).toContain("create or replace function public.chess_room_by_code");
    // المباراة بتتعمل بحالة ابتدائية وألوان عشوائية
    expect(sql).toContain("public.chess_initial_state()");
    expect(sql).toContain("random() < 0.5");
    // الغرفة المليانة/المقفولة مرفوضة
    expect(sql).toContain("ROOM_FULL");
    expect(sql).toContain("ROOM_CLOSED");
  });

  it("Rematch — للاعب مباراة خلصت، بنفس الإعدادات", () => {
    expect(sql).toContain("create or replace function public.chess_rematch");
    expect(sql).toContain("g.status <> 'finished' then raise exception 'GAME_NOT_FINISHED'");
    expect(sql).toContain("case when uid = g.white then g.black else g.white end");
  });

  it("المتصدرون والمباشر — security definer و revoked من anon", () => {
    expect(sql).toContain("create or replace function public.chess_top_players");
    expect(sql).toContain("create or replace function public.chess_live_games()");
    expect(sql).toContain("revoke all on function public.chess_top_players(text) from public, anon");
    expect(sql).toContain("revoke all on function public.chess_live_games() from public, anon");
    expect(sql).toContain("left join public.social_profiles");
    expect(sql).toContain("g.status = 'active' and g.spectate = true");
  });
});

describe("الواجهات — Phase 3", () => {
  it("صفحة الأونلاين: تبويب غرفة + كود + لينك دعوة + ريماتش", () => {
    expect(onlinePage).toContain('rpc("chess_room_create"');
    expect(onlinePage).toContain('rpc("chess_room_poll"');
    expect(onlinePage).toContain('rpc("chess_room_by_code"');
    expect(onlinePage).toContain('rpc("chess_room_cancel"');
    expect(onlinePage).toContain('rpc("chess_rematch"');
    expect(onlinePage).toContain("?room=");
    expect(onlinePage).toContain("copied");
  });

  it("صفحة المتصدرين: top players لكل الفئات + مباريات مباشرة + مشاهدة", () => {
    expect(leaderboardPage).toContain('rpc("chess_top_players"');
    expect(leaderboardPage).toContain('rpc("chess_live_games"');
    expect(leaderboardPage).toContain("BoardView");
    expect(leaderboardPage).toContain("spectating");
  });

  it("BoardView مشترك بين صفحة اللعب والأونلاين (سلاسة موحدة)", () => {
    expect(boardView).toContain("export default function BoardView");
    expect(read("app/games/chess/page.tsx")).toContain("from \"@/app/games/chess/BoardView\"");
    expect(onlinePage).toContain("from \"@/app/games/chess/BoardView\"");
  });
});
