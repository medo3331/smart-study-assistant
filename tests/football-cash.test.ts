/**
 * عقد اقتصاد الجنيه المصري في كرة القدم ⚽💵 (db/151 — Cash):
 *   - football_cash_ledger: RLS مالك-بس قراءة — مفيش أي سياسة كتابة
 *     (الكتابة عبر الدوال الـ definer بس، والكلاينت ممنوع).
 *   - football_cash_earn / football_cash_spend: security definer داخلية —
 *     مسحوبة من كل الأدوار (مفيش grant لـ authenticated خالص).
 *   - football_cash_balance / football_market_buy_cash: security definer
 *     متمنوحة لـ authenticated.
 *   - 🔒 قفل محفظة الجنيه (for update) في كل مسار شرا.
 *   - جدول التحويل SQL↔lib متطابق (القيم بالمليون في المرآة).
 *   - ممنوع أي كوينز في مسارات كرة القدم: football_market_buy (كوينز) مقفول.
 *   - الواجهات: RPC-only + الأسعار بصيغة الجنيه.
 *
 * ⚠️ الجنيه عملة داخل اللعبة — مش فلوس حقيقية ولا شرا بالفلوس.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "151-cash.sql"), "utf8").replace(/\r\n/g, "\n");
/** نسخة موحّدة الأحرف للبحث الهيكلي — التعريفات الملصقة من pg_get_functiondef UPPERCASE */
const sqlLc = sql.toLowerCase();
const lib = readFileSync(join(root, "lib", "games", "football-cash.ts"), "utf8").replace(/\r\n/g, "\n");
const marketPage = readFileSync(join(root, "app", "games", "football", "market", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const transfersPage = readFileSync(join(root, "app", "games", "football", "transfers", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const dashboardPage = readFileSync(join(root, "app", "games", "football", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const squadPage = readFileSync(join(root, "app", "games", "football", "squad", "page.tsx"), "utf8").replace(/\r\n/g, "\n");
const trainingPage = readFileSync(join(root, "app", "games", "football", "training", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/151 — جداول الخزينة والـ RLS", () => {
  it("الجدولين موجودين بالأعمدة المطلوبة", () => {
    expect(sql).toContain("create table if not exists public.football_cash_wallets");
    expect(sql).toContain("create table if not exists public.football_cash_ledger");
    for (const col of ["user_id", "source", "amount", "ref_id", "metadata", "created_at"]) {
      expect(sql).toContain(col);
    }
    // amount bigint — موجب كسب / سالب صرف (مفيش صفر)
    expect(sql).toMatch(/amount\s+bigint not null check \(amount <> 0\)/);
  });

  it("RLS مالك-بس قراءة — مفيش سياسة كتابة خالص", () => {
    for (const t of ["football_cash_ledger", "football_cash_wallets"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
      expect(sql).toContain(`create policy "football_cash_${t === "football_cash_wallets" ? "wallets" : "ledger"}: owner reads"`);
    }
    // سياسة قراءة واحدة بس لكل جدول — using بـ auth.uid()
    expect(sql.match(/for select using \(auth\.uid\(\) = user_id\)/g)?.length).toBe(2);
    // ممنوع: أي with check / for all / for insert على جداول الجنيه
    expect(sql).not.toMatch(/on public\.football_cash_ledger[\s\S]{0,80}for (all|insert|update|delete)/);
    expect(sql).not.toMatch(/on public\.football_cash_wallets[\s\S]{0,80}for (all|insert|update|delete)/);
  });

  it("🔒 فهرس فريد (user_id, source, ref_id) — مرة واحدة لكل سبب", () => {
    expect(sql).toContain("create unique index if not exists football_cash_ledger_source_ref_once_idx");
    expect(sql).toContain("on public.football_cash_ledger (user_id, source, ref_id)");
  });

  it("القرار الاقتصادي مثبّت في التعليقات: عملة داخل اللعبة مش فلوس حقيقية", () => {
    expect(sql).toContain("عملة داخل اللعبة");
    expect(sql).toContain("مش فلوس حقيقية");
    expect(lib).toContain("عملة داخل اللعبة");
    expect(lib).toContain("مش فلوس");
  });
});

describe("db/151 — الدوال: definer + صلاحيات", () => {
  it("الدوال الداخلية (earn/spend/opening) security definer وممنوعة على كل الأدوار", () => {
    for (const fn of ["football_cash_earn(text, bigint, text, jsonb)", "football_cash_spend(text, bigint, text, jsonb)", "football_cash_opening()"]) {
      const bare = fn.split("(")[0];
      const i = sqlLc.indexOf(`create or replace function public.${bare}(`);
      expect(i).toBeGreaterThan(-1);
      const head = sqlLc.slice(i, sqlLc.indexOf("as $", i));
      expect(head).toContain("security definer");
      // ممنوع كتابة مباشرة من الواجهة: مفيش grant خالص + revoke صريح من الكل
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated`);
    }
    expect(sql).not.toMatch(/grant execute on function public\.football_cash_earn/);
    expect(sql).not.toMatch(/grant execute on function public\.football_cash_spend/);
    expect(sql).not.toMatch(/grant execute on function public\.football_cash_opening/);
  });

  it("balance و market_buy_cash: security definer متمنوحة لـ authenticated", () => {
    for (const fn of ["football_cash_balance()", "football_market_buy_cash(uuid)"]) {
      const bare = fn.split("(")[0];
      const i = sqlLc.indexOf(`create or replace function public.${bare}(`);
      expect(i).toBeGreaterThan(-1);
      expect(sqlLc.slice(i, sqlLc.indexOf("as $", i))).toContain("security definer");
      expect(sql).toContain(`revoke all on function public.${fn} from public`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });

  it("الكوينز خارج الدوال الجديدة تمامًا — مفيش coin_ledger في مسارات الجنيه", () => {
    // دوال الخزينة الجديدة نفسها ماتلمسش coin_ledger
    const cashCore = sql.slice(sql.indexOf("football_cash_opening()"), sql.indexOf("٤) تحويل القيم"));
    expect(cashCore).not.toContain("coin_ledger");
    expect(cashCore).not.toContain("coin_wallets");
  });

  it("🔒 قفل محفظة الجنيه (for update) في مسار الصرف والشرا", () => {
    // في football_cash_spend
    const spendI = sqlLc.indexOf("create or replace function public.football_cash_spend");
    const spendBody = sql.slice(spendI, sql.indexOf("$function$", spendI) + sql.indexOf("$$;", spendI));
    expect(spendBody).toContain("for update");
    // في شرا السوق السريع بالجنيه (عبر spend) والفاوضة (عبر spend)
    expect(sql).toContain("football_cash_spend('football_buy_cash'");
    expect(sql).toContain("football_cash_spend('football_transfer_buy'");
  });

  it("المصادر مسموحة بقائمة بيضاء — والرصيد مجموع الحركات", () => {
    for (const src of ["club_opening", "football_tickets", "football_match_cash", "football_sell", "football_transfer_sell"]) {
      expect(sql).toContain(`'${src}'`);
    }
    expect(sql).toContain("raise exception 'football_cash_earn: مصدر مش معروف: %', p_source");
  });

  it("رصيد البداية ٣٠م — opening مرة واحدة", () => {
    expect(sql).toContain("30000000");
    expect(sql).toContain("'club_opening'");
  });
});

describe("db/155 rebalance — تحويل القيم SQL↔lib (المقياس الجديد هو العقد)", () => {
  const rebalance = readFileSync(join(root, "db", "155-rebalance.sql"), "utf8").replace(/\r\n/g, "\n");
  /** band بالمليون: [lowOvr, highOvr, lowM, highM] — المقياس الجديد (db/155) */
  const bandLines: Record<string, [number, number, number, number]> = {
    common: [45, 59, 0.8, 2],
    uncommon: [60, 69, 2.5, 5],
    rare: [70, 79, 6, 11],
    epic: [80, 87, 12, 22],
    legendary: [88, 93, 25, 45],
    mythic: [94, 97, 60, 90],
  };

  it("جدول التحويل في football_egp_value مطابق للمرآة في lib", () => {
    for (const [rarity, [lowOvr, highOvr, lowM, highM]] of Object.entries(bandLines)) {
      // السطر في SQL: when 'common'    then 0.8 + (p_overall - 45)::numeric / 14 * 1.2
      const re = new RegExp(
        `when\\s+'${rarity}'\\s+then\\s+${lowM}\\s+\\+\\s*\\(p_overall - ${lowOvr}\\)::numeric\\s+/\\s*(\\d+)\\s*\\*\\s*${highM - lowM}\\b`,
      );
      const m = rebalance.match(re);
      expect(m, `سطر ${rarity} في football_egp_value (db/155)`).toBeTruthy();
      const span = highOvr - lowOvr;
      expect(Number(m![1])).toBe(span);
    }
    // الحاصل × 1,000,000 (جنيه كامل) — جوه الـ case قبل الـ cast
    expect(rebalance).toContain("end * 1000000");
  });

  it("المرآة في lib بنفس أرقام جدول SQL", () => {
    expect(lib).toContain("common: [45, 59, 0.8, 2]");
    expect(lib).toContain("uncommon: [60, 69, 2.5, 5]");
    expect(lib).toContain("rare: [70, 79, 6, 11]");
    expect(lib).toContain("epic: [80, 87, 12, 22]");
    expect(lib).toContain("legendary: [88, 93, 25, 45]");
    expect(lib).toContain("mythic: [94, 97, 60, 90]");
  });

  it("أعمدة value_egp / price_egp / ask_price_egp + backfill في migration واحدة", () => {
    expect(sql).toContain("alter table public.football_players add column if not exists value_egp bigint");
    expect(sql).toContain("alter table public.football_world_players add column if not exists value_egp bigint");
    expect(sql).toContain("alter table public.football_transfer_listings add column if not exists ask_price_egp bigint");
    expect(sql).toContain("alter table public.football_market add column if not exists price_egp bigint");
    expect(sql.match(/update public\.football_players\s+set value_egp/g)?.length).toBe(1);
    expect(sql).toContain("update public.football_world_players w");
    expect(sql).toContain("update public.football_transfer_listings l");
    expect(sql).toContain("update public.football_market");
  });

  it("الثوابت الاقتصادية بالمليون — منطقية ومطابقة للرأس", () => {
    // رصيد بداية ٣٠م — جايزة ماتش ٢–٥م — تذكرة ١٥٠ — بطل دوري ٥٠م — كأس ٣٠م
    expect(lib).toContain("CASH_START = 30_000_000");
    expect(lib).toContain("TICKET_PRICE = 150");
    expect(lib).toContain("LEAGUE_TITLE_PRIZE = 50_000_000");
    expect(lib).toContain("CUP_WIN_PRIZE = 30_000_000");
    // جايزة الفوز ٢م + (قوة الخصم − ٤٥) × ١٠٠ألف مقفولة عند ٥م — نفس SQL
    expect(sql).toContain("least(5000000, 2000000 + greatest(0, v_opp_rating - 45) * 100000)");
    expect(lib).toContain("Math.min(5_000_000, 2_000_000 + Math.max(0, oppRating - 45) * 100_000)");
    // سعة الملعب — نفس مصفوفة السيرفر
    expect(sql).toContain("when 0 then 8000");
    expect(sql).toContain("else 50000");
    expect(lib).toContain("[8_000, 12_000, 18_000, 25_000, 35_000, 50_000]");
  });
});

describe("db/151 — إعادة تعريف دوال اللعب (من غير ما نلمس db/137–148)", () => {
  it("جايزة الماتشات محقونة في match_play و league_play بس (الباقي مؤجل وموثّق)", () => {
    for (const fn of ["football_match_play()", "football_league_play()"]) {
      const i = sqlLc.indexOf(`create or replace function public.${fn}`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sqlLc.slice(i, i + 400)).toContain("security definer");
      expect(sqlLc.slice(i, i + 400)).toContain("set search_path to 'public', 'pg_catalog'");
    }
    // نقطة التعديل الموثّقة: تذاكر عند كل ماتش + جايزة فوز
    expect(sql.match(/football_cash_earn\('football_tickets'/g)?.length).toBe(2);
    expect(sql.match(/football_cash_earn\('football_match_cash'/g)?.length).toBe(2);
    // الباقي مؤجل — موثّق صريح
    expect(sql).toContain("football_cup_play");
    expect(sql).toContain("football_season_play");
    expect(sql).toContain("مؤجل");
  });

  it("دوال db/148 معاد تعريفها بالجنيه — بنفس التوقيعات", () => {
    for (const fn of [
      "football_transfer_pool(", "football_transfer_negotiate(",
      "football_transfer_list_own(", "football_transfer_tick(",
      "football_transfer_respond(",
    ]) {
      expect(sqlLc).toContain(`create or replace function public.${fn}`);
    }
    // القيمة الفعّالة جنيه + fallback للمعادلة
    expect(sql.match(/coalesce\(v_p\.value_egp, public\.football_egp_value\(v_p\.rarity, v_p\.overall\)\)/g)?.length)
      .toBeGreaterThanOrEqual(3);
    // حدود العرض بالجنيه
    expect(sql).toContain("p_offer > 500000000");
    // عروض AI بالجنيه
    expect(sql).toContain("greatest(100000, round(v_rec.ask_price_egp");
  });

  it("شرا الكوينز مقفول — الشرا بالجنيه بس", () => {
    expect(sql).toContain("raise exception 'football_market_buy: شرا الكوينز اتقفل");
    expect(sqlLc).toContain("create or replace function public.football_market_buy_cash(p_market_id uuid)");
    // القيمة من السيرفر
    expect(sql).toContain("v_price := coalesce(v_m.price_egp, public.football_egp_value(v_m.rarity, v_m.overall))");
    // اللاعب الجديد squad_slot null زي db/137
    expect(sql).toContain("v_m.salary, null)");
  });

  it("البيع بيجنيه (نص القيمة) — بدل coin_ledger", () => {
    const sellI = sqlLc.indexOf("create or replace function public.football_market_sell");
    const sellBody = sql.slice(sellI, sellI + 3500);
    expect(sellBody).toContain("football_cash_earn('football_sell'");
    expect(sellBody).toContain("greatest(500000");
    expect(sellBody).not.toContain("coin_ledger");
  });
});

describe("الواجهات — RPC-only بالجنيه", () => {
  it("market: الشرا عبر football_market_buy_cash والأسعار بصيغة الجنيه", () => {
    expect(marketPage).toContain('supabase.rpc("football_market_buy_cash"');
    expect(marketPage).not.toContain('rpc("football_market_buy"');
    expect(marketPage).toContain('rpc("football_cash_balance")');
    expect(marketPage).toContain("formatEgp");
    expect(marketPage).toContain("خزينة النادي");
  });

  it("transfers: الفاوضات بالجنيه (value_egp / ask_price_egp)", () => {
    expect(transfersPage).toContain('rpc("football_cash_balance")');
    expect(transfersPage).toContain("formatEgp");
    expect(transfersPage).toContain("ask_price_egp");
    expect(transfersPage).toContain("CASH_TRANSFER_OFFER_MAX");
    // الكوينز ظاهرين جنب الجنيه (رصيد مزدوج) — مش في الشرا
    expect(transfersPage).toContain("coin_balance");
  });

  it("dashboard: خلية «الخزينة» بالجنيه جنب الرصيد", () => {
    expect(dashboardPage).toContain('rpc("football_cash_balance")');
    expect(dashboardPage).toContain("الخزينة (الجنيه)");
    expect(dashboardPage).toContain("formatEgp");
  });

  it("squad و training: القيم بالجنيه (عرض فقط)", () => {
    expect(squadPage).toContain("formatEgp");
    expect(squadPage).toContain("playerEgpValue");
    // البيع نفسه بيفضل عبر football_market_sell (السيرفر بيدفع جنيه دلوقتي)
    expect(squadPage).toContain('rpc("football_market_sell"');
    expect(squadPage).not.toContain("🪙");
    expect(trainingPage).toContain("formatEgp");
    expect(trainingPage).toContain("playerEgpValue");
  });
});
