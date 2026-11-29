/**
 * عقد برامج التدريب الأسبوعية 📋 (db/150 — OSM-style programs):
 *   - football_training_programs: برنامج الأسبوع لكل نادي — RLS مالك-بس.
 *   - football_program_set / football_train_program / football_program_get:
 *     security definer + revoke/grant — والكوينز بتتخصم من السيرفر
 *     (source 'football_train_program' spend) — مفيش award_coins.
 *   - football_train الموجودة في db/139/146 متبقّية زي ما هي — الدالة الجديدة
 *     مستقلة ومفيش أي تعديل عليها.
 *   - سقف ٣٠ جلسة برنامج/أسبوع لكل نادي + تأثيرات البرامج الأربعة مطابقة SQL↔lib.
 *   - الواجهة: RPC-only للتغييرات الجديدة.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  PROGRAMS, FOOTBALL_PROGRAM_IDS, FOOTBALL_PROGRAM_WEEKLY_CAP,
  programStatBonus, programCost,
  type FootballProgram,
} from "@/lib/games/football-programs";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "150-programs.sql"), "utf8").replace(/\r\n/g, "\n");
const sql139 = readFileSync(join(root, "db", "139-club-management.sql"), "utf8").replace(/\r\n/g, "\n");
const trainingPage = readFileSync(join(root, "app", "games", "football", "training", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/150 — الجداول والصلاحيات", () => {
  it("جدول football_training_programs: البرامج الأربعة بـ check constraint", () => {
    expect(sql).toContain("create table if not exists public.football_training_programs");
    expect(sql).toContain("check (program in ('balanced','attacking','defensive','fitness'))");
    expect(sql).toContain("week_started_at timestamptz not null default now()");
  });

  it("RLS مالك-بس (النادي تابع لمستخدم الجلسة)", () => {
    expect(sql).toContain("alter table public.football_training_programs enable row level security");
    expect(sql).toMatch(/football_training_programs_owner_all[\s\S]*?c\.user_id = auth\.uid\(\)/);
  });

  it("الدوال الثلاثة security definer", () => {
    for (const fn of ["football_program_set", "football_train_program", "football_program_get"]) {
      const i = sql.indexOf(`create or replace function public.${fn}(`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 700), fn).toContain("security definer");
    }
  });

  it("revoke من public + grant لـ authenticated", () => {
    expect(sql).toContain("revoke all on function public.football_program_set(text) from public");
    expect(sql).toContain("revoke all on function public.football_train_program(uuid, text) from public");
    expect(sql).toContain("revoke all on function public.football_program_get() from public");
    expect(sql).toContain("grant execute on function public.football_program_set(text) to authenticated");
    expect(sql).toContain("grant execute on function public.football_train_program(uuid, text) to authenticated");
    expect(sql).toContain("grant execute on function public.football_program_get() to authenticated");
  });

  it("football_train الأصلية متبقّية زي ما هي — مفيش أي تعديل عليها في db/150", () => {
    // الدالة الجديدة مستقلة: مفيش redefine لـ football_train نفسها
    expect(sql).not.toMatch(/function public\.football_train\(/);
    // القواعد الأصلية في db/139 متبقّية زي ما هي
    expect(sql139).toContain("v_cost := 100 + greatest(0, v_p.overall - 50) * 5");
    expect(sql139).toContain("'football_train'");
  });
});

describe("db/150 — قواعد جلسة البرنامج", () => {
  it("نفس قواعد football_train: تكلفة من السيرفر + وقف عند الـ Potential + قفل المحفظة", () => {
    const i = sql.indexOf("create or replace function public.football_train_program");
    const body = sql.slice(i, sql.indexOf("revoke all on function public.football_train_program", i));
    expect(body).toContain("greatest(0, v_p.overall - 50) * 5");
    expect(body).toContain("if v_p.overall >= v_p.potential then");
    expect(body).toContain("وصل إمكانياته القصوى");
    expect(body).toContain("perform 1 from public.coin_wallets where user_id = v_uid for update");
    expect(body).toContain("v_gain := 1 + floor(random() * 3)::int");
    expect(body).toContain("v_gain := least(v_gain, 99 - v_stat_val)");
  });

  it("الإرهاق <٤٠ يقيد الكسب لـ١ + التدريب بياخصم ٣ من اللياقة", () => {
    const i = sql.indexOf("create or replace function public.football_train_program");
    const body = sql.slice(i, sql.indexOf("revoke all on function public.football_train_program", i));
    expect(body).toContain("if coalesce(v_p.fatigue, 100) < 40 then v_gain := least(v_gain, 1); end if;");
    expect(body).toContain("set fatigue = greatest(10, coalesce(fatigue, 100) - 3)");
  });

  it("تأثير البرامج: attacking spd/sho/dri — defensive def/phy/gk — fitness كلفة -٢٥٪ حد أدنى ٥٠", () => {
    expect(sql).toContain("v_program = 'attacking' and p_stat in ('spd','sho','dri')");
    expect(sql).toContain("v_program = 'defensive' and p_stat in ('def','phy','gk')");
    expect(sql).toContain("v_program = 'fitness' then");
    expect(sql).toContain("greatest(50, round(v_base * 0.75)::int)");
    // مفيش بونص لـ balanced/fitness
    expect(sql).not.toContain("v_program = 'balanced' and");
    expect(sql).not.toContain("v_program = 'fitness' and p_stat");
  });

  it("السقف الأسبوعي: ٣٠ جلسة برنامج لكل نادي — العدّ بفلتر زمني على الأسبوع", () => {
    expect(sql).toContain("if v_used >= 30 then");
    expect(sql).toContain("خلصت جلسات البرنامج للأسبوع");
    expect(sql).toMatch(/source = 'football_train_program'[\s\S]*?created_at >= v_week/);
    // اللف الأسبوعي: أسبوع عدّى ٧ أيام → عدّاد جديد
    expect(sql).toMatch(/week_started_at < now\(\) - interval '7 days'/);
  });

  it("الخصم في coin_ledger (source 'football_train_program' spend) — مفيش award_coins", () => {
    expect(sql).toContain("'football_train_program', -v_cost, 'spend'");
    expect(sql).not.toContain("award_coins(");
    expect(sql).not.toContain("coin_source_rules");
  });

  it("غياب البرنامج = balanced", () => {
    expect(sql).toContain("v_program := 'balanced'");
  });
});

describe("العقد — lib ↔ SQL", () => {
  it("البرامج الأربعة بنفس الـ ids", () => {
    expect(FOOTBALL_PROGRAM_IDS).toEqual(["balanced", "attacking", "defensive", "fitness"]);
    for (const id of FOOTBALL_PROGRAM_IDS) {
      expect(sql).toContain(`'${id}'`);
      expect(PROGRAMS[id].label.length).toBeGreaterThan(0);
    }
  });

  it("السمات المتأثرة مطابقة لـ db/150", () => {
    expect(PROGRAMS.attacking.stats).toEqual(["spd", "sho", "dri"]);
    expect(PROGRAMS.defensive.stats).toEqual(["def", "phy", "gk"]);
    expect(PROGRAMS.balanced.stats).toEqual([]);
    expect(PROGRAMS.fitness.stats).toEqual([]);
    expect(programStatBonus("attacking", "spd")).toBe(1);
    expect(programStatBonus("attacking", "def")).toBe(0);
    expect(programStatBonus("defensive", "gk")).toBe(1);
    expect(programStatBonus("defensive", "sho")).toBe(0);
    expect(programStatBonus("balanced", "spd")).toBe(0);
    expect(programStatBonus("fitness", "spd")).toBe(0);
  });

  it("تكلفة fitness -٢٥٪ بحد أدنى ٥٠ — نفس معادلة السيرفر", () => {
    expect(PROGRAMS.fitness.costFactor).toBe(0.75);
    expect(programCost(100, "fitness")).toBe(75);
    expect(programCost(60, "fitness")).toBe(50); // الحد الأدنى ٥٠
    expect(programCost(100, "balanced")).toBe(100);
    expect(programCost(200, "attacking")).toBe(200);
  });

  it("السقف الأسبوعي ٣٠ مطابق", () => {
    expect(FOOTBALL_PROGRAM_WEEKLY_CAP).toBe(30);
  });
});

describe("الواجهة — صفحة التدريب", () => {
  it("كل التغييرات الجديدة عبر RPCs — مفيش insert/update/delete", () => {
    expect(trainingPage).toContain('rpc("football_program_set"');
    expect(trainingPage).toContain('rpc("football_train_program"');
    expect(trainingPage).toContain('rpc("football_program_get")');
    expect(trainingPage).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });

  it("بانر برنامج الأسبوع: ٤ برامج كبيرة data-active مع وصف وتأثير", () => {
    expect(trainingPage).toContain("برنامج الأسبوع");
    expect(trainingPage).toContain("data-active={active}");
    expect(trainingPage).toContain("FOOTBALL_PROGRAM_IDS");
    expect(trainingPage).toContain("PROGRAMS[activeProgram].label");
  });

  it("عداد الجلسات المتبقية معروض", () => {
    expect(trainingPage).toContain("sessionsLeft");
    expect(trainingPage).toContain("FOOTBALL_PROGRAM_WEEKLY_CAP");
  });

  it("مؤشرات حالة اللاعب: لياقة/معنويات/فورمة بألوان أخضر/ذهبي/أحمر", () => {
    expect(trainingPage).toContain("💪");
    expect(trainingPage).toContain("🙂");
    expect(trainingPage).toContain("🔥");
    expect(trainingPage).toContain("stateColor");
    expect(trainingPage).toMatch(/fatigue.*morale.*form|\bfatigue\b/);
  });

  it("زر التدريب العادي (football_train) يفضل موجود — وزر التدريب بالبرنامج بجانبه لما البرنامج نشط", () => {
    // التدريب العادي شغال دايمًا
    expect(trainingPage).toContain('rpc("football_train"');
    // في balanced زر واحد بس — التدريب بالبرنامج مربوط بـ programActive
    expect(trainingPage).toContain("const programActive = activeProgram !== \"balanced\";");
    expect(trainingPage).toMatch(/programActive && \(/);
  });
});
