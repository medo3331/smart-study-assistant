/**
 * عقد سوق الانتقالات بنظام الفاوضات ⚽🤝 (db/148 — OSM-style):
 *   - الجداول الثلاثة بـ RLS مالك-بس (نفس نمط db/140).
 *   - ٥ RPCs security definer — متسحوبة من public ومتمنوحة لـ authenticated.
 *   - القيم محسوبة سيرفر-سايد (football_rarity_price × العمر × الـ Potential)
 *     والفاوضة والبيع بحدودهم على السيرفر.
 *   - 💰 نفس عقد db/137: خصم/كسب مباشر في coin_ledger (source 'football_transfer')
 *     مع 🔒 قفل المحفظة (for update) في مسار الشرا — ممنوع award_coins.
 *   - الواجهة: تبويبان + RPC-only على جداول db/148.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "148-transfer.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-transfer.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "transfers", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/148 — الجداول والـ RLS", () => {
  it("الجداول الثلاثة موجودة بالأعمدة المطلوبة", () => {
    expect(sql).toContain("create table if not exists public.football_world_players");
    expect(sql).toContain("create table if not exists public.football_transfer_listings");
    expect(sql).toContain("create table if not exists public.football_transfer_bids");
    for (const col of ["world_club_name", "potential", "value"]) {
      expect(sql).toContain(col);
    }
    // العمر ١٧–٣٤ وقائمة الحالات زي المواصفة
    expect(sql).toContain("check (age between 17 and 34)");
    expect(sql).toContain("check (status in ('open','sold','cancelled'))");
    expect(sql).toContain("check (status in ('pending','accepted','rejected','countered'))");
    // فاوضة على لاعب العالم أو عرض على معروض — واحد منهم بس
    expect(sql).toContain("check (bidder in ('ai','user'))");
    expect(sql).toContain("num_nonnulls(listing_id, world_player_id) = 1");
  });

  it("RLS مالك-بس على التلاتة (نفس نمط db/140)", () => {
    for (const t of ["football_world_players", "football_transfer_listings", "football_transfer_bids"]) {
      expect(sql).toContain(`alter table public.${t} enable row level security`);
      expect(sql).toContain(`create policy "${t}_owner_all"`);
    }
    // سياسات auth.uid() = user_id
    expect(sql.match(/using \(auth\.uid\(\) = user_id\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(sql.match(/with check \(auth\.uid\(\) = user_id\)/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("db/148 — الـ RPCs الخمسة: definer + revoke/grant", () => {
  const fns = [
    "football_transfer_pool(bool)",
    "football_transfer_negotiate(uuid, int)",
    "football_transfer_list_own(uuid, int)",
    "football_transfer_tick()",
    "football_transfer_respond(uuid, bool)",
  ];

  it("كلها security definer", () => {
    for (const fn of fns) {
      const bare = fn.split("(")[0];
      const i = sql.indexOf(`create or replace function public.${bare}(`);
      expect(i, bare).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 600), bare).toContain("security definer");
    }
  });

  it("كلها متسحوبة من public ومتمنوحة لـ authenticated", () => {
    for (const fn of fns) {
      expect(sql).toContain(`revoke all on function public.${fn} from public`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });
});

describe("db/148 — الفاوضة والقيم من السيرفر", () => {
  it("القيمة محسوبة من football_rarity_price (سيرفر-سايد) مش من الكلاينت", () => {
    expect(sql).toContain("public.football_rarity_price(v_rarity)");
    expect(sql).toContain("public.football_rarity_band(v_rarity)");
  });

  it("مسارات الفاوضة: قبول ≥ القيمة، مضاد ≥ ٨٥٪، رفض أقل — واللاعب يختفي عند الرفض", () => {
    expect(sql).toContain("if p_offer >= v_p.value then");
    expect(sql).toContain("p_offer >= ceil(v_p.value * 0.85)");
    expect(sql).toContain("v_counter := round(v_p.value * (1.02 + random() * 0.06))::int");
    expect(sql).toContain("delete from public.football_world_players where id = p_world_player_id");
  });

  it("سقف ٣ فاوضات فاشلة على نفس اللاعب", () => {
    expect(sql).toContain("status in ('countered','rejected')");
    expect(sql).toContain("v_failed >= 3");
    expect(sql).toContain("سقف الفاوضات");
  });

  it("قائمة البيع: السعر من ٠.٦×القيمة لـ ٣×القيمة + squad_slot يتفضى على السيرفر", () => {
    expect(sql).toContain("v_min := greatest(10, ceil(v_p.value * 0.6)::int)");
    expect(sql).toContain("v_max := v_p.value * 3");
    expect(sql).toContain("update public.football_players set squad_slot = null where id = p_player_id");
  });

  it("الـ tick: ٠–٢ عرض AI، الاحتمال أعلى للسعر القريب من القيمة، وصلاحية ساعة", () => {
    expect(sql).toContain("exit when v_created >= 2");
    expect(sql).toContain("0.65 - abs(1 - v_ratio) * 1.3");
    expect(sql).toContain("now() + interval '1 hour'");
    // المعروضات صلاحيتها ٤٨ ساعة
    expect(sql).toContain("now() + interval '48 hours'");
  });

  it("قبول عرض الـ AI: حمايات البيع (١٤ لاعبًا/حارسين) + اللاعب يخرج + المعروض sold", () => {
    expect(sql).toContain("الفريق لازم يفضل ١٤ لاعبًا على الأقل");
    expect(sql).toContain("لازم يفضل معاك حارسين على الأقل");
    expect(sql).toContain("delete from public.football_players where id = v_p.id");
    expect(sql).toContain("set status = 'sold'");
  });
});

describe("db/148 — عقد الاقتصاد", () => {
  it("الخصم/الكسب مباشر في coin_ledger بـ source 'football_transfer' — ممنوع award_coins", () => {
    expect(sql).toContain("insert into public.coin_ledger (user_id, source, amount, source_type, ref_id, metadata)");
    expect(sql).toContain("'football_transfer', -p_offer, 'spend'");
    expect(sql).toContain("'football_transfer', v_bid.amount, 'earn'");
    expect(sql).not.toContain("award_coins(");
  });

  it("🔒 قفل المحفظة (for update) في مسار الشرا — نفس نمط db/137", () => {
    expect(sql).toContain("perform 1 from public.coin_wallets where user_id = v_uid for update");
    expect(sql).toContain("الرصيد مش كفاية");
  });
});

describe("lib/games/football-transfer.ts", () => {
  it("الثوابت مطابقة لـ db/148", () => {
    expect(lib).toContain("TRANSFER_POOL_SIZE = 24");
    expect(lib).toContain("TRANSFER_COUNTER_THRESHOLD = 0.85");
    expect(lib).toContain("TRANSFER_MAX_FAILED_NEGOS = 3");
    expect(lib).toContain("TRANSFER_LIST_MIN_RATIO = 0.6");
    expect(lib).toContain("TRANSFER_LIST_MAX_RATIO = 3");
    expect(lib).toContain("TRANSFER_LISTING_HOURS = 48");
    expect(lib).toContain("TRANSFER_BID_TTL_HOURS = 1");
    expect(lib).toContain("TRANSFER_MAX_TICK_OFFERS = 2");
  });

  it("أنواع الصفوف ونتائج الـ RPCs موجودة", () => {
    for (const t of [
      "WorldPlayerRow", "TransferListingRow", "TransferBidRow",
      "NegotiateResult", "ListOwnResult", "RespondResult",
    ]) {
      expect(lib).toContain(`type ${t}`);
    }
    // أندية العالم الخيالية — نفس مصفوفة v_clubs في db/148
    expect(lib).toContain("WORLD_CLUB_NAMES");
    expect(lib).toContain('"Inter Volcano"');
    expect(sql).toContain("Inter Volcano");
  });
});

describe("الواجهة — صفحة سوق الانتقالات", () => {
  it("تبويبان + FootballShell + رصيد أعلى", () => {
    expect(page).toContain('type Tab = "buy" | "sell"');
    expect(page).toContain('setTab("buy")');
    expect(page).toContain('setTab("sell")');
    expect(page).toContain("FootballShell");
    expect(page).toContain('rpc("coin_balance")');
    expect(page).toContain("fb-chip");
  });

  it("كل الكتابة عبر RPCs — مفيش وصول مباشر لجداول db/148 ولا تحديث مباشر", () => {
    for (const rpc of [
      'rpc("football_transfer_pool"',
      'rpc("football_transfer_tick")',
      'rpc("football_transfer_negotiate"',
      'rpc("football_transfer_list_own"',
      'rpc("football_transfer_respond"',
    ]) {
      expect(page).toContain(rpc);
    }
    // مفيش وصول مباشر للـ pool (بييجي من RPC بس)، والقراءة الوحيدة المباشرة:
    // المعروضات والعروض الواردة (select محمي بـ RLS) — الكتابة كلها RPC
    expect(page).not.toContain('.from("football_world_players")');
    expect(page).toContain('.from("football_transfer_listings")');
    expect(page).toContain('.from("football_transfer_bids")');
    for (const t of ["football_world_players", "football_transfer_listings", "football_transfer_bids"]) {
      expect(page).not.toMatch(new RegExp(`${t}"\\)\\s*\\.\\s*(update|insert|upsert|delete)`));
    }
  });

  it("حالة المضاد معروضة بوضوح + countdown للصلاحية + PlayerCard", () => {
    expect(page).toContain("السعر المضاد");
    expect(page).toContain("قبل السعر المضاد");
    expect(page).toContain("countdown(");
    expect(page).toContain("PlayerCard");
  });
});
