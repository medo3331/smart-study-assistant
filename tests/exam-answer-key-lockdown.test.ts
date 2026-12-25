import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * 🔒 حارس أمان امتحانات — Assessment Intelligence Phase 1 (1.1):
 * مفتاح الإجابة للامتحان المولَّد **لا يغادر السيرفر** — نفس العقد
 * المجرَّب في بنك الامتحانات الرسمي (exam-bank/questions: never fetched).
 *
 * المرجع: MAGICLY_ASSESSMENT_INTELLIGENCE_ARCHITECTURE_V1.md §7-س1 (P0)
 * + db/169-exam-answer-key-lockdown.sql.
 */
function read(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");
}

const PAPER_ROUTE = "app/api/exam-sessions/[id]/paper/route.ts";
const PROCESS_ROUTE = "app/api/exam-sessions/[id]/items/[itemId]/process/route.ts";
const ANSWERS_ROUTE = "app/api/exam-sessions/[id]/answers/route.ts";
const STATE_ROUTE = "app/api/exam-sessions/[id]/route.ts";
const PAPER_COMPONENT = "components/exams/ExamPaper.tsx";
const RESULTS_COMPONENT = "components/exams/ExamResults.tsx";
const LOCKDOWN_MIGRATION = "db/169-exam-answer-key-lockdown.sql";

describe("لا قراءة مباشرة لـresult_json من عميل Supabase", () => {
  it("ExamPaper بيقرا من مسار الإسقاط الآمن — مش من exam_session_items", () => {
    const component = read(PAPER_COMPONENT);
    expect(component).toContain("/paper`");
    expect(component).not.toContain('from("exam_session_items")');
  });

  it("ExamResults بيقرا من مسار الإسقاط الآمن — مش من exam_session_items", () => {
    const component = read(RESULTS_COMPONENT);
    expect(component).not.toContain('from("exam_session_items")');
  });
});

describe("مسار الورقة الآمنة", () => {
  it("الراوت بيبني النسخة الآمنة بالإسقاط — stripExamQuestionForClient", () => {
    const route = read(PAPER_ROUTE);
    expect(route).toContain("stripExamQuestionForClient");
    // الإسقاط فقط أثناء الحل — النسخة الكاملة بعد التسليم حصراً.
    expect(route).toContain('status === "completed"');
  });

  it("راوت المعالجة مابيرجّعش الورقة في استجابته", () => {
    const route = read(PROCESS_ROUTE).replace(/\r\n/g, "\n");
    // 🔒 لا استجابة NextResponse.json تحمل مفتاح `result` (الورقة) —
    //    `saveResult` السيرفري مسموح، اللي ممنوع هو ردّ الـHTTP.
    expect(route).not.toMatch(/NextResponse\.json\(\{[^}]*\bresult\b/);
    expect(route).not.toContain("result: claimed.data.state.result_json");
  });

  it("راوت الحالة مابيقراش result_json أصلاً", () => {
    const route = read(STATE_ROUTE).replace(/\r\n/g, "\n");
    // لا SELECT يجلب العمود ولا قراءة/كتابة له في الكود (التعليقات مسموحة).
    expect(route).not.toMatch(/\.select\([^)]*result_json/i);
    expect(route).not.toMatch(/\bresult_json\s*[:=,)]/);
  });
});

describe("تصحيح سيرفري + احترام الاستبعادات", () => {
  it("راوت الإجابات بيقرا المخزون بـservice-role بعد إثبات الملكية", () => {
    const route = read(ANSWERS_ROUTE).replace(/\r\n/g, "\n");
    expect(route).toContain("readExcludedKeys");
    // 🔒 القارئ للمخزون (المفتاح) هو admin — الترتيب: session عبر العميل أولاً.
    expect(route).toContain('admin\n    .from("exam_session_items")');
  });
});

describe("migration 169 — القفل على مستوى القاعدة", () => {
  it("سحب SELECT العام + قصر الأعمدة بدون result_json/claim_token", () => {
    const migration = read(LOCKDOWN_MIGRATION);
    expect(migration).toContain("revoke select on public.exam_session_items from authenticated");
    expect(migration).toMatch(/grant select \(([\s\S]+)\) on public\.exam_session_items to authenticated/);
    const grant = /grant select \(([\s\S]+)\) on public\.exam_session_items to authenticated/.exec(
      migration
    )![1];
    expect(grant).not.toContain("result_json");
    expect(grant).not.toContain("claim_token");
  });

  it("RPC حالة البند اتستبدل — بدون result_json", () => {
    const migration = read(LOCKDOWN_MIGRATION);
    expect(migration).toContain("create or replace function public.get_exam_session_item_state");
    expect(migration).not.toMatch(/result_json jsonb/);
  });
});
