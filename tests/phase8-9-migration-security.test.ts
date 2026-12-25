/**
 * عقد أمان Migrations 161–166 (M1 + M2) — static contract على نمط
 * tests/economy-truth-migration.test.ts. بيمسك أي رجوع يمنح العملاء
 * صلاحيات كتابة أو EXECUTE تسمح بتزوير أدلة الإتقان قبل ما يوصل للإنتاج.
 *
 * M1 — record_skill_evidence: EXECUTE لـ service_role حصرًا. منحه لـ
 *      authenticated كان يسمح لأي طالب بتسجيل دليل مثالي بنفسه
 *      (correct = attempts) بـ source_id عشوائي.
 * M2 — لا صلاحيات ضمنية: REVOKE صريح (شامل TRUNCATE الذي لا تقيّمه RLS)
 *      قبل أي GRANT محدد، للجداول الجديدة في 163/164.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");

const skillEvidence = read("db/166-skill-evidence.sql");
const visualAssets = read("db/163-visual-assets.sql");
const lab = read("db/164-lab-exercises.sql");
const diagnosticRoute = read("app/api/diagnostic/submit/route.ts");
const lessonQuizRoute = read("app/api/lesson-quiz/submit/route.ts");
const examAnswersRoute = read("app/api/exam-sessions/[id]/answers/route.ts");

describe("M1 — record_skill_evidence: service_role فقط (منع تزوير الإتقان)", () => {
  it("db/166 يسحب EXECUTE من PUBLIC وanon وauthenticated ويمنحه لـ service_role حصرًا", () => {
    // PUBLIC أصلًا يمنح EXECUTE ضمنيًا لكل الأدوار — السحب الثلاثي الصريح
    // (public/anon/authenticated) شرط المستخدم، والمنح النهائي service_role فقط.
    expect(skillEvidence).toMatch(
      /revoke all on function public\.record_skill_evidence[^;]+from public;/i,
    );
    expect(skillEvidence).toMatch(
      /revoke execute on function public\.record_skill_evidence[^;]+from anon;/i,
    );
    expect(skillEvidence).toMatch(
      /revoke execute on function public\.record_skill_evidence[^;]+from authenticated;/i,
    );
    expect(skillEvidence).toMatch(
      /grant execute on function public\.record_skill_evidence[^;]+to service_role;/i,
    );
    // لا منح EXECUTE للمصادَقين على دالة تسجيل الأدلة — أي شكل منحه رجوع forجي.
    expect(skillEvidence).not.toMatch(
      /grant execute on function public\.record_skill_evidence[^;]+to authenticated/i,
    );
    expect(skillEvidence).not.toMatch(
      /grant execute on function public\.record_skill_evidence[^;]+to anon/i,
    );
  });

  it("المسارات الثلاثة تستدعي record_skill_evidence عبر service client لا عميل المستخدم", () => {
    for (const [name, src] of [
      ["diagnostic/submit", diagnosticRoute],
      ["lesson-quiz/submit", lessonQuizRoute],
      ["exam-sessions answers", examAnswersRoute],
    ] as const) {
      // عميل المستخدم (supabase) لا يكتب أدلة أبدًا — حتى لو المسار أرسل قيمًا صحيحة.
      expect(src, name).not.toMatch(/supabase\.rpc\(\s*["']record_skill_evidence["']/);
      expect(src, name).toMatch(/admin\.rpc\(\s*["']record_skill_evidence["']/);
    }
  });

  it("lesson-quiz يستورد createServiceClient ويثبت ملكية المحاولة قبل الكتابة", () => {
    expect(lessonQuizRoute).toContain('from "@/lib/supabase/admin"');
    // سلسلة الملكية: قراءة المحاولة بعميل المستخدم مع قيد المالك قبل أي RPC خدمة.
    const loadIdx = lessonQuizRoute.indexOf('.eq("user_id", user.id)');
    const evidenceIdx = lessonQuizRoute.indexOf('admin.rpc("record_skill_evidence"');
    expect(loadIdx).toBeGreaterThan(-1);
    expect(evidenceIdx).toBeGreaterThan(loadIdx);
  });

  it("diagnostic يثبت ملكية الجلسة (RLS-scoped select + 404) قبل كتابة الأدلة", () => {
    const sessionIdx = diagnosticRoute.indexOf('from("diagnostic_sessions")');
    const evidenceIdx = diagnosticRoute.indexOf('admin.rpc("record_skill_evidence"');
    expect(sessionIdx).toBeGreaterThan(-1);
    expect(evidenceIdx).toBeGreaterThan(sessionIdx);
    expect(diagnosticRoute).toContain("مش موجودة"); // رفض الجلسة الغريبة (404)
  });

  it("refresh_user_skill_mastery يبقى مسموحًا للمالك نفسه فقط (تحدث ذاتي آمن)", () => {
    // إعادة بناء الإتقان من الأدلة الموجودة لا تنشئ بيانات — مسموحة للمصادَق
    // على نفسه (فحص الملكية داخل الـ RPC) ولـ service_role.
    expect(skillEvidence).toMatch(
      /grant execute on function public\.refresh_user_skill_mastery\(uuid\)\s+to authenticated;/,
    );
  });
});

describe("M2 — REVOKE صريح شامل TRUNCATE قبل أي GRANT (163/164)", () => {
  it("db/163 visual_assets: revoke all من anon وauthenticated ثم منح محدد", () => {
    expect(visualAssets).toMatch(
      /revoke all on public\.visual_assets from anon;\s*\n\s*revoke all on public\.visual_assets from authenticated;/i,
    );
    expect(visualAssets).toMatch(/grant select, insert, delete on public\.visual_assets to authenticated;/i);
    // لا منح شامل ولا منح TRUNCATE/UPDATE — الأصل ثابت بعد إنشائه.
    expect(visualAssets).not.toMatch(/grant (all|.*truncate[^\n]*) on public\.visual_assets/i);
    expect(visualAssets).not.toMatch(/grant[^\n]*update[^\n]*on public\.visual_assets/i);
  });

  it("db/164 lab_exercises: revoke من public/anon/authenticated + منح عمودي آمن فقط (Phase 4 M1)", () => {
    expect(lab).toMatch(
      /REVOKE ALL ON lab_exercises FROM public;\s*\n\s*REVOKE ALL ON lab_exercises FROM anon;\s*\n\s*REVOKE ALL ON lab_exercises FROM authenticated;/i,
    );
    // لا جدول-level SELECT — كان يكشف test_cases/hints.
    expect(lab).not.toMatch(/GRANT SELECT ON lab_exercises TO authenticated;/i);
    // المنح العمودي على الأعمدة الآمنة فقط — test_cases/hints غائبان.
    const grantMatch = lab.match(/GRANT SELECT \(([^)]+)\)\s+ON lab_exercises TO authenticated;/i);
    expect(grantMatch).not.toBeNull();
    const cols = grantMatch![1].split(",").map((c) => c.trim().toLowerCase());
    expect(cols).not.toContain("test_cases");
    expect(cols).not.toContain("hints");
    expect(cols).toContain("starter_code");
    // service_role يكتب كاملًا.
    expect(lab).toMatch(/GRANT ALL ON lab_exercises TO service_role;/i);
    expect(lab).not.toMatch(/GRANT[^\n]*TRUNCATE[^\n]*ON lab_exercises/i);
  });

  it("db/164 lab_attempts: revoke من public/anon/authenticated + select owner + all service_role", () => {
    expect(lab).toMatch(
      /REVOKE ALL ON lab_attempts FROM public;\s*\n\s*REVOKE ALL ON lab_attempts FROM anon;\s*\n\s*REVOKE ALL ON lab_attempts FROM authenticated;/i,
    );
    expect(lab).toMatch(/GRANT SELECT ON lab_attempts TO authenticated;/);
    expect(lab).toMatch(/GRANT ALL ON lab_attempts TO service_role;/i);
    expect(lab).not.toMatch(/GRANT[^\n]*INSERT[^\n]*ON lab_attempts/i);
    expect(lab).not.toMatch(/GRANT[^\n]*TRUNCATE[^\n]*ON lab_attempts/i);
  });

  it("RLS مفعّلة على الجداول المقفلة — GRANT SELECT لا يغني عنها (شرط المستخدم)", () => {
    expect(visualAssets).toMatch(/alter table public\.visual_assets enable row level security;/i);
    expect(lab).toMatch(/ALTER TABLE lab_exercises ENABLE ROW LEVEL SECURITY;/i);
    expect(lab).toMatch(/ALTER TABLE lab_attempts ENABLE ROW LEVEL SECURITY;/i);
    expect(skillEvidence).toMatch(/alter table public\.skill_evidence enable row level security;/i);
  });

  it("lab_attempts تُكتب من مسار التنفيذ عبر service client فقط — النتائج لا تُقبل من العميل", () => {
    const labRun = read("app/api/lab/run/route.ts");
    // الكتابة عبر service client حصرًا — لا كتابة بعميل المستخدم عبر REST.
    expect(labRun).toMatch(/createServiceClient\(\)\s*\n?\s*\.from\("lab_attempts"\)/);
    expect(labRun).not.toMatch(/supabase\s*\n?\s*\.from\("lab_attempts"\)/);
    // العميل يرسل الكود فقط — tests_total/passed تُحسب سيرفر-سايد من التنفيذ.
    expect(labRun).not.toMatch(/p_passed|clientPassed|body\.passed|body\.tests_passed/i);
  });

  it("db/163 visual_assets: ملكية صارمة بلا أي سياسة update — لا قراءة ولا حذف ولا تعديل لغير المالك", () => {
    // الثلاث سياسات مشروطة بـ auth.uid() = user_id.
    for (const policy of ["visual_assets_select_own", "visual_assets_insert_own", "visual_assets_delete_own"]) {
      const policyBlock = visualAssets.slice(visualAssets.indexOf(policy));
      expect(policyBlock, policy).toMatch(/auth\.uid\(\) = user_id/);
    }
    // لا سياسة update إطلاقًا — الأصل ثابت بعد إنشائه (immutability مقصودة).
    expect(visualAssets).not.toMatch(/create policy visual_assets_update/i);
  });
});
