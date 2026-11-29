/**
 * عقد دوري Magic الأسبوعي 🏆 (db/125) — static:
 *   - دالتين security definer: magic_weekly_league + my_weekly_league_rank.
 *   - المصدر coin_ledger earn فقط — والكلاينت ممنوع من public/anon.
 *   - أيام المذاكرة من day_done بس (server-truth — مش مجرد فتح الصفحة).
 *   - الأسبوع من date_trunc('week') — الاثنين بداية زي Duolingo.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "125-magic-league.sql"), "utf8").replace(/\r\n/g, "\n");

describe("دوري Magic الأسبوعي (db/125)", () => {
  it("لوحة الدوري — security definer بترجع الترتيب والاسم وis_you", () => {
    expect(sql).toContain("create or replace function public.magic_weekly_league(p_limit int default 20)");
    expect(sql).toContain("row_number() over (order by agg.coins desc, agg.study_days desc");
    expect(sql).toContain("(agg.user_id = auth.uid()) as is_you");
  });

  it("المصدر coin_ledger earn بس — وأيام المذاكرة من day_done", () => {
    expect(sql).toContain("from public.coin_ledger l");
    expect(sql).toContain("l.source_type = 'earn'");
    expect(sql).toContain("l.source = 'day_done'");
  });

  it("الأسبوع من الاثنين (date_trunc week) وأيام القاهرة للتجميع اليومي", () => {
    expect(sql).toContain("date_trunc('week', now())");
    expect(sql).toContain("'Africa/Cairo'");
  });

  it("الصلاحيات: authenticated بس — وpublic/anon مشطوبين", () => {
    expect(sql).toContain("grant execute on function public.magic_weekly_league(int) to authenticated");
    expect(sql).toContain("grant execute on function public.my_weekly_league_rank() to authenticated");
    expect(sql).toContain("revoke all on function public.magic_weekly_league(int) from public, anon");
    expect(sql).toContain("revoke all on function public.my_weekly_league_rank() from public, anon");
  });

  it("ترتيبك الخاص — نافذة rank على كل الصفوف وصفك أنت بس", () => {
    expect(sql).toContain("create or replace function public.my_weekly_league_rank()");
    expect(sql).toContain("row_number() over (");
    expect(sql).toContain("where agg.user_id = auth.uid()");
  });

  it("حد أقصى ١٠٠ صف — وmفيش صفوف كوينز صفر (having > 0)", () => {
    expect(sql).toContain("least(coalesce(p_limit, 20), 100)");
    expect(sql).toContain("having coalesce(sum(l.amount) filter (where l.amount > 0), 0) > 0");
  });
});
