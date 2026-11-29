/**
 * عقد Penalty Duel ⚽🥊 (db/145 — Magic Penalty Phase 2 completion):
 *   - جدول football_penalty_challenges بـ RLS: قراءة للطرفين، كتابة للمالك
 *     بس، ومفيش update/delete مباشر (التحولات كلها عبر RPCs).
 *   - ٣ RPCs security definer: إنشاء (سقف ٣ مفتوحة + ٠–٥ أهداف + صداقة
 *     للموجّه)، قائمة المفتوحة، إجابة بحسم على السيرفر (تعادل → قرعة موثقة).
 *   - ممنوع الاقتصاد: مفيش coin_ledger ولا award_coins في المرحلة دي.
 *   - الواجهة: تبويبات (لعبة/تحديات)، الأوضاع القديمة زي ما هي، كل الجديد
 *     عبر .rpc فقط.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "145-penalty-duel.sql"), "utf8").replace(/\r\n/g, "\n");
const duelLib = readFileSync(join(root, "lib", "games", "football-duel.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "penalty", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/145 — الجدول والصلاحيات", () => {
  it("جدول التحديات موجود بالأعمدة المطلوبة", () => {
    expect(sql).toContain("create table if not exists public.football_penalty_challenges");
    for (const col of ["challenger_id", "challenged_id", "challenger_goals", "challenger_shots", "challenged_goals", "status", "winner_id", "answered_at"]) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain("check (status in ('open','answered','done'))");
  });

  it("RLS مفعّل — قراءة للطرفين وكتابة للمالك بس، ومفيش تحديث/حذف مباشر", () => {
    expect(sql).toContain("alter table public.football_penalty_challenges enable row level security");
    expect(sql).toMatch(/participants read[\s\S]*?using \(auth\.uid\(\) = challenger_id or auth\.uid\(\) = challenged_id\)/);
    expect(sql).toMatch(/challenger insert[\s\S]*?with check \(auth\.uid\(\) = challenger_id\)/);
    // التحولات (إجابة/حسم) عبر RPCs بس
    expect(sql).not.toMatch(/create policy[^;]*for update[\s\S]*?football_penalty_challenges[\s\S]*?using/);
    expect(sql).not.toMatch(/create policy[^;]*for delete/);
  });

  it("الثلاث RPCs security definer ومتسحوبة من public ومتمنوحة لـ authenticated", () => {
    for (const fn of [
      "football_penalty_challenge_create(int, uuid)",
      "football_penalty_challenge_open()",
      "football_penalty_challenge_answer(uuid, int)",
    ]) {
      const bare = fn.split("(")[0];
      const i = sql.indexOf(`create or replace function public.${bare}(`);
      expect(i, bare).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 600), bare).toContain("security definer");
      expect(sql).toContain(`revoke all on function public.${fn} from public`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });
});

describe("db/145 — قواعد اللعبة", () => {
  it("الإنشاء: أهداف ٠–٥ وسقف ٣ تحديات مفتوحة", () => {
    expect(sql).toContain("p_goals is null or p_goals < 0 or p_goals > 5");
    expect(sql).toContain("v_open >= 3");
    expect(sql).toContain("٣ تحديات مفتوحة");
  });

  it("التحدي الموجّه: لأصحابك بس ومش لنفسك", () => {
    expect(sql).toContain("public.friendships f");
    expect(sql).toContain("ماتتحداش نفسك");
    expect(sql).toContain("لأصدقائك بس");
  });

  it("الإجابة: رفض جواب نفسك/المكرر/غير المستهدف، والحسم أهداف أكثر يكسب", () => {
    expect(sql).toContain("if v_row.challenger_id = v_uid then");
    expect(sql).toContain("if v_row.status <> 'open' then");
    expect(sql).toContain("if v_row.challenged_id is not null and v_row.challenged_id <> v_uid then");
    expect(sql).toContain("if p_goals > v_row.challenger_goals then");
    expect(sql).toContain("status = 'done'");
    expect(sql).toContain("winner_id = v_winner");
  });

  it("التعادل → موت مفاجئ مبسّط: قرعة عشوائية موثقة على السيرفر", () => {
    expect(sql).toContain("case when random() < 0.5 then v_uid else v_row.challenger_id end");
    expect(sql).toContain("coin_flip");
  });

  it("اقتصاد ممنوع: مفيش كوينز في التحدي — والمصدر المستقبلي موثق كتعليق", () => {
    expect(sql).not.toContain("award_coins(");
    expect(sql).not.toContain("insert into public.coin_ledger");
    expect(sql).not.toContain("coin_source_rules (");
    expect(sql).toContain("penalty_duel_win");
  });
});

describe("lib/games/football-duel.ts", () => {
  it("أنواع الصفوف والثوابت موجودة", () => {
    for (const t of ["PenaltyDuelOpenRow", "PenaltyDuelCreateResult", "PenaltyDuelAnswerResult", "PenaltyDuelStatus"]) {
      expect(duelLib).toContain(`type ${t}`);
    }
    expect(duelLib).toContain("PENALTY_DUEL_SHOTS = 5");
    expect(duelLib).toContain("PENALTY_DUEL_MAX_OPEN = 3");
    expect(duelLib).toContain("coin_flip");
  });
});

describe("الواجهة — صفحة Magic Penalty", () => {
  it("الأوضاع القديمة الأربعة زي ما هي", () => {
    expect(page).toContain('type Mode = "shootout" | "sudden" | "keeper" | "daily" | "duel"');
    for (const m of ['id: "shootout"', 'id: "sudden"', 'id: "keeper"', 'id: "daily"']) {
      expect(page).toContain(m);
    }
    expect(page).toContain('rpc("arcade_submit_score"');
  });

  it("الجديد كله عبر .rpc — مفيش وصول مباشر لجدول التحديات", () => {
    expect(page).toContain('rpc("football_penalty_challenge_create"');
    expect(page).toContain('rpc("football_penalty_challenge_open"');
    expect(page).toContain('rpc("football_penalty_challenge_answer"');
    expect(page).not.toContain('.from("football_penalty_challenges")');
  });

  it("تبويبات (لعبة/تحديات) + زرار النشر والرد", () => {
    expect(page).toContain("🥊 انشر التحدي");
    expect(page).toContain("العب ورد");
    expect(page).toContain('setTab("duels")');
    expect(page).not.toContain('"football_penalty_challenges"');
    expect(page).toContain("DuelsPanel");
  });

  it("نظام الأصدقاء مستخدم لاختيار الخصم (db/100)", () => {
    expect(page).toContain('rpc("list_community_friends")');
  });
});
