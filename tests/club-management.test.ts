/**
 * عقد Club Management 🏋️ (db/139 — Football Universe Phase 3 جزء ١):
 *   - football_train: تكلفة من السيرفر (١٠٠ + ٥×(Overall-٥٠))، كسب ١–٣
 *     على السمّة و+١ Overall، ووقف تام عند الـ Potential.
 *   - football_scout_youth: مواهب شباب ١٦–١٨ سنة بـ Potential عالي.
 *   - سجل التدريب بجدول مالك-بس، والخصم في coin_ledger (spend) — مفيش
 *     مصدر كسب جديد.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "139-club-management.sql"), "utf8").replace(/\r\n/g, "\n");
const trainingPage = readFileSync(join(root, "app", "games", "football", "training", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const clubPage = readFileSync(join(root, "app", "games", "football", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/139 — الجداول والصلاحيات", () => {
  it("سجل التدريب موجود بـ RLS مالك-بس", () => {
    expect(sql).toContain("create table if not exists public.football_training_log");
    expect(sql).toContain("alter table public.football_training_log enable row level security");
    expect(sql).toMatch(/football_training_owner_all[\s\S]*?using \(auth\.uid\(\) = user_id\)/);
  });

  it("الدالتان security definer ومتسحوبة من public", () => {
    for (const fn of ["football_train", "football_scout_youth"]) {
      const i = sql.indexOf(`create or replace function public.${fn}(`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 600), fn).toContain("security definer");
    }
    expect(sql).toContain("revoke all on function public.football_train(uuid, text) from public");
    expect(sql).toContain("revoke all on function public.football_scout_youth() from public");
  });
});

describe("db/139 — قواعد التدريب", () => {
  it("وقف التام عند الـ Potential", () => {
    expect(sql).toContain("if v_p.overall >= v_p.potential then");
    expect(sql).toContain("وصل إمكانياته القصوى");
  });

  it("التكلفة من السيرفر: ١٠٠ + ٥×(Overall-٥٠) — الواجهة للعرض بس", () => {
    expect(sql).toContain("v_cost := 100 + greatest(0, v_p.overall - 50) * 5");
    expect(trainingPage).toContain("const baseCost = 100 + Math.max(0, p.overall - 50) * 5;");
  });

  it("الكسب ١–٣ والسمّة متعدّيش ٩٩", () => {
    expect(sql).toContain("v_gain := 1 + floor(random() * 3)::int");
    expect(sql).toContain("v_gain := least(v_gain, 99 - v_stat_val)");
  });

  it("قفل المحفظة + خصم في السجل (spend) — مفيش مصدر كسب جديد", () => {
    expect(sql).toContain("perform 1 from public.coin_wallets where user_id = v_uid for update");
    expect(sql).toContain("'football_train'");
    expect(sql).toContain("'football_scout'");
    expect(sql).not.toContain("award_coins(");
  });

  it("الأكاديمية: شباب ١٦–١٨ بـ Potential أعلى، والموهبة النادرة قليلة", () => {
    expect(sql).toContain("16 + floor(random() * 3)::int");
    expect(sql).toContain("v_new_overall + 14 + floor(random() * 12)::int");
    expect(sql).toContain("when v_roll < 0.55 then 'common'");
  });
});

describe("الواجهة — صفحة التدريب", () => {
  it("كل الكتابة عبر RPCs", () => {
    expect(trainingPage).toContain('rpc("football_train"');
    expect(trainingPage).toContain('rpc("football_scout_youth"');
    expect(trainingPage).not.toMatch(/\.update\(|\.insert\(|\.delete\(/);
  });

  it("كارت التدريب فعلي في dashboard النادي", () => {
    expect(clubPage).toContain('href="/games/football/training"');
  });
});
