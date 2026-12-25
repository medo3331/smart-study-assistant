// lib/ai/prompt-builder.ts
// Data Builder — يحوّل بيانات الطالب (Profile + Context) لكتلة بيانات غير موثوقة.
//
// Phase 2.2 — Prompt Architecture v2:
//   قبل كده الملف ده كان بيطلع هوية تانية متعارضة ("ماجيكلي — منسق تعلّم شخصي")
//   وبتتقدّم في أول الـ system prompt قبل هوية Magic Agent الرسمية، فكان عندنا
//   شخصيتين بيتنافسوا. الدور اتحوّل: هوية Magic Agent مصدرها الوحيد
//   `lib/magic/persona-prompt.ts`، والملف ده بيبني **بيانات فقط** — مفيش هوية،
//   ولا قواعد شخصية، ولا تعليمات سلوكية — بتنحقن ككتلة بيانات (Zone 2) في
//   البنية الجديدة. توجيه التعامل مع نقاط الضعف بلطف موجود مرة واحدة في
//   الهوية نفسها ("التكيّف المستمر" + "لا تسخر") — مش مكرر هنا مع كل طلب.
//
// توافق مؤقت مع الـ routes الحالية (/api/chat و /api/unified-ai):
//   `buildSystemPrompt` لسه موجود بنفس التوقيع ويرجع نص البيانات فقط (بدون
//   هوية) عشان الـ routes تفضل شغالة لحد ما تتحوّل للبنية الجديدة في 2.3/2.5.

import { getDetailedAIContext } from "@/lib/education/context";
import { GOALS_OPTIONS, STYLE_OPTIONS } from "@/lib/onboarding/options";
import type { PromptDataBlock } from "@/lib/ai/prompt-architecture";

/** تسمية كتلة بيانات ملف الطالب — تظهر داخل غلاف Zone 2. */
export const STUDENT_PROFILE_DATA_LABEL = "ملف الطالب التعليمي (Profile)";

/** الاسم الافتراضي القديم في قاعدة البيانات يُعامل كأنه غير متوفر (لقب ممنوع في الهوية). */
const LEGACY_DEFAULT_NAME = "يا بطل";

function formatStudentProfileData(ctx: Awaited<ReturnType<typeof getDetailedAIContext>>): string {
  const goalsNames = (Array.isArray(ctx.goals) ? ctx.goals : [])
    .map((gId: string) => GOALS_OPTIONS.find((o) => o.id === gId)?.labelAr)
    .filter(Boolean);

  const styleInfo = STYLE_OPTIONS.find((o) => o.id === ctx.style);
  const styleDescription = styleInfo
    ? `${styleInfo.labelAr} (${styleInfo.emoji})`
    : "غير محدد";

  // وصف المرحلة التعليمية — بيانات وصفية فقط.
  let educationInfo: string;
  if (ctx.university && ctx.faculty) {
    educationInfo = `طالب جامعي في ${ctx.university}، كلية ${ctx.faculty}${ctx.department ? `، قسم ${ctx.department}` : ""}`;
  } else if (ctx.stage && ctx.grade) {
    educationInfo = `طالب في ${ctx.stage}${ctx.grade ? ` (${ctx.grade})` : ""}${ctx.track ? ` — شعبة ${ctx.track}` : ""}`;
  } else if (ctx.persona === "grad") {
    educationInfo = "خريج";
  } else if (ctx.persona === "freelancer") {
    educationInfo = "مستقل (Freelancer)";
  } else {
    educationInfo = "غير محددة";
  }

  const subjectsText = ctx.subjects && ctx.subjects.length > 0 ? ctx.subjects.join("، ") : "غير محددة";
  const goalsText = goalsNames.length > 0 ? goalsNames.join(" و ") : "غير محددة";

  const name = (ctx.name || "").trim() || "الطالب";
  const nameLine = name === LEGACY_DEFAULT_NAME ? "غير متوفر" : name;

  // نقاط الضعف — أرقام وحقائق فقط، بدون أي توجيه سلوكي.
  // mastery_level في القاعدة نسبة 0-1 (check constraint) — تُعرض كنسبة مئوية.
  const weaknessesLines =
    ctx.weaknesses && ctx.weaknesses.length > 0
      ? ctx.weaknesses
          .map(
            (w, i: number) =>
              `${i + 1}. درس "${w.topic}" في مادة [${w.subject}] — أخطاء: ${w.errorCount} مرات، نسبة الإتقان الحالية: ${Math.round(Number(w.mastery ?? 0) * 100)}%.`,
          )
          .join("\n")
      : "لا توجد نقاط ضعف مسجلة.";

  return [
    `اسم الطالب: ${nameLine}`,
    `الخلفية التعليمية: ${educationInfo}`,
    `المواد المستهدفة: ${subjectsText}`,
    `الأهداف التعليمية: ${goalsText}`,
    `أسلوب التعلم المفضل: ${styleDescription}`,
    "نقاط الضعف المسجلة (من الاختبارات الأخيرة):",
    weaknessesLines,
  ].join("\n");
}

/** بناء كتلة بيانات ملف الطالب — للحقن في Zone 2 عبر prompt-architecture. */
export async function buildStudentContextBlock(userId: string): Promise<PromptDataBlock> {
  const ctx = await getDetailedAIContext(userId);
  return {
    label: STUDENT_PROFILE_DATA_LABEL,
    content: formatStudentProfileData(ctx),
  };
}

/** توافق مؤقت: نص البيانات فقط بدون هوية ولا تعليمات — بنفس توقيع الدالة القديم. */
export async function buildSystemPrompt(userId: string): Promise<string> {
  const block = await buildStudentContextBlock(userId);
  return block.content;
}
