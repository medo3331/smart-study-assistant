import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 💳 توسعة نظام الكريدت — فحوصات ملف الميجريشن (قراءة فقط).
 * تمنع رجوع الحمايات المالية: RLS، حصر service_role، والقيود المشروطة.
 */

const sql = readFileSync("db/credits-economy-expansion.sql", "utf8");

describe("credits-economy-expansion.sql — حمايات الميجريشن", () => {
  it("الكوبونات RLS مفعّلة وبدون سياسات عامة (service فقط)", () => {
    expect(sql).toMatch(/alter table public\.coupons enable row level security/i);
    expect(sql).toMatch(/revoke all on public\.coupons from anon, authenticated/i);
    // لا سياسة select عامة على coupons
    expect(sql).not.toMatch(/create policy[^;]*coupons[^;]*for select/i);
  });

  it("bundles قراءة عامة للنشط فقط وكتابة service_role فقط", () => {
    expect(sql).toMatch(/create policy "bundles: public read active"\s*\son public\.bundles for select\s*\n?\s*using \(is_active = true\)/i);
    expect(sql).toMatch(/revoke insert, update, delete on public\.bundles from anon, authenticated/i);
    expect(sql).toMatch(/grant insert, update, delete on public\.bundles to service_role/i);
  });

  it("قيود kind تشمل bundle مع اشتراط bundle_id", () => {
    expect(sql).toMatch(/kind = 'bundle' and bundle_id is not null/i);
    expect(sql).toMatch(/purchase_requests_kind_check/);
  });

  it("find_low_balance_users محصورة بـ service_role", () => {
    expect(sql).toMatch(/find_low_balance_users: forbidden \(service_role only\)/i);
    expect(sql).toMatch(/revoke all on function public\.find_low_balance_users\(int, int, int\) from public, anon, authenticated/i);
    expect(sql).toMatch(/grant execute on function public\.find_low_balance_users\(int, int, int\) to service_role/i);
  });

  it("حساب الرصيد من ai_credit_ledger (نفس مصدر ai_credit_balance)", () => {
    expect(sql).toMatch(/from public\.ai_credit_ledger l\s*\n?\s*group by l\.user_id/i);
  });
});
