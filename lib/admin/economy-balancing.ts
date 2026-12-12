import { pgQuery } from "./pg";

/**
 * 🎛️ Economy Balancing (D-M-06) — قراءة حالة الاقتصاد للتعديل الإداري.
 *
 * الأسعار والمكافآت **جداول مش كود** — الصفحة دي هي اللي بتخلي الإدارة
 * تعدّلها بدون نشر. الكل قراءة مباشرة (service عبر DATABASE_URL) —
 * الكتابة في `app/admin/actions/economy-balancing.ts` مع Audit Log.
 */

export interface CoinSourceRuleRow {
  id: string;
  amount: number;
  daily_cap: number | null;
  is_live: boolean;
  is_variable: boolean;
}

export interface ExchangeSettingsRow {
  coins_to_credits_enabled: boolean;
  credits_to_coins_enabled: boolean;
  rate_coins_per_credit: number;
  rate_coins_per_credit_out: number;
  min_coins: number;
  min_credits: number;
  daily_cap_coins: number;
  daily_cap_credits: number;
}

export interface PackRow {
  id: string;
  title_ar: string;
  amount: number; // credits أو coins
  price: string;
  currency: string;
  is_active: boolean;
  original_price: string | null;
  discount_percentage: string | null;
  badge_ar: string | null;
}

export interface CouponRow {
  id: string;
  code: string;
  kind: string;
  plan_key: string | null;
  discount_percentage: string;
  max_redemptions: number | null;
  times_used: number;
  expires_at: string | null;
  is_active: boolean;
}

export interface BundleRow {
  id: string;
  title_ar: string;
  plan_key: string;
  period: string;
  bonus_credits: number;
  price: string;
  original_price: string | null;
  is_active: boolean;
  sort_order: number;
}

export interface EconomyAnalytics {
  /** استهلاك مقابل منح — آخر 14 يوم (يوم، مستهلك، ممنوح) */
  daily: Array<{ day: string; spent: string; granted: string }>;
  /** عدد المستخدمين اللي رصيدهم صفر أو أقل */
  zeroBalanceUsers: number;
  /** عدد المستخدمين اللي رصيدهم 1-10 كريدت (قريبين من النفاد) */
  lowBalanceUsers: number;
  /** استهلاك اليوم */
  todaySpent: string;
  /** منح اليوم */
  todayGranted: string;
}

export interface EconomyBalancing {
  /** إجمالي مُصدر حسب التصنيف — من coin_ledger_classified */
  byClass: Array<{ source_class: string; total: string }>;
  /** إجمالي مُصدر حسب المصدر (أعلى 12) */
  bySource: Array<{ source: string; total: string }>;
  avgBalance: string;
  topBalances: Array<{ user_id: string; balance: string }>;
  earnUsers: number;
  spendUsers: number;
  rules: CoinSourceRuleRow[];
  exchange: ExchangeSettingsRow | null;
  coinPacks: PackRow[];
  creditPacks: PackRow[];
  coupons: CouponRow[];
  bundles: BundleRow[];
  analytics: EconomyAnalytics | null;
}

