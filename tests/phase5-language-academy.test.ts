/**
 * Phase 5 — عقد أمان أكاديمية اللغة (static contract على نمط
 * tests/phase4-academy-security.test.ts).
 *
 * يثبّت:
 *   1. كل روات language-academy تستخدم requireUser (لا وصول للزوار).
 *   2. placement: العميل يرسل {questionId, choice} فقط — لا user id ولا إجابة
 *      صحيحة من body؛ التصحيح سيرفر-سايد عبر scoreCefrPlacement.
 *   3. dashboard/vocab: قراءة owner-scoped بـ eq صريح على user.id.
 *   4. exercises/speaking: تصحيح حتمي — لا حارس كريدت ولا provider call
 *      (التمارين deterministic ومجانة).
 *   5. writing: حارس كريدت + refund + runAiTask موحّد — لا provider call مباشر،
 *      والنص داخل builder معزول (untrusted envelope).
 *   6. STT واعي باللغة: transcribe بـ whitelist، وuseMic/useSpeak يقبلان lang.
 *   7. migration Phase 5: RLS + كتابة service-only + owner read فقط.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");

const placementRoute = read("app/api/language-academy/placement/route.ts");
const dashboardRoute = read("app/api/language-academy/dashboard/route.ts");
const vocabRoute = read("app/api/language-academy/vocab/route.ts");
const exercisesRoute = read("app/api/language-academy/exercises/route.ts");
const writingRoute = read("app/api/language-academy/writing/route.ts");
const speakingRoute = read("app/api/language-academy/speaking/route.ts");
const transcribeRoute = read("app/api/voice/transcribe/route.ts");
const speechLib = read("lib/speech.ts");
const creditPricing = read("lib/ai/credit-pricing.ts");
const migration = read("supabase/migrations/20261226000000_phase5_language_academy.sql");
const dashboardComponent = read("components/language-academy/LanguageAcademyDashboard.tsx");
const exercisesLib = read("lib/language-academy/exercises.ts");

describe("1) المصادقة على كل روات أكاديمية اللغة", () => {
  for (const [name, src] of [
    ["placement", placementRoute],
    ["dashboard", dashboardRoute],
    ["vocab", vocabRoute],
    ["exercises", exercisesRoute],
    ["writing", writingRoute],
    ["speaking", speakingRoute],
  ] as const) {
    it(`app/api/language-academy/${name}/route.ts يستخدم requireUser`, () => {
      expect(src).toContain("requireUser");
    });
  }
});

describe("2) placement — لا هوية ولا إجابة من body العميل", () => {
  it("لا يقرأ أي user id من body", () => {
    expect(placementRoute).not.toMatch(/body\??\.(user|userId|user_id)/);
    expect(placementRoute).not.toContain("p_user");
  });

  it("ينقّي الإجابات لـ {questionId, choice} فقط قبل التصحيح", () => {
    expect(placementRoute).toContain("questionId");
    expect(placementRoute).toContain("choice");
    expect(placementRoute).toContain("scoreCefrPlacement(answers)");
  });

  it("goal يُقبل من whitelist فقط", () => {
    expect(placementRoute).toContain("isLanguageGoal");
  });
});

describe("3) dashboard/vocab — إتقان owner-scoped فقط", () => {
  it("dashboard يقرأ user_weaknesses و language_vocab_cards بـ eq صريح على user.id", () => {
    expect(dashboardRoute).toContain('.from("user_weaknesses")');
    expect(dashboardRoute).toContain('.from("language_vocab_cards")');
    expect(dashboardRoute).toContain('.eq("user_id", user.id)');
  });

  it("dashboard لا يقبل user id من query", () => {
    expect(dashboardRoute).not.toMatch(/searchParams\.get\(["']user/);
  });

  it("vocab POST يكتب عبر service client فقط (RLS يمنع كتابة العملاء)", () => {
    expect(vocabRoute).toContain("createServiceClient");
    expect(vocabRoute).toContain("reviewCard");
    expect(vocabRoute).toContain("@/lib/lesson/srs"); // إعادة استخدام Leitner الحالي
  });
});

describe("4) exercises/speaking — تصحيح حتمي مجانًا (بلا كريدت AI)", () => {
  it("exercises يستخدم checkExerciseAnswer الحتمي ولا يستورد حارس كريدت", () => {
    expect(exercisesRoute).toContain("checkExerciseAnswer");
    expect(exercisesRoute).not.toContain("guardAiAccessAndReserve");
    expect(exercisesRoute).not.toContain("runAiTask");
  });

  it("speaking يستخدم scoreSpeakingTranscript الحتمي ولا provider call", () => {
    expect(speakingRoute).toContain("scoreSpeakingTranscript");
    expect(speakingRoute).not.toContain("guardAiAccessAndReserve");
    expect(speakingRoute).not.toContain("runAiTask");
  });

  it("exercises/speaking يسجّلان الأدلة best-effort عبر record_skill_evidence", () => {
    for (const src of [exercisesRoute, speakingRoute]) {
      expect(src).toContain("buildLanguageEvidenceParams");
      expect(src).toContain('admin.rpc("record_skill_evidence", evidence)');
      expect(src).toContain("refresh_user_skill_mastery");
    }
  });
});

describe("5) writing — لا provider call مباشر خارج المسار الموحّد", () => {
  it("يستخدم حارس الكريدت وrefund والنداء الموحّد runAiTask بسعر مخصص", () => {
    expect(writingRoute).toContain("guardAiAccessAndReserve");
    expect(writingRoute).toContain("refundAiCreditIfNeeded");
    expect(writingRoute).toContain("runAiTask");
    expect(writingRoute).toContain('getCreditCost("language-writing-correction")');
  });

  it("لا يستورد أي provider مباشرة", () => {
    expect(writingRoute).not.toMatch(/import .*Provider.* from/);
    expect(writingRoute).not.toContain("callGroq");
    expect(writingRoute).not.toContain("OpenAI");
  });

  it("يبني الرسائل عبر builder المعزول (untrusted envelope)", () => {
    expect(writingRoute).toContain("buildWritingCorrectionMessages");
  });

  it("CREDIT_COSTS يحتوي سعر language-writing-correction", () => {
    expect(creditPricing).toContain('"language-writing-correction": 1');
  });
});

describe("6) STT واعي باللغة (whitelist ar/en)", () => {
  it("transcribe يقبل language من whitelist بدل hardcoded ar", () => {
    expect(transcribeRoute).toContain("normalizeSttLanguage");
    expect(transcribeRoute).toContain("whisperLanguageCode(language)");
    expect(transcribeRoute).not.toContain('upstream.append("language", "ar")');
  });

  it("useMic/useSpeak يقبلان lang مع افتراضي ar (السلوك القديم محفوظ)", () => {
    expect(speechLib).toContain('lang = "ar"');
    expect(speechLib).toContain('lang === "en" ? "en-US" : "ar-EG"');
  });
});

describe("7) migration Phase 5 — RLS وكتابة service-only", () => {
  it("RLS مفعّل على الجداول الثلاثة", () => {
    for (const table of ["language_academy_profiles", "language_vocab_cards", "language_academy_attempts"]) {
      expect(migration).toContain(`alter table public.${table} enable row level security`);
    }
  });

  it("لا كتابة للعملاء: REVOKE صريح + GRANT select فقط", () => {
    for (const table of ["language_academy_profiles", "language_vocab_cards", "language_academy_attempts"]) {
      expect(migration).toContain(`revoke all on public.${table} from authenticated`);
      expect(migration).toContain(`grant select on public.${table} to authenticated`);
    }
    expect(migration).not.toMatch(/grant (insert|update|delete|all) on public\.language_\w+ to authenticated/i);
  });

  it("قراءة المالك فقط عبر auth.uid() = user_id", () => {
    const policies = migration.match(/create policy "[^"]+" on public\.\w+[^;]*;/gi) ?? [];
    expect(policies.length).toBe(3);
    for (const policy of policies) {
      expect(policy).toContain("for select");
      expect(policy).toContain("using (auth.uid() = user_id)");
      expect(policy).not.toMatch(/for (insert|update|delete)/i);
    }
  });

  it("المigration idempotent (IF NOT EXISTS / DROP POLICY IF EXISTS)", () => {
    expect(migration).toContain("create table if not exists public.language_academy_profiles");
    expect(migration).toContain("create table if not exists public.language_vocab_cards");
    expect(migration).toContain("create table if not exists public.language_academy_attempts");
    expect(migration).toContain("drop policy if exists");
  });

  it("قيود CEFR والأهداف whitelist في الجدول", () => {
    expect(migration).toContain("cefr_level in ('A1','A2','B1','B2','C1','C2')");
    expect(migration).toContain("goal in ('general','travel','work','exam','conversation')");
  });

  it("REVOKE صريح من PUBLIC + anon + authenticated على كل جدول", () => {
    for (const table of ["language_academy_profiles", "language_vocab_cards", "language_academy_attempts"]) {
      expect(migration).toContain(`revoke all on public.${table} from public;`);
      expect(migration).toContain(`revoke all on public.${table} from anon;`);
      expect(migration).toContain(`revoke all on public.${table} from authenticated;`);
      // service_role grants صريحة ومحتفظ بها
      expect(migration).toContain(`grant all on public.${table} to service_role;`);
    }
  });
});

describe("8) SpeakingTab — endpoint صحيح (لا مسار فرعي غير موجود)", () => {
  it("الواجهة لا تستدعي /api/language-academy/speaking/phrases", () => {
    expect(dashboardComponent).not.toContain("/api/language-academy/speaking/phrases");
  });

  it("الواجهة تستدعي GET /api/language-academy/speaking مع level", () => {
    expect(dashboardComponent).toContain("/api/language-academy/speaking");
    expect(dashboardComponent).toContain("?level=");
  });

  it("speaking route يُصدّر GET handler", () => {
    expect(speakingRoute).toMatch(/export async function GET/);
  });
});

describe("9) placement — saved صادق (لا ادّعاء بحفظ فاشل)", () => {
  it("الراوت لا يرجّع saved:true بشكل ثابت — true فقط بعد نجاح upsert", () => {
    expect(placementRoute).not.toContain("saved: true");
    expect(placementRoute).toContain("saved = true");
    expect(placementRoute).toContain("saved,");
  });

  it("الراوت يرجّع saveError آمن عند فشل الحفظ", () => {
    expect(placementRoute).toContain("PROFILE_SAVE_FAILED");
  });

  it("الواجهة تتعامل مع saved:false بدون ادّعاء الحفظ", () => {
    expect(dashboardComponent).toContain("data.saved");
    expect(dashboardComponent).toContain("saveFailed");
  });
});

describe("10) exercises — لا answer key في أي رد عميل", () => {
  it("الراوت لا يرجع correctAnswer", () => {
    expect(exercisesRoute).not.toContain("correctAnswer");
  });

  it("الدالة النقية نفسها لا ترجع correctAnswer", () => {
    expect(exercisesLib).not.toContain("correctAnswer");
  });

  it("الواجهة تعرض صح/غلط بدون الإجابة الصحيحة", () => {
    expect(dashboardComponent).not.toContain("correctAnswer");
  });
});

describe("11) لا value-import من cefr.ts في كود العميل (بنك correctIndex سيرفر-فقط)", () => {
  it("الواجهة تستورد التسميات من labels.ts فقط", () => {
    expect(dashboardComponent).toContain("@/lib/language-academy/labels");
    // أي value import (مش type import) من cefr.ts في الكومبوننت = تسريب بنك الأسئلة
    expect(dashboardComponent).not.toMatch(/import\s*\{[^}]*\}\s*from\s*"@\/lib\/language-academy\/cefr"/);
  });
});
