/* ============================================================================
   Phase 3 — Learning Experience: static contract & security tests
   ---------------------------------------------------------------------------
   نفس نمط tests/phase2-diagnostic-api.test.ts: الضمانات هنا بنائية (structural)
   وليست سلوكية — «الأدلة تُسجّل سيرفر-سايد بملكية مثبتة»، «الإتقان معروض من
   user_weaknesses المالك فقط»، «الموضوعات الضعيفة تغذي focusTopics الموجود».
   اختبار سلوكي كامل يحتاج Supabase حي؛ العقد البنائي يثبت عند كل commit.
   ========================================================================== */

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");

/** Strips comments so prose about a pattern cannot satisfy or break a match. */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

const diagnosticSubmitSrc = readFileSync(
  join(root, "app", "api", "diagnostic", "submit", "route.ts"),
  "utf8",
);
const aiDiagnosticSubmitSrc = readFileSync(
  join(root, "app", "api", "diagnostic", "ai", "submit", "route.ts"),
  "utf8",
);
const curriculumGenerateSrc = readFileSync(
  join(root, "app", "api", "curriculum", "generate", "route.ts"),
  "utf8",
);
const progressPageSrc = readFileSync(
  join(root, "app", "dashboard", "progress", "page.tsx"),
  "utf8",
);
const skillEvidenceSql = readFileSync(join(root, "db", "166-skill-evidence.sql"), "utf8");

describe("Phase 3.1 — diagnostic submit records owner-scoped skill evidence", () => {
  it("regular diagnostic submit records per-topic evidence via the service client", () => {
    const code = codeOnly(diagnosticSubmitSrc);
    expect(code).toContain('admin.rpc("record_skill_evidence"');
    expect(code).toContain('admin.rpc("refresh_user_skill_mastery"');
    // الملكية من المستخدم المصادق عليه، ليس من جسم الطلب.
    expect(code).toContain("p_user: user.id");
    expect(code).toContain("p_source_id: sessionId");
    // per topic: كل TopicStat من scoreDiagnosticSession يصبح دليلًا.
    expect(code).toContain("result.topic_performance");
  });

  it("regular diagnostic submit never trusts a body-supplied user id", () => {
    const code = codeOnly(diagnosticSubmitSrc);
    expect(code).not.toMatch(/body\.(user_id|userId)/);
  });

  it("AI diagnostic submit records evidence only for diagnostic mode (not final_sim)", () => {
    const code = codeOnly(aiDiagnosticSubmitSrc);
    expect(code).toContain('admin.rpc("record_skill_evidence"');
    expect(code).toContain("p_user: user.id");
    expect(code).toContain('diagMode === "diagnostic"');
  });

  it("skill_evidence schema is idempotent on retries and locked from authenticated writes", () => {
    const sql = skillEvidenceSql;
    // UNIQUE + ON CONFLICT DO NOTHING ⇒ إعادة المحاولة no-op (نفس source_id).
    expect(sql).toContain("unique (user_id, evidence_type, source_id, topic_name)");
    expect(sql).toMatch(/on conflict \(user_id, evidence_type, source_id, topic_name\)\s*do nothing/i);
    // لا EXECUTE للمصادَقين على كاتب الأدلة — الكتابة من السيرفر فقط.
    expect(sql).toContain("revoke execute on function public.record_skill_evidence");
    expect(sql).toContain("grant execute on function public.record_skill_evidence");
  });
});

describe("Phase 3.2 — dashboard progress surfaces real skill mastery", () => {
  it("reads user_weaknesses owner-scoped (RLS + explicit user filter)", () => {
    const code = codeOnly(progressPageSrc);
    expect(code).toContain('.from("user_weaknesses")');
    expect(code).toContain('.eq("user_id", user.id)');
    expect(code).toContain("skillMasteryViewFromRows");
  });

  it("does not invent percentages: view items come from the pure helper only", () => {
    const code = codeOnly(progressPageSrc);
    // لا حساب نسبة يدوي في الصفحة نفسها — التحويل في lib/skill-mastery-view.ts.
    expect(code).not.toMatch(/mastery_level\s*\*\s*100/);
  });
});

describe("Phase 3.3 — weak topics feed the existing curriculum focusTopics input", () => {
  it("curriculum generate reads weak topics owner-scoped and fills focusTopics only when the client sent none", () => {
    const code = codeOnly(curriculumGenerateSrc);
    expect(code).toContain("requireUser");
    expect(code).toContain("weakFocusTopicsFromRows");
    expect(code).toContain('.from("user_weaknesses")');
    expect(code).toContain('.eq("user_id", userId)');
    expect(code).toContain("input.focusTopics.length === 0");
  });

  it("curriculum generate never trusts a body-supplied user id and does not read planner_goals", () => {
    const code = codeOnly(curriculumGenerateSrc);
    expect(code).not.toMatch(/body\.(user_id|userId)/);
    // planner_goals جدول يومي — ليس مصدر إتقان ولا مدخل توليد.
    expect(code).not.toContain("planner_goals");
  });
});