export async function getEconomyBalancing(): Promise<{ data: EconomyBalancing | null; error: string | null }> {
  try {
    const [byClass, bySource, avg, top, earnU, spendU, rules, exchange, coinPacks, creditPacks, coupons, bundles, dailyFlow, zeroBal, lowBal, todayFlow] =
      await Promise.all([
        pgQuery<{ source_class: string; total: string }>(
          `SELECT coalesce(source_class,'other') as source_class, coalesce(sum(amount),0)::text as total
             FROM coin_ledger WHERE source_type='earn' GROUP BY 1 ORDER BY sum(amount) DESC`,
        ),
        pgQuery<{ source: string; total: string }>(
          `SELECT source, coalesce(sum(amount),0)::text as total
             FROM coin_ledger WHERE source_type='earn' GROUP BY 1 ORDER BY sum(amount) DESC LIMIT 12`,
        ),
        pgQuery<{ avg: string }>(
          `SELECT coalesce(round(avg(bal)),0)::text as avg FROM (
             SELECT user_id, sum(amount)::numeric as bal FROM coin_ledger GROUP BY user_id
           ) t`,
        ),
        pgQuery<{ user_id: string; balance: string }>(
          `SELECT user_id, sum(amount)::text as balance FROM coin_ledger GROUP BY user_id
             ORDER BY sum(amount) DESC LIMIT 5`,
        ),
        pgQuery<{ n: string }>(
          `SELECT count(DISTINCT user_id)::text as n FROM coin_ledger WHERE source_type='earn'`,
        ),
        pgQuery<{ n: string }>(
          `SELECT count(DISTINCT user_id)::text as n FROM coin_ledger WHERE source_type='spend'`,
        ),
        pgQuery<CoinSourceRuleRow>(`SELECT id, amount, daily_cap, is_live, is_variable FROM coin_source_rules ORDER BY id`),
        pgQuery<ExchangeSettingsRow>(`SELECT * FROM economy_exchange_settings WHERE id = 1`),
        pgQuery<PackRow>(`SELECT id, title_ar, coins as amount, price::text as price, currency, is_active, original_price::text as original_price, discount_percentage::text as discount_percentage, badge_ar FROM coin_packs ORDER BY sort_order`),
        pgQuery<PackRow>(`SELECT id, title_ar, credits as amount, price::text as price, currency, is_active, original_price::text as original_price, discount_percentage::text as discount_percentage, badge_ar FROM credit_packs ORDER BY sort_order`),
        pgQuery<CouponRow>(`SELECT id, code, kind, plan_key, discount_percentage::text as discount_percentage, max_redemptions, times_used, expires_at, is_active FROM coupons ORDER BY created_at DESC LIMIT 50`),
        pgQuery<BundleRow>(`SELECT id, title_ar, plan_key, period, bonus_credits, price::text as price, original_price::text as original_price, is_active, sort_order FROM bundles ORDER BY sort_order`),
        pgQuery<{ day: string; spent: string; granted: string }>(
          `SELECT to_char(d.day, 'MM-DD') as day,
                  coalesce(sum(case when l.delta < 0 then -l.delta end), 0)::text as spent,
                  coalesce(sum(case when l.delta > 0 then l.delta end), 0)::text as granted
             FROM generate_series(current_date - 13, current_date, interval '1 day') d(day)
             LEFT JOIN ai_credit_ledger l ON l.created_at >= d.day AND l.created_at < d.day + interval '1 day'
            GROUP BY d.day ORDER BY d.day`,
        ),
        pgQuery<{ n: string }>(`SELECT count(*)::text as n FROM (SELECT user_id FROM ai_credit_ledger GROUP BY user_id HAVING sum(delta) <= 0) t`),
        pgQuery<{ n: string }>(`SELECT count(*)::text as n FROM (SELECT user_id FROM ai_credit_ledger GROUP BY user_id HAVING sum(delta) > 0 AND sum(delta) <= 10) t`),
        pgQuery<{ spent: string; granted: string }>(
          `SELECT coalesce(sum(case when delta < 0 then -delta end), 0)::text as spent,
                  coalesce(sum(case when delta > 0 then delta end), 0)::text as granted
             FROM ai_credit_ledger WHERE created_at >= current_date`,
        ),
      ]);

    return {
      data: {
        byClass,
        bySource,
        avgBalance: avg[0]?.avg ?? "0",
        topBalances: top,
        earnUsers: parseInt(earnU[0]?.n ?? "0", 10),
        spendUsers: parseInt(spendU[0]?.n ?? "0", 10),
        rules,
        exchange: exchange[0] ?? null,
        coinPacks,
        creditPacks,
        coupons,
        bundles,
        analytics: {
          daily: dailyFlow,
          zeroBalanceUsers: parseInt(zeroBal[0]?.n ?? "0", 10),
          lowBalanceUsers: parseInt(lowBal[0]?.n ?? "0", 10),
          todaySpent: todayFlow[0]?.spent ?? "0",
          todayGranted: todayFlow[0]?.granted ?? "0",
        },
      },
      error: null,
    };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : "خطأ غير معروف" };
  }
}
