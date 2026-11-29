/**
 * عقد Manager Profile 🎽 + الوديات (db/149 — Magic Football):
 *   - جدول football_friendlies بـ RLS: قراءة للطرفين بس، ومفيش أي سياسة
 *     كتابة مباشرة — الإنشاء/الإجابة/الحسم كلها عبر RPCs security definer.
 *   - ٣ RPCs security definer: إنشاء (ودية موجّهة لصديق محدد بتحقق صداقة +
 *     سقف ٣ مفتوحة + قوة XI)، قائمة الواصلة، إجابة بحسم على السيرفر
 *     (قوة الطرفين + النتايج → فارق · تعادل → قرعة موثقة).
 *   - مكافأة XP مدير مباشرة على football_clubs (فايز ٣ · خاسر ١) —
 *     ممنوع coin_ledger / award_coins في الودية.
 *   - level curve متطابقة lib ↔ tests: level = 1 + floor(sqrt(xp / 40)).
 *   - الواجهة: الكتابة عبر .rpc بس — خزانة الكؤوس قراءة فقط.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  MANAGER_LEVEL_CURVE,
  FRIENDLY_MAX_OPEN,
  FRIENDLY_GOALS_MAX,
  FRIENDLY_XP_WIN,
  FRIENDLY_XP_LOSS,
  friendlyScore,
  managerLevel,
  managerLevelProgress,
  managerTitle,
} from "@/lib/games/football-manager";

const root = join(__dirname, "..");
const sql = readFileSync(join(root, "db", "149-friendly.sql"), "utf8").replace(/\r\n/g, "\n");
const lib = readFileSync(join(root, "lib", "games", "football-manager.ts"), "utf8").replace(/\r\n/g, "\n");
const page = readFileSync(join(root, "app", "games", "football", "manager", "page.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("db/149 — الجدول والحماية", () => {
  it("جدول الوديات موجود بالأعمدة المطلوبة", () => {
    expect(sql).toContain("create table if not exists public.football_friendlies");
    for (const col of ["challenger_id", "challenged_id", "challenger_goals", "challenged_goals", "challenger_rating", "challenged_rating", "status", "winner_id", "created_at", "answered_at"]) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain("check (status in ('open','answered','done'))");
    // النتيجة رقمية ٠-٥
    expect(sql).toMatch(/challenger_goals\s+int\s+not null check \(challenger_goals between 0 and 5\)/);
    expect(sql).toMatch(/challenged_goals\s+int\s+check \(challenged_goals between 0 and 5\)/);
  });

  it("RLS مفعّل — قراءة للطرفين بس، ومفيش كتابة مباشرة (كلها RPCs)", () => {
    expect(sql).toContain("alter table public.football_friendlies enable row level security");
    expect(sql).toMatch(/participants read[\s\S]*?using \(auth\.uid\(\) = challenger_id or auth\.uid\(\) = challenged_id\)/);
    expect(sql).not.toMatch(/create policy[^;]*for insert/);
    expect(sql).not.toMatch(/create policy[^;]*for update/);
    expect(sql).not.toMatch(/create policy[^;]*for delete/);
    expect(sql).not.toMatch(/create policy[^;]*for all/);
  });

  it("الثلاث RPCs + football_xi_rating security definer ومتسحوبة من public ومتمنوحة لـ authenticated", () => {
    for (const fn of [
      "football_friendly_create(uuid, int)",
      "football_friendly_open()",
      "football_friendly_answer(uuid, int)",
      "football_xi_rating(uuid)",
    ]) {
      const bare = fn.split("(")[0];
      const i = sql.indexOf(`create or replace function public.${bare}(`);
      expect(i, bare).toBeGreaterThan(-1);
      expect(sql.slice(i, i + 600), bare).toContain("security definer");
      expect(sql).toContain(`revoke all on function public.${fn} from public`);
      expect(sql).toContain(`grant execute on function public.${fn} to authenticated`);
    }
  });
});

describe("db/149 — قواعد الودية", () => {
  it("الإنشاء: ودية موجّهة لصديق محدد — تحقق صداقة + مفيش تحدي نفسك + سقف ٣", () => {
    expect(sql).toContain("public.friendships f");
    expect(sql).toContain("الودية لأصدقائك بس");
    expect(sql).toContain("ماتتحداش نفسك");
    expect(sql).toContain("v_open >= 3");
  });

  it("قوة XI: متوسط overall الأساسيين — والتشكيلة لازم ١١", () => {
    expect(sql).toContain("avg(overall)");
    expect(sql).toContain("squad_slot is not null");
    expect(sql).toMatch(/< 11 then/);
  });

  it("الإجابة: رفض جواب نفسك / المكرر / من غير طرف / >٥ أهداف", () => {
    expect(sql).toContain("if v_row.challenger_id = v_uid then");
    expect(sql).toContain("if v_row.challenged_id <> v_uid then");
    expect(sql).toContain("if v_row.status <> 'open' then");
    expect(sql).toContain("p_goals is null or p_goals < 0 or p_goals > 5");
  });

  it("الحسم: قوة الطرفين + النتايج تتحول لفارق (أهداف + قوة/١٠) — تعادل → قرعة موثقة", () => {
    expect(sql).toContain("v_row.challenger_goals + v_row.challenger_rating / 10.0");
    expect(sql).toContain("v_row.challenged_goals  + v_row.challenged_rating  / 10.0");
    expect(sql).toContain("case when random() < 0.5 then v_uid else v_row.challenger_id end");
    expect(sql).toContain("coin_flip");
    expect(sql).toContain("winner_id = v_winner");
    expect(sql).toContain("status = 'done'");
  });

  it("XP مباشر بس: الفايز ٣ والخاسر ١ على manager_xp — ممنوع أي اقتصاد في الودية", () => {
    expect(sql).toContain("manager_xp = manager_xp + case when user_id = v_winner then 3 else 1 end");
    // ممنوع coin_ledger / award_coins / coin_source_rules في db/149
    expect(sql).not.toContain("award_coins(");
    expect(sql).not.toContain("insert into public.coin_ledger");
    expect(sql).not.toContain("coin_source_rules (");
    expect(sql).not.toContain("coin_wallets");
  });

  it("خزانة الكؤوس: مفيش أي كتابة في football_trophies من هنا", () => {
    expect(sql).not.toContain("insert into public.football_trophies");
    expect(sql).not.toContain("update public.football_trophies");
    expect(sql).not.toContain("delete from public.football_trophies");
  });
});

describe("lib/games/football-manager.ts — المنحنى والثوابت", () => {
  it("الثوابت موجودة ومطابقة للمواصفة", () => {
    expect(MANAGER_LEVEL_CURVE).toBe(40);
    expect(FRIENDLY_MAX_OPEN).toBe(3);
    expect(FRIENDLY_GOALS_MAX).toBe(5);
    expect(FRIENDLY_XP_WIN).toBe(3);
    expect(FRIENDLY_XP_LOSS).toBe(1);
    expect(lib).toContain("MANAGER_LEVEL_CURVE = 40");
  });

  it("level curve متطابقة lib ↔ tests: level = 1 + floor(sqrt(xp / 40))", () => {
    // حساب مستقل عن الـ lib — عشان يضمن التطابق
    const independent = (xp: number) => 1 + Math.floor(Math.sqrt(xp / 40));
    for (const xp of [0, 1, 39, 40, 41, 100, 160, 359, 360, 400, 1000, 4000, 10000, 123456]) {
      expect(managerLevel(xp)).toBe(independent(xp));
    }
    // نقاط الجدول المعروفة: ٤٠ XP = مستوى ٢ · ١٦٠ = ٣ · ٣٦٠ = ٤
    expect(managerLevel(0)).toBe(1);
    expect(managerLevel(40)).toBe(2);
    expect(managerLevel(160)).toBe(3);
    expect(managerLevel(360)).toBe(4);
  });

  it("شريط التقدم: بداية المستوى = ٠٪ ونهايته = ١٠٠٪", () => {
    expect(managerLevelProgress(40)).toMatchObject({ level: 2, intoLevel: 0, pct: 0 });
    expect(managerLevelProgress(159)).toMatchObject({ level: 2, intoLevel: 119, pct: 99 });
    expect(managerLevelProgress(0)).toMatchObject({ level: 1, intoLevel: 0, pct: 0 });
    expect(managerLevelProgress(160).needed).toBe(200); // 360 - 160
  });

  it("الألقاب: مبتدئ → ... → أسطورة (والمستويات الأعلى بتاخد أعلى لقب)", () => {
    expect(managerTitle(1)).toBe("مبتدئ");
    expect(managerTitle(10)).toBe("أسطورة");
    expect(managerTitle(99)).toBe("أسطورة");
  });

  it("الحسم في الـ lib مطابق للسيرفر: score = أهداف + قوة/١٠", () => {
    expect(friendlyScore(2, 85)).toBeCloseTo(10.5);
    expect(friendlyScore(3, 80)).toBeCloseTo(friendlyScore(2, 90)); // تعادل تام → قرعة
    expect(friendlyScore(3, 80)).toBeGreaterThan(friendlyScore(2, 85));
  });
});

describe("الواجهة — صفحة ملف المدير", () => {
  it("الكتابة كلها عبر .rpc — مفيش insert/update مباشر في football_friendlies", () => {
    expect(page).toContain('rpc("football_friendly_create"');
    expect(page).toContain('rpc("football_friendly_answer"');
    expect(page).toContain('rpc("football_friendly_open"');
    expect(page).toContain('rpc("list_community_friends"');
    expect(page).not.toContain('.from("football_friendlies").insert');
    expect(page).not.toContain('.from("football_friendlies").update');
    expect(page).not.toContain('.from("football_friendlies").upsert');
    expect(page).not.toContain('.from("football_friendlies").delete');
  });

  it("خزانة الكؤوس قراءة فقط من football_trophies", () => {
    expect(page).toContain('.from("football_trophies")');
    expect(page).not.toContain('from("football_trophies").insert');
    expect(page).not.toContain('from("football_trophies").update');
  });

  it("ملف المدير: مستوى من manager_xp + شريط fb-meter + مزايا + خزانة + سجل ودية وزر تحدي", () => {
    expect(page).toContain("managerLevelProgress");
    expect(page).toContain("manager_xp");
    expect(page).toContain("fb-meter");
    expect(page).toContain("MANAGER_PERKS");
    expect(page).toContain("خزانة الكؤوس");
    expect(page).toContain("تحدَّ صديق");
    expect(page).toContain("FootballShell");
    // الرسالة التحفيزية للخزانة الفاضية
    expect(page).toContain("الخزانة فاضية");
  });
});
