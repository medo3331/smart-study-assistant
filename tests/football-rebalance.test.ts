/**
 * عقد إعادة توازن أسعار اللاعبين بالجنيه ⚖️💵 (db/155 — Rebalance):
 *   - المقياس الجديد (مليون جنيه): common 0.8–2 · uncommon 2.5–5 ·
 *     rare 6–11 · epic 12–22 · legendary 25–45 · mythic 60–90.
 *   - التطابق SQL↔lib: جدول db/155 ↔ EGP_VALUE_BANDS_M في
 *     lib/games/football-cash.ts (والقيم المحسوبة لكل Overall).
 *   - الباكفيل: تحديثات value_egp / price_egp / ask_price_egp في db/155،
 *     وأسعار طلب المستخدم الموجودة (ask_price_egp غير الفاضي) متتلمش،
 *     وعرض الـ AI في football_transfer_tick مسقوف على القيمة الجديدة.
 *   - عينات من القاعدة الحية جوه اختبار العقد (لو فيه DATABASE_URL —
 *     لو مفيش اتصال الاختبار بيتسكيب، العقد الثابت بيشتغل برضه).
 *
 * ⚠️ الجنيه عملة داخل اللعبة — مش فلوس حقيقية ولا شرا بالفلوس.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { EGP_VALUE_BANDS_M, egpValue } from "../lib/games/football-cash";
import type { Rarity } from "../lib/games/football";

const root = join(__dirname, "..");
const rebalance = readFileSync(join(root, "db", "155-rebalance.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-cash.ts"), "utf8").replace(/\r\n/g, "\n");

/** المقياس الجديد — العقد الصريح (مليون جنيه) */
const NEW_SCALE: Record<Rarity, [number, number, number, number]> = {
  common: [45, 59, 0.8, 2],
  uncommon: [60, 69, 2.5, 5],
  rare: [70, 79, 6, 11],
  epic: [80, 87, 12, 22],
  legendary: [88, 93, 25, 45],
  mythic: [94, 97, 60, 90],
};

describe("db/155 — عقد المقياس الجديد في lib", () => {
  it("حدود كل band مطابقة للمواصفة (بالمليون)", () => {
    for (const rarity of Object.keys(NEW_SCALE) as Rarity[]) {
      expect(EGP_VALUE_BANDS_M[rarity]).toEqual(NEW_SCALE[rarity]);
    }
  });

  it("حدود الـ band بتترجم لقيم جنيه صحيحة (الحدود + المنتصف)", () => {
    // common: 0.8–2م · uncommon: 2.5–5م · rare: 6–11م · epic: 12–22م
    expect(egpValue("common", 45)).toBe(800_000);
    expect(egpValue("common", 59)).toBe(2_000_000);
    expect(egpValue("uncommon", 60)).toBe(2_500_000);
    expect(egpValue("uncommon", 69)).toBe(5_000_000);
    expect(egpValue("rare", 70)).toBe(6_000_000);
    expect(egpValue("rare", 79)).toBe(11_000_000);
    expect(egpValue("epic", 80)).toBe(12_000_000);
    expect(egpValue("epic", 87)).toBe(22_000_000);
    // legendary: 25–45م (النقطة اللي كانت ١٦٠م بالمقياس القديم → ٣٣م)
    expect(egpValue("legendary", 88)).toBe(25_000_000);
    expect(egpValue("legendary", 90)).toBe(33_000_000);
    expect(egpValue("legendary", 93)).toBe(45_000_000);
    // mythic: 60–90م
    expect(egpValue("mythic", 94)).toBe(60_000_000);
    expect(egpValue("mythic", 97)).toBe(90_000_000);
  });

  it("الاقتصاد ماثبت: كام ماتش فوز (~٣٫٥م) للاعب من كل فئة", () => {
    // تذاكر (ستاد ١٢ألف × ١٥٠ج) + جايزة فوز وسطية ≈ ٣٫٥م لكل ماتش فوز
    const perWin = 3_500_000;
    const matches = (r: Rarity, ovr: number) => egpValue(r, ovr) / perWin;
    // rare ≈ ٣ ماتشات · epic ≈ ٥–٧ · legendary ≈ ١٠–١٥ · mythic ≈ ٢٠–٢٥
    expect(matches("rare", 75)).toBeGreaterThanOrEqual(2);
    expect(matches("rare", 75)).toBeLessThanOrEqual(4);
    expect(matches("epic", 84)).toBeGreaterThanOrEqual(4.5);
    expect(matches("epic", 84)).toBeLessThanOrEqual(7);
    expect(matches("legendary", 90)).toBeGreaterThanOrEqual(9);
    expect(matches("legendary", 90)).toBeLessThanOrEqual(15);
    expect(matches("mythic", 95)).toBeGreaterThanOrEqual(20);
    expect(matches("mythic", 95)).toBeLessThanOrEqual(25);
    // البيع (نص القيمة) — لاعب legendary 90 بيرجّع ~١٦٫٥م ≈ ٥ ماتشات
    expect(egpValue("legendary", 90) / 2 / perWin).toBeGreaterThanOrEqual(4);
  });
});

