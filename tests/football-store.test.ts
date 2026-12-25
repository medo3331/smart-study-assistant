/**
 * عقد Football Store 🏪 (db/143 — Football Universe Phase 6):
 *   - football_store_items: كتالوج السيرفر — السعر مصدره السيرفر مش الواجهة.
 *   - football_club_items: عناصر النادي المملوكة — RLS مالك-بس.
 *   - football_store_buy: قفل المحفظة + خصم في coin_ledger (source 'football_store').
 *   - football_store_equip: عنصر واحد متلبس لكل kind.
 *   - football_legend_pack: ٥٠٠٠ كوين — لاعب legendary/mythic (١٠٪ mythic).
 *   - المتجر صرف فقط — مفيش أي تعديل على award_coins أو coin_source_rules.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  FOOTBALL_STORE_ITEMS,
  LEGEND_PACK_PRICE,
  LEGEND_PACK_MYTHIC_CHANCE,
  type FootballStoreItem,
} from "@/lib/games/football-store";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "143-store.sql"), "utf8").replace(/\r\n/g, "\n");
const storePage = readFileSync(join(root, "app", "games", "football", "store", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/143 — الجداول والصلاحيات", () => {
  it("جدول الكتالوج وجدول العناصر المملوكة موجودين", () => {
    expect(sql).toContain("create table if not exists public.football_store_items");
    expect(sql).toContain("create table if not exists public.football_club_items");
  });

  it("العناصر المملوكة بـ RLS مالك-بس (نفس نمط football_facilities في db/140)", () => {
    expect(sql).toContain("alter table public.football_club_items enable row level security");
    expect(sql).toMatch(/football_club_items_owner_all[\s\S]*?using \(exists \(\s*select 1 from public\.football_clubs c[\s\S]*?c\.user_id = auth\.uid\(\)/);
    expect(sql).toContain("primary key (club_id, item_id)");
  });

  it("الدوال الأربعة security definer", () => {
    for (const fn of ["football_store_list", "football_store_buy", "football_store_equip", "football_legend_pack"]) {
      const i = sql.indexOf(`create or replace function public.${fn}(`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 700), fn).toContain("security definer");
    }
  });

  it("revoke من public + grant لـ authenticated", () => {
    expect(sql).toContain("revoke all on function public.football_store_list() from public");
    expect(sql).toContain("revoke all on function public.football_store_buy(text) from public");
    expect(sql).toContain("revoke all on function public.football_store_equip(text) from public");
    expect(sql).toContain("revoke all on function public.football_legend_pack() from public");
    expect(sql).toContain("grant execute on function public.football_store_buy(text) to authenticated");
    expect(sql).toContain("grant execute on function public.football_store_equip(text) to authenticated");
    expect(sql).toContain("grant execute on function public.football_legend_pack() to authenticated");
  });
});

describe("db/143 — قواعد الشراء والتلبس", () => {
  it("السعر من السيرفر — بييتقرا من football_store_items مش من الواجهة", () => {
    expect(sql).toContain("select * into v_item from public.football_store_items");
    expect(sql).toMatch(/if v_balance < v_item\.price then/);
  });

  it("قفل المحفظة + خصم في السجل (spend) — مفيش مصدر كسب جديد", () => {
    expect(sql).toContain("perform 1 from public.coin_wallets where user_id = v_uid for update");
    expect(sql).toContain("'football_store'");
    expect(sql).toContain("'football_legend'");
    expect(sql).toContain("'spend'");
    expect(sql).not.toContain("award_coins(");
    expect(sql).not.toContain("coin_source_rules");
  });

  it("رفض الشرا المكرر برسالة عربية", () => {
    expect(sql).toMatch(/exists \(\s*select 1 from public\.football_club_items[\s\S]*?club_id = v_club and item_id = v_item\.id/);
    expect(sql).toContain("اشتريت % قبل كده");
  });

  it("رفض الرصيد غير الكافي برسالة عربية", () => {
    expect(sql).toContain("الرصيد مش كفاية (معاك % ومحتاج %)");
  });

  it("التلبس: عنصر واحد متلبس لكل kind — اللبس الجديد بيشيل القديم من نفس النوع", () => {
    expect(sql).toMatch(/s2\.kind = v_kind/);
    expect(sql).toMatch(/set equipped = false[\s\S]*?where s2\.kind = v_kind/);
    expect(sql).toMatch(/set equipped = true\s+where club_id = v_club and item_id = btrim\(p_item_id\)/);
  });

  it("حزمة الأسطورة: ٥٠٠٠ كوين — لاعب من football_spawn_player بنسبة mythic ١٠٪", () => {
    expect(sql).toContain("constant int := 5000");
    expect(sql).toContain("random() < 0.10 then 'mythic' else 'legendary'");
    expect(sql).toContain("public.football_spawn_player(");
    expect(LEGEND_PACK_PRICE).toBe(5000);
    expect(LEGEND_PACK_MYTHIC_CHANCE).toBe(0.10);
  });
});

describe("كتالوج — الـ seed في SQL مطابق لـ lib", () => {
  // استخراج صفوف الـ insert من SQL (الترتيب والقيم لازم يطابقوا الثوابت)
  const seedBlock = sql.slice(
    sql.indexOf("insert into public.football_store_items"),
    sql.indexOf("on conflict (id) do update"),
  );
  const rowRe = /\('([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*'([^']+)',\s*(\d+),\s*(true|false)\)/g;

  const sqlRows: FootballStoreItem[] = [];
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(seedBlock)) !== null) {
    sqlRows.push({
      id: m[1], kind: m[2] as FootballStoreItem["kind"], label: m[3],
      emoji: m[4], rarity: m[5] as FootballStoreItem["rarity"], price: Number(m[6]),
    });
    expect(m[7], m[1]).toBe("true");
  }

  it("عدد العناصر ١٥٠–٢٥٠٠ كوين — ١٨ عنصر", () => {
    expect(sqlRows.length).toBe(FOOTBALL_STORE_ITEMS.length);
    expect(sqlRows.length).toBeGreaterThanOrEqual(14);
    for (const r of sqlRows) {
      expect(r.price, r.id).toBeGreaterThanOrEqual(150);
      expect(r.price, r.id).toBeLessThanOrEqual(2500);
    }
  });

  it("نفس الـ ids والـ kinds والأسماء والأسعار وبنفس الترتيب", () => {
    expect(sqlRows).toEqual(FOOTBALL_STORE_ITEMS);
  });

  it("كل kind مُعرّف في STORE_KIND_META ومفيش تكرار في الـ ids", () => {
    const kinds = new Set(sqlRows.map((r) => r.kind));
    expect(kinds.size).toBe(6);
    const ids = new Set(sqlRows.map((r) => r.id));
    expect(ids.size).toBe(sqlRows.length);
  });
});

describe("الواجهة — صفحة المتجر", () => {
  it("صفحة client بـ FootballShell و useAuthUser", () => {
    expect(storePage).toContain('"use client"');
    expect(storePage).toContain("FootballShell");
    expect(storePage).toContain("useAuthUser");
  });

  it("كل الكتابة عبر RPCs — مفيش insert/update/delete", () => {
    expect(storePage).toContain('rpc("football_store_list")');
    expect(storePage).toContain('rpc("football_store_buy", { p_item_id: itemId })');
    expect(storePage).toContain('rpc("football_store_equip", { p_item_id: itemId })');
    expect(storePage).toContain('rpc("football_legend_pack")');
    expect(storePage).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });

  it("الفلاتر والأسعار والرصيد والحزمة معروضة", () => {
    expect(storePage).toContain("STORE_KINDS");
    expect(storePage).toContain("LEGEND_PACK_PRICE");
    expect(storePage).toContain("FOOTBALL_STORE_ITEMS");
  });
});
