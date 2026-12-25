/**
 * Phase 4 — عقد أمان أكاديمية البرمجة (static contract على نمط
 * tests/phase8-9-migration-security.test.ts).
 *
 * يثبّت:
 *   1. كل روات أكاديمية جديدة تستخدم requireUser (لا وصول للزوار).
 *   2. placement: العميل يرسل {questionId, choice} فقط — لا user id من body؛
 *      الحفظ عبر service role بهوية الجلسة، وsaved:true فقط عند نجاح فعلي.
 *   3. roadmap: قراءة owner-scoped (skill_evidence + programming_academy_profiles)
 *      بـ eq صريح على user.id وعزل domain=programming.
 *   4. lab/run: wiring أدلة coding_exercise + جلب التمرين الكامل عبر service role
 *      فقط + تحقق صفر اختبارات كخطأ Validation مع refund.
 *   5. mentor: حارس كريدت + refund + runAiTask موحّد — لا provider call مباشر.
 *   6. migration Phase 4: منح **عمودي** فقط على lab_exercises (test_cases/hints
 *      service-role-only)، REVOKE من PUBLIC، GRANT ALL لـ service_role،
 *      جدول programming_academy_profiles بـ owner-read وكتابة service-only،
 *      وبذور idempotent بأسماء مخفية عامة.
 *   7. projections العميل: LAB_SAFE_CLIENT_COLUMNS بلا test_cases/hints، وكل
 *      درس أكاديمية يطابقه موضوع بذور (إمكانية الاكتمال من أدلة حقيقية).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { lessonsWithoutSeedMatch, listAcademyLessons } from "@/lib/academy/curriculum";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");

const placementRoute = read("app/api/academy/placement/route.ts");
const roadmapRoute = read("app/api/academy/roadmap/route.ts");
const mentorRoute = read("app/api/academy/mentor/route.ts");
const labRunRoute = read("app/api/lab/run/route.ts");
const labHintRoute = read("app/api/lab/hint/route.ts");
const labExercisesRoute = read("app/api/lab/exercises/route.ts");
const labExercisesLib = read("lib/lab/exercises.ts");
const labMigration = read("supabase/migrations/20261225000000_phase4_lab_academy.sql");

describe("1) المصادقة على كل روات الأكاديمية", () => {
  for (const [name, src] of [
    ["placement", placementRoute],
    ["roadmap", roadmapRoute],
    ["mentor", mentorRoute],
  ] as const) {
    it(`app/api/academy/${name}/route.ts يستخدم requireUser`, () => {
      expect(src).toContain("requireUser");
    });
  }
});

describe("2) placement — لا هوية من body، حفظ بهوية الجلسة فقط", () => {
  it("لا يقرأ أي user id من body", () => {
    expect(placementRoute).not.toMatch(/body\??\.(user|userId|user_id)/);
    expect(placementRoute).not.toContain("p_user");
  });

  it("ينقّي الإجابات لـ {questionId, choice} فقط قبل التصحيح", () => {
    expect(placementRoute).toContain("questionId");
    expect(placementRoute).toContain("choice");
    expect(placementRoute).toContain("scorePlacement(answers)");
  });

  it("يحفظ عبر service role بهوية الجلسة، وعقد صادق saved/saveError (نفس Phase 5)", () => {
    expect(placementRoute).toContain("createServiceClient()");
    expect(placementRoute).toContain("user_id: user.id");
    expect(placementRoute).toContain('from("programming_academy_profiles")');
    // try/catch حول الحفظ — أي فشل (incl. createServiceClient/network) لا 500 غير JSON
    expect(placementRoute).toContain("let saved = false;");
    expect(placementRoute).toContain("} catch (e) {");
    // saved:true فقط عند نجاح فعلي؛ وإلا saved:false + كود خطأ آمن
    expect(placementRoute).toContain("saved,");
    expect(placementRoute).toContain('saveError: "PROFILE_SAVE_FAILED"');
    // الـ report يُرجع دائمًا حتى عند فشل الحفظ
    expect(placementRoute).toContain("report,");
  });
});

describe("3) roadmap — إتقان وملف محفوظ owner-scoped فقط", () => {
  it("يقرأ أدلة coding_exercise المملوكة ويعزل domain=programming", () => {
    expect(roadmapRoute).toContain('.from("skill_evidence")');
    expect(roadmapRoute).toContain('.eq("user_id", user.id)');
    expect(roadmapRoute).toContain('.eq("domain", "programming")');
    expect(roadmapRoute).toContain('.eq("evidence_type", "coding_exercise")');
  });

  it("يقرأ programming_academy_profiles owner-scoped للمستوى المحفوظ", () => {
    expect(roadmapRoute).toContain('.from("programming_academy_profiles")');
    expect(roadmapRoute).toContain('.eq("user_id", user.id)');
  });

  it("لا يقبل user id من query أو body", () => {
    expect(roadmapRoute).not.toMatch(/searchParams\.get\(["']user/);
  });
});

describe("4) lab/run — wiring أدلة + service-only للتمرين الكامل + صفر اختبارات", () => {
  it("يسجّل الدليل عبر record_skill_evidence بهوية الجلسة ومحاولة idempotent", () => {
    expect(labRunRoute).toContain("buildCodingEvidenceParams");
    expect(labRunRoute).toContain('admin.rpc("record_skill_evidence", evidence)');
    expect(labRunRoute).toContain("userId: user.id");
    expect(labRunRoute).toContain("attemptId: attemptRow.id");
  });

  it("يحدّث الإتقان عبر refresh_user_skill_mastery (الكاتب الموحد)", () => {
    expect(labRunRoute).toContain('admin.rpc("refresh_user_skill_mastery"');
  });

  it("best-effort: فشل الأدلة لا يمنع إرجاع نتيجة التشغيل", () => {
    const wiringIndex = labRunRoute.indexOf("record_skill_evidence");
    const responseIndex = labRunRoute.indexOf("buildClientRunSummary(merged");
    expect(wiringIndex).toBeGreaterThan(-1);
    expect(responseIndex).toBeGreaterThan(wiringIndex);
    const wiringBlock = labRunRoute.slice(wiringIndex - 2_000, responseIndex);
    expect(wiringBlock).toContain("catch");
  });

  it("جلب التمرين الكامل (test_cases/hints) عبر service role فقط", () => {
    expect(labRunRoute).toContain("getLabExerciseForRun(createServiceClient(), exerciseId)");
  });

  it("صفر اختبارات ⇒ خطأ Validation مع refund وليس 502 مزيف", () => {
    expect(labRunRoute).toContain("EXERCISE_HAS_NO_TESTS");
    const idx = labRunRoute.indexOf("EXERCISE_HAS_NO_TESTS");
    const block = labRunRoute.slice(idx - 600, idx + 200);
    expect(block).toContain("refundAiCreditIfNeeded");
    expect(block).toContain("422");
  });
});

describe("5) mentor — لا provider call مباشر خارج المسار الموحّد", () => {
  it("يستخدم حارس الكريدت وrefund والنداء الموحّد runAiTask", () => {
    expect(mentorRoute).toContain("guardAiAccessAndReserve");
    expect(mentorRoute).toContain("refundAiCreditIfNeeded");
    expect(mentorRoute).toContain("runAiTask");
    expect(mentorRoute).toContain('getCreditCost("lab-hint")');
  });

  it("لا يستورد أي provider مباشرة", () => {
    expect(mentorRoute).not.toMatch(/import .*Provider.* from/);
    expect(mentorRoute).not.toContain("callGroq");
    expect(mentorRoute).not.toContain("OpenAI");
  });

  it("يبني الرسائل عبر builder المعزول (untrusted envelope)", () => {
    expect(mentorRoute).toContain("buildMentorMessages");
  });
});

describe("6) migration Phase 4 — منح عمودي، service-only، profiles، بذور آمنة", () => {
  it("RLS مفعّل على الجداول الثلاثة", () => {
    expect(labMigration).toContain("alter table public.lab_exercises enable row level security");
    expect(labMigration).toContain("alter table public.lab_attempts enable row level security");
    expect(labMigration).toContain("alter table public.programming_academy_profiles enable row level security");
  });

  it("lab_exercises: لا GRANT select على مستوى الجدول — منح عمودي آمن فقط", () => {
    // لا جدول-level select للمصادَقين (كان يكشف test_cases/hints).
    expect(labMigration).not.toMatch(/grant select on public\.lab_exercises to authenticated/i);
    // المنح العمودي موجود ويحتوي الأعمدة الآمنة فقط.
    const grantMatch = labMigration.match(
      /grant select \(([^)]+)\)\s+on public\.lab_exercises to authenticated/i,
    );
    expect(grantMatch).not.toBeNull();
    const cols = grantMatch![1].split(",").map((c) => c.trim());
    for (const safe of ["id", "domain_id", "topic_name", "difficulty", "language", "title", "brief", "starter_code", "tests_count", "hints_count", "source", "version", "created_at"]) {
      expect(cols).toContain(safe);
    }
    // الأعمدة السرية غائبة عن القائمة العمودية.
    expect(cols).not.toContain("test_cases");
    expect(cols).not.toContain("hints");
  });

  it("REVOKE من PUBLIC consistently + GRANT ALL لـ service_role على الجداول", () => {
    for (const table of ["lab_exercises", "lab_attempts", "programming_academy_profiles"]) {
      expect(labMigration).toContain(`revoke all on public.${table} from public`);
      expect(labMigration).toContain(`grant all on public.${table} to service_role`);
    }
  });

  it("programming_academy_profiles: owner-read + كتابة service-only", () => {
    expect(labMigration).toContain("create table if not exists public.programming_academy_profiles");
    expect(labMigration).toContain("using (user_id = auth.uid())");
    expect(labMigration).toContain("grant select on public.programming_academy_profiles to authenticated");
    expect(labMigration).toContain("revoke all on public.programming_academy_profiles from authenticated");
  });

  it("لا سياسات كتابة للعملاء على أي جدول Phase 4", () => {
    const policies = labMigration.match(/create policy[^;]+;/gi) ?? [];
    for (const policy of policies) {
      expect(policy).not.toMatch(/for (insert|update|delete)/i);
    }
  });

  it("البذور idempotent وأسماء الاختبارات المخفية عامة (hidden-1 فقط)", () => {
    expect(labMigration).toContain("on conflict (topic_name, language, difficulty) do nothing");
    // لا اسم مخفي يكشف المدخل/المخرج (hidden-sum-1-to-7 مثلاً).
    expect(labMigration).not.toMatch(/"hidden-[a-zA-Z]/);
    expect(labMigration).toContain('"hidden-1"');
  });

  it("تزامن العدّادات الآمنة مع JSONB بعد البذور", () => {
    expect(labMigration).toContain("tests_count = jsonb_array_length");
    expect(labMigration).toContain("hints_count = jsonb_array_length");
  });
});

describe("7) projections العميل — لا test_cases/hints، وكل درس قابل للاكتمال", () => {
  it("LAB_SAFE_CLIENT_COLUMNS لا يحتوي test_cases أو hints (كتوكنات دقيقة)", () => {
    const match = labExercisesLib.match(
      /LAB_SAFE_CLIENT_COLUMNS\s*=\s*"([^"]+)"/,
    );
    expect(match).not.toBeNull();
    const cols = match![1].split(",").map((c) => c.trim());
    expect(cols).not.toContain("test_cases");
    expect(cols).not.toContain("hints");
    expect(cols).toContain("tests_count");
    expect(cols).toContain("hints_count");
  });

  it("الاستعلامات العميلية تستخدم الأعمدة الآمنة فقط", () => {
    expect(labExercisesLib).toContain(".select(LAB_SAFE_CLIENT_COLUMNS)");
    // الراوت العميل لتمرين واحد uses getLabExerciseSafe
    expect(labExercisesRoute).toContain("getLabExerciseSafe(supabase, id)");
    // مسارات run/hint تستخدم service client للصف الكامل
    expect(labHintRoute).toContain("getLabExerciseForRun(createServiceClient(), exerciseId)");
  });

  it("كل درس أكاديمية يطابقه على الأقل موضوع بذور واحد (اكتمال من أدلة حقيقية)", () => {
    // استخراج topic_name من بذور الـ migration.
    const seedTopics = [...labMigration.matchAll(/'programming', '([a-z0-9-]+)', \d+, 'python'/g)].map(
      (m) => m[1],
    );
    expect(seedTopics.length).toBeGreaterThanOrEqual(10);
    expect(listAcademyLessons().length).toBeGreaterThanOrEqual(8);
    expect(lessonsWithoutSeedMatch(seedTopics)).toEqual([]);
  });
});