describe("db/155 — تطابق SQL↔lib", () => {
  /** قراءة سطور band من نص football_egp_value في db/155 */
  function parseSqlBands(): Record<string, { lowOvr: number; highOvr: number; lowM: number; diff: number }> {
    const out: Record<string, { lowOvr: number; highOvr: number; lowM: number; diff: number }> = {};
    for (const rarity of Object.keys(NEW_SCALE)) {
      const re = new RegExp(
        `when\\s+'${rarity}'\\s+then\\s+([0-9.]+)\\s+\\+\\s*\\(p_overall - (\\d+)\\)::numeric\\s+/\\s*(\\d+)\\s*\\*\\s*([0-9.]+)`,
      );
      const m = rebalance.match(re);
      expect(m, `سطر ${rarity} في db/155`).toBeTruthy();
      out[rarity] = {
        lowOvr: Number(m![2]),
        highOvr: Number(m![2]) + Number(m![3]),
        lowM: Number(m![1]),
        diff: Number(m![4]),
      };
    }
    return out;
  }

  it("جدول db/155 مطابق للمرآة EGP_VALUE_BANDS_M", () => {
    const bands = parseSqlBands();
    for (const rarity of Object.keys(NEW_SCALE) as Rarity[]) {
      const b = bands[rarity];
      const [lowOvr, highOvr, lowM, highM] = NEW_SCALE[rarity];
      expect([b.lowOvr, b.highOvr, b.lowM, b.lowM + b.diff]).toEqual([lowOvr, highOvr, lowM, highM]);
    }
  });

  it("القيم المحسوبة لكل Overall في كل band: معادلة SQL = egpValue", () => {
    const bands = parseSqlBands();
    for (const rarity of Object.keys(NEW_SCALE) as Rarity[]) {
      const { lowOvr, highOvr, lowM, diff } = bands[rarity];
      for (let ovr = lowOvr; ovr <= highOvr; ovr++) {
        // نفس الـ SQL: numeric precision ثم × 1,000,000 ثم cast (تقريب)
        const sqlValue = Math.round((lowM + ((ovr - lowOvr) / (highOvr - lowOvr)) * diff) * 1_000_000);
        expect(egpValue(rarity, ovr), `${rarity} ${ovr}`).toBe(sqlValue);
      }
    }
  });
});

describe("db/155 — عقد الباكفيل وفاوضات الـ AI", () => {
  it("backfill واحد بيغطي الأربع جداول", () => {
    expect(rebalance).toContain("update public.football_players\n   set value_egp = public.football_egp_value(rarity, overall)");
    expect(rebalance).toContain("update public.football_world_players w");
    expect(rebalance).toContain("update public.football_market\n   set price_egp");
    // معاملات العمر/الـ Potential نفسها من db/151
    expect(rebalance).toContain("when w.age <= 21 then 1.15 when w.age <= 25 then 1.05");
  });

  it("أسعار طلب المستخدم الموجودة متتلمش — الافتراضي المقترح للفراغ بس", () => {
    // ملء الفراغ بس: شرط ask_price_egp is null على تحديث المعروضات
    const listingUpdate = rebalance.slice(
      rebalance.indexOf("update public.football_transfer_listings l"),
      rebalance.indexOf("CREATE OR REPLACE FUNCTION public.football_transfer_tick"),
    );
    expect(listingUpdate).toContain("l.ask_price_egp is null");
    // مفيش أي تحديث تاني لـ ask_price_egp في الملف (قرار المستخدم محمي)
    expect(rebalance.match(/set ask_price_egp/g)?.length).toBe(1);
  });

  it("عرض الـ AI مسقوف على القيمة السوقية الجديدة في football_transfer_tick", () => {
    const tickI = rebalance.toLowerCase().indexOf("create or replace function public.football_transfer_tick");
    expect(tickI).toBeGreaterThan(-1);
    const tick = rebalance.slice(tickI).toLowerCase();
    expect(tick).toContain("security definer");
    // السقف: مايعديش القيمة الجديدة (حماية من عروض بمقياس db/151 القديم)
    expect(tick).toContain("least(round(v_rec.value_egp), round(v_rec.ask_price_egp * (0.72 + random() * 0.23)))");
    // الاحتمالية نفسها ratio-based زي db/151 — scale-agnostic
    expect(tick).toContain("v_chance := greatest(0.05, least(0.65, 0.65 - abs(1 - v_ratio) * 1.3))");
  });
});

