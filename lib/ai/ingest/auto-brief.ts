/* ==========================================================================
   ⚡ Auto Brief — موجز تلقائي فور الرفع (المرحلة 1 من تجربة مساحة العمل)
   ==========================================================================
   الهدف: الطالب الجديد يشوف قيمة فورية أول ما يرفع ملف — بلا أي نقرة:
     1) ملخص هرمي مُغطّي للصفحات (نفس منطق /documents/[id]/summary).
     2) 3 أسئلة مفتاحية من الملخص — بنداء LLM واحد رخيص.
   ثم يُخزَّن على documents (summary + key_questions) و materials
   (summary مقتطع + key_questions) — الكارت والـ modal يقرأوا من materials.

   ⚠️ **مجاني عمدًا**: دي «أول 60 ثانية» اللي بتخلي الطالب يفهم النظام —
      خصم كريدت تلقائي على الرفع هيكون مفاجأة سيئة. الموديل الاقتصادي
      (gpt-oss-20b) وسقف نصوص صريح يحمي الكلفة.
   ⚠️ best-effort دائمًا: كل فشل يُسجَّل ويُسقط بصمت — الرفع نفسه ما يتأثرش.
   ========================================================================== */

import { getDocumentUnits, type DocumentUnitsPage } from "./retrieval";
import { summarizeDocument } from "./summarize";
import { callGroqWithModel } from "@/lib/unified-ai/unified-ai";

/** نفس موديل الملخص الاقتصادي في /documents/[id]/summary. */
const BRIEF_MODEL = "openai/gpt-oss-20b";
const BRIEF_SYSTEM =
  "أنت مساعد أكاديمي دقيق: تُلخّص فقط المحتوى المُعطى ولا تخترع أبدًا.";

export type AutoBriefResult = {
  summary: string;
  questions: string[];
  pagesCovered: number;
  complete: boolean;
};

export type AutoBriefTargets = {
  userId: string;
  /** ملف مساحة العمل (materials.id) — الكارت بيقرأ منه. */
  materialId: string;
  /** مستند الفهرسة (documents.id) — اختياري: موجود للملفات المُفهرسة فقط. */
  documentId?: string | null;
};

/** استخراج مصفوفة أسئلة من رد النموذج — JSON أو أسطر، بحصانة من الحشو. */
function parseQuestions(raw: string): string[] {
  const cleaned = raw.trim();
  // جرّب JSON أولًا — النموذج بيتوجّه ليرد مصفوفة.
  const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        return parsed
          .map((q) => (typeof q === "string" ? q.trim() : ""))
          .filter((q) => q.length > 8 && q.length < 300)
          .slice(0, 3);
      }
    } catch {
      /* أسفل: fallback للأسطر */
    }
  }
  // fallback: أسطر تبدأ بأرقام أو شرطات.
  return cleaned
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter((q) => q.length > 8 && q.length < 300)
    .slice(0, 3);
}

/** نداء LLM واحد بسيط — (prompt) ⇒ نص، نفس عقد summarizeDocument. */
async function complete(prompt: string): Promise<string> {
  const res = await callGroqWithModel(
    prompt,
    BRIEF_MODEL,
    "ar",
    BRIEF_SYSTEM,
    undefined,
    undefined,
    90_000,
  );
  if (!res.ok) throw new Error(res.error);
  return res.content;
}

function toSummaryUnits(units: DocumentUnitsPage[]) {
  return units.map((u) => ({ page: u.page, text: u.text, empty: u.empty }));
}

/**
 * ⚡ يولّد ويخزّن الموجز التلقائي — best-effort بلا رمي استثناءات.
 * يُستدعى من `after()` في /api/files/complete بعد نجاح الفهرسة،
 * ومنه تُحدَّث documents وmaterials معًا.
 */
export async function runAutoBrief(
  privileged: ReturnType<typeof import("@/lib/supabase/admin").createServiceClient>,
  targets: AutoBriefTargets,
): Promise<AutoBriefResult | null> {
  try {
    if (!targets.userId || !targets.materialId) return null;

    // 1) الوحدات — من الفهرسة الموحّدة (الموجودة فعلًا بعد ingest).
    let units: DocumentUnitsPage[] = [];
    if (targets.documentId) {
      units = await getDocumentUnits(privileged, targets.userId, targets.documentId);
    }

    let summary = "";
    let pagesCovered = 0;
    let complete_ = false;

    if (units.filter((u) => !u.empty && u.text.trim().length > 0).length > 0) {
      // 2) ملخص هرمي بتغطية موثّقة — نفس خط /documents/[id]/summary.
      const result = await summarizeDocument(units, { complete });
      summary = result.summary;
      pagesCovered = result.coverage.pagesCovered.length;
      complete_ = result.complete;
    }

    if (!summary.trim()) return null;

    // 3) الأسئلة المفتاحية — نداء واحد على الملخص (مش النص كله).
    let questions: string[] = [];
    try {
      const qRaw = await complete(
        `من الملخص الأكاديمي ده، اكتب بالضبط 3 أسئلة مفتاحية بالعربية بتختبر فهم جوهر المحتوى — الأسئلة اللي لو الطالب قادر يجاوبهم يبقى فاهم الدرس. ردّ بمصفوفة JSON نصوص بس، من غير أي كلام تاني.\n\n--- الملخص ---\n${summary.slice(0, 6000)}`,
      );
      questions = parseQuestions(qRaw);
    } catch (qErr) {
      console.warn("auto-brief: questions failed (summary kept):", qErr);
    }

    // 4) التخزين — documents كاملًا، materials مقتطعًا للكارت.
    const summaryForDoc = summary.slice(0, 20_000);
    const summaryForCard = summary.slice(0, 600);
    const questionsJson = questions.length > 0 ? questions : null;

    if (targets.documentId) {
      const { error } = await privileged
        .from("documents")
        .update({ summary: summaryForDoc, key_questions: questionsJson })
        .eq("user_id", targets.userId)
        .eq("id", targets.documentId);
      if (error) console.warn("auto-brief: documents update failed:", error.message);
    }

    const { error: mErr } = await privileged
      .from("materials")
      .update({ summary: summaryForCard, key_questions: questionsJson })
      .eq("user_id", targets.userId)
      .eq("id", targets.materialId);
    if (mErr) console.warn("auto-brief: materials update failed:", mErr.message);

    return { summary: summaryForCard, questions, pagesCovered, complete: complete_ };
  } catch (err) {
    // السقوط الرقيق مقصود: الرفع ما يتأثرش أبدًا.
    console.warn("auto-brief: skipped (non-blocking):", err);
    return null;
  }
}
