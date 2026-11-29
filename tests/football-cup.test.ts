/**
 * عقد Magic Cup 🏆 (db/144 — Football Universe Phase 5: خروج المغلوب):
 *   - ٣ جداول: football_cups / football_cup_entries / football_cup_matches
 *     — RLS مفعّل بدون سياسات (deny-all) + سحب الصلاحيات المباشرة؛ القراءة
 *       والكتابة كلها عبر RPCs security definer.
 *   - مكافأة البطل عبر award_coins('football_cup_win', cup_id) بس — مفيش أي
 *     insert مباشر في coin_ledger (الفرع والسقف ١/يوم جاهزين في db/141).
 *   - الواجهة .rpc فقط — مفيش كتابة مباشرة من العميل.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { AI_CLUB_NAMES, CUP_SIZE, CUP_WIN_COINS, ROUND_LABELS } from "@/lib/games/football-cup";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "144-cup.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-cup.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "cup", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/144 — الجداول والحماية", () => {
  it("الجداول الثلاثة موجودة بـ RLS مفعّل", () => {
    for (const t of ["football_cups", "football_cup_entries", "football_cup_matches"]) {
      expect(sql).toContain(`create table if not exists public.${t}`);
      expect(sql).toContain(`alter table public.${t} enable row level security`);
    }
  });

  it("حالة البطولة مقيدة: open / running / done", () => {
    expect(sql).toMatch(/status\s+text[^]*?check \(status in \('open','running','done'\)\)/);
  });

  it("الـ entries: unique(cup_id, club_id) و unique(cup_id, slot) + placement", () => {
    expect(sql).toContain("unique (cup_id, club_id)");
    expect(sql).toContain("unique (cup_id, slot)");
    expect(sql).toMatch(/placement int\s+check \(placement is null or placement between 1 and 8\)/);
  });

  it("المباريات: round ١..٣ + next_match_id + played", () => {
    expect(sql).toMatch(/round\s+int\s+not null check \(round between 1 and 3\)/);
    expect(sql).toContain("next_match_id uuid references public.football_cup_matches(id)");
    expect(sql).toMatch(/played\s+boolean not null default false/);
  });

  it("الوصول المباشر مقفول: revoke من anon وauthenticated — القراءة عبر definer بس", () => {
    expect(sql).toContain(
      "revoke all on public.football_cups, public.football_cup_entries, public.football_cup_matches\n  from anon, authenticated;"
    );
  });
});

describe("db/144 — الـ RPCs", () => {
  const fns: Array<[string, string]> = [
    ["football_cup_list", "public.football_cup_list()"],
    ["football_cup_join", "public.football_cup_join(uuid)"],
    ["football_cup_play", "public.football_cup_play()"],
    ["football_cup_state", "public.football_cup_state(uuid)"],
  ];

  it("كل الـ RPCs security definer", () => {
    for (const [fn] of fns) {
      const i = sql.indexOf(`create or replace function public.${fn}(`);
      expect(i, fn).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 400), fn).toContain("security definer");
    }
  });

  it("revoke من public + grant لـ authenticated", () => {
    for (const [, sig] of fns) {
      expect(sql).toContain(`revoke all on function ${sig} from public`);
      expect(sql).toContain(`grant execute on function ${sig} to authenticated`);
    }
  });

  it("الدوال المساعدة الداخلية من غير grant لـ authenticated", () => {
    for (const sig of [
      "public.football_cup_club_strength(uuid)",
      "public.football_cup_propagate(uuid, int)",
      "public.football_cup_finalize(uuid, int, int)",
    ]) {
      expect(sql).toContain(`revoke all on function ${sig} from public`);
      expect(sql).not.toContain(`grant execute on function ${sig}`);
    }
  });
});

describe("db/144 — قواعد الدخول واللعب", () => {
  it("رفض الدخول لبطولة مش open", () => {
    expect(sql).toContain("if v_cup.status <> 'open' then");
    expect(sql).toContain("مرفوض — البطولة");
  });

  it("رفض لعب دور قبل حسم الدور اللي فات (guard الطرفين)", () => {
    expect(sql).toContain("if v_m.home_slot is null or v_m.away_slot is null then");
    expect(sql).toContain("الدور اللي فات لسه محسومش");
  });

  it("بناء الشجرة فور امتلاء الأماكن + تحويل status إلى running", () => {
    expect(sql).toContain("update public.football_cups set status = 'running' where id = v_cup.id");
    expect(sql).toMatch(/order by random\(\)/); // مواجهات عشوائية
  });

  it("التعادل → ركلات ترجيح مبسطة بتحيز للقوة (موثّقة في تعليق)", () => {
    expect(sql).toContain("ركلات ترجيح مبسطة (عشوائي بتحيز للقوة)");
    expect(sql).toContain("v_pens_win := random() < (v_me_base / (v_me_base + v_opp_base))");
  });

  it("النهائي: placement=1 للبطل و2 للوصيف + done + winner_club_id", () => {
    expect(sql).toContain("set placement = 1");
    expect(sql).toContain("set placement = 2");
    expect(sql).toContain("status = 'done'");
    expect(sql).toContain("winner_club_id = (select club_id from public.football_cup_entries");
  });

  it("محاكاة بنفس روح football_match_play (نفس معادلة المتوقع)", () => {
    expect(sql).toContain("1.25 * power(greatest(30, v_me_att) / greatest(30, v_opp_def), 2.2)");
    expect(sql).toContain("for v_minute in 1..90 loop");
  });

  it("حسم مباريات الـ AI vs AI عشوائيًا بعد دور المستخدم", () => {
    expect(sql).toContain("eh.club_id is null and ea.club_id is null");
  });
});

describe("db/144 — المكافأة عبر award_coins بس", () => {
  it("البنطلون: award_coins('football_cup_win', cup_id) — من غير أي insert مباشر في coin_ledger", () => {
    expect(sql).toContain("public.award_coins('football_cup_win', v_cup.id::text)");
    expect(sql).not.toContain("insert into public.coin_ledger");
  });

  it("بلع الـ exception (السقف خلص → 0)", () => {
    expect(sql).toMatch(/exception when others then\s*\n\s*v_coins := 0;/);
  });

  it("قيم المكافأة مطابقة لـ lib (٥٠ كوين)", () => {
    expect(CUP_WIN_COINS).toBe(50);
    expect(CUP_SIZE).toBe(8);
  });
});

describe("lib/games/football-cup.ts — العقد", () => {
  it("أسماء فرق الـ AI الثابتة مطابقة للـ SQL (٨ أسماء)", () => {
    expect(AI_CLUB_NAMES.length).toBe(8);
    for (const name of AI_CLUB_NAMES) {
      expect(sql).toContain(`'${name}'`);
    }
  });

  it("ROUND_LABELS للأدوار الثلاثة", () => {
    expect(ROUND_LABELS[1]).toBe("ربع النهائي");
    expect(ROUND_LABELS[2]).toBe("نصف النهائي");
    expect(ROUND_LABELS[3]).toBe("النهائي");
  });

  it("ملف مستقل — مفيش تعديل على lib/games/football.ts (import type بس)", () => {
    expect(lib).toContain('import type { MatchEvent } from "@/lib/games/football"');
    expect(lib).not.toMatch(/export const FORMATIONS/);
  });
});

describe("الواجهة — صفحة الكأس", () => {
  it("use client + PageShell + useAuthUser", () => {
    expect(page).toContain('"use client"');
    expect(page).toContain("PageShell");
    expect(page).toContain("useAuthUser");
  });

  it("كل التخاطب عبر .rpc فقط — مفيش كتابة مباشرة", () => {
    expect(page).toContain('rpc("football_cup_list")');
    expect(page).toContain('rpc("football_cup_join"');
    expect(page).toContain('rpc("football_cup_play")');
    expect(page).toContain('rpc("football_cup_state"');
    expect(page).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });

  it("كلاسات الواجهة الموحدة", () => {
    expect(page).toContain("btn btn-marker");
    expect(page).toContain("btn btn-quiet");
    expect(page).toContain("sheet-card");
    expect(page).toContain("tag");
  });

  it("عرض الشجرة بالأدوار والبطل", () => {
    expect(page).toContain("ROUND_LABELS");
    expect(page).toContain("placement === 1");
  });
});