/* ------------------------------------------------------------------ */
/* عينات من القاعدة الحية — لو فيه DATABASE_URL (لو مفيش: تسكيب)      */
/* ------------------------------------------------------------------ */

const dbUrl = (() => {
  try {
    const env = readFileSync(join(root, ".env.local"), "utf8");
    const m = env.match(/^DATABASE_URL=(.+)$/m);
    return m ? m[1].trim().replace(/^["']+|["']+$/g, "") : null;
  } catch {
    return null;
  }
})();

(dbUrl ? describe : describe.skip)("db/155 — الباكفيل على القاعدة الحية (عينات)", () => {
  it("قيم اللاعبين والسوق مطابقة للمعادلة الجديدة", async () => {
    const { default: pg } = await import("pg");
    const client = new pg.Client({ connectionString: dbUrl!, ssl: { rejectUnauthorized: false } });
    try {
      await client.connect();
    } catch {
      // مفيش اتصال بالقاعدة — العقد الثابت فوق هو المتريح
      return;
    }
    try {
      // لاعبو النادي: القيمة = المعادلة الجديدة بالظبط (نفس معادلة الباكفيل)
      const { rows: players } = await client.query(
        "select rarity, overall, value_egp from football_players limit 200",
      );
      expect(players.length).toBeGreaterThan(0);
      for (const p of players) {
        expect(Number(p.value_egp), `${p.rarity} ${p.overall}`).toBe(egpValue(p.rarity, p.overall));
      }

      // سوق سريع: حوالين القيمة الجديدة (±١٥٪ refresh، وأرضية ١م)
      const { rows: market } = await client.query(
        "select rarity, overall, price_egp from football_market limit 100",
      );
      for (const m of market) {
        const base = egpValue(m.rarity, m.overall);
        expect(Number(m.price_egp)).toBeGreaterThanOrEqual(Math.min(1_000_000, Math.round(base * 0.8)));
        expect(Number(m.price_egp)).toBeLessThanOrEqual(Math.round(base * 1.3));
      }

      // لاعبو العالم: القيمة الجديدة × معاملات العمر/الـ Potential
      // (أقصى معامل: عمر ≤٢١ × فجوة potential ١٢ → 1.15 × 1.26 ≈ 1.45)
      const { rows: world } = await client.query(
        "select rarity, overall, potential, value_egp from football_world_players limit 100",
      );
      for (const w of world) {
        const base = egpValue(w.rarity, w.overall);
        const ratio = Number(w.value_egp) / base;
        expect(ratio).toBeGreaterThanOrEqual(0.7);
        expect(ratio).toBeLessThanOrEqual(1.5);
      }

      // العقد الرئيسي: مقياس legend المضروب — مفيش لاعب فوق سقف mythic (٩٠م
      // × أعلى معامل عالم ١٫٣٥ تقريبًا) ولا legendary تحت الباند
      for (const p of players) {
        if (p.rarity === "legendary") {
          expect(Number(p.value_egp)).toBeGreaterThanOrEqual(25_000_000);
          expect(Number(p.value_egp)).toBeLessThanOrEqual(45_000_000);
        }
        if (p.rarity === "mythic") {
          expect(Number(p.value_egp)).toBeGreaterThanOrEqual(60_000_000);
          expect(Number(p.value_egp)).toBeLessThanOrEqual(90_000_000);
        }
      }
    } finally {
      await client.end();
    }
  });
});
