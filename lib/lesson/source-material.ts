// lib/lesson/source-material.ts
//
// 📄 مادة الدرس المرفوعة (Content Pipeline) — المصدر الأساسي للشرح لما تكون موجودة.
//
// التدفق: الطالب يرفع PDF نصي/DOCX/PPTX أو يلصق نص ⇒ استخراج (server-side عبر
// `extractDocument` الموجودة في lib/extract-text.ts) ⇒ وحدات (صفحات/شرائح/فقرات)
// ⇒ تتخزن في `lesson_content.source_material` jsonb (db/120) ⇒ الشرح يتبني عليها
// **بنفس عقد citations**: كل claim له `seg` (رقم الوحدة) + اقتباس حرفي متحقَّق
// منه (quoteOverlap ≥ 0.6) — نفس عتبة وميكانيكا التفريغ بالظبط.
//
// الملف **نقي** (pure) — مافيش fetch ولا process.env — قابل للاختبار بـ vitest.

import type { AiChatMessage } from "@/lib/ai/types";
import {
  GROUNDING_RULES,
} from "@/lib/ai/lecture-prompts";
import {
  MAX_CLAIMS_PER_SECTION,
  MAX_SECTIONS,
} from "@/lib/ai/lecture-intensive-prompts";
import {
  CITED_CITATION_RULES,
  CITED_SCHEMA,
  type LessonCitedExplanation,
  type TimedSegment,
} from "@/lib/lesson/citations";

/* ═══════════════════════════ الحدود ═══════════════════════════ */

/** أقصى عدد وحدات (صفحات/شرائح/فقرات) بتتخزن — فوقه بتقتطع. */
export const MAX_SOURCE_UNITS = 120;

/** أقصى حروف للوحدة الواحدة. */
export const MAX_SOURCE_UNIT_CHARS = 4_000;

/** أقصى حروف للنص المدمج المخزَّن. */
export const MAX_SOURCE_TEXT_CHARS = 60_000;

/** أقل عدد حروف في النص الكلي — أقل من كده المادة مش مفيدة (PDF ممسوح ضوئيًا). */
export const MIN_SOURCE_TEXT_CHARS = 120;

/* ═══════════════════════════ الأنواع ═══════════════════════════ */

/** وحدة واحدة من المادة — صفحة/شريحة/فقرة، بوسم عربي واضح للمرجع. */
export type SourceMaterialUnit = {
  /** 1-based — اللي بيتعرض للطالب. */
  number: number;
  /** وسم المرجع: «صفحة ٤» / «شريحة ٢» / «فقرة ٧». */
  label: string;
  text: string;
};

/** الشكل المخزَّن في `lesson_content.source_material`. */
export type LessonSourceMaterial = {
  fileName: string;
  /** pdf | pptx | docx | text */
  kind: string;
  units: SourceMaterialUnit[];
  /** النص المدمج — للتلخيص والفلاش كاردز والـ checkpoints. */
  text: string;
  pageCount: number;
  /** أرقام الوحدات اللي متقراتش (PDF ممسوح ضوئيًا) — الـ UI يصرّح بيها. */
  unread: number[];
  uploadedAt: string;
  /**
   * معرّف الملف الأصلي في مكتبة الطالب (مختياري — نص ملصوق ملوش) —
   * عارض المحاضرة بيستخدمه لرابط قراءة موقّع (`#page=N`). jsonb متسامح.
   */
  fileId?: string;
};

/** وسم الوحدة حسب نوعها. */
function unitLabel(kind: string, number: number): string {
  if (kind === "pptx") return `شريحة ${number}`;
  if (kind === "docx") return `فقرة ${number}`;
  return `صفحة ${number}`;
}

/**
 * بناء شكل التخزين من وحدات مستخرجة — بيقتطع بي الحدود وينضّف الفاضي.
 * بيرجّع null لو النص الكلي أقل من الحد الأدنى (مادة مش مفيدة).
 */
export function buildSourceMaterial(input: {
  fileName: string;
  kind: string;
  /** وحدات مستخرجة — text مطلوب، number 1-based. */
  units: { number: number; text: string }[];
  /** أرقام الوحدات اللي متقراتش (من extractDocument.unread). */
  unread?: number[];
  uploadedAt: string;
  /** معرّف الملف الأصلي في مكتبة الطالب (مختياري — للعارض الجانبي). */
  fileId?: string;
}): LessonSourceMaterial | null {
  const kind = input.kind.trim().slice(0, 20) || "text";
  const units: SourceMaterialUnit[] = [];
  const textParts: string[] = [];
  let totalChars = 0;

  for (const unit of input.units) {
    if (units.length >= MAX_SOURCE_UNITS) break;
    const text = typeof unit.text === "string" ? unit.text.trim().slice(0, MAX_SOURCE_UNIT_CHARS) : "";
    if (!text) continue;
    if (totalChars + text.length > MAX_SOURCE_TEXT_CHARS) break;
    totalChars += text.length;
    units.push({ number: unit.number, label: unitLabel(kind, unit.number), text });
    textParts.push(text);
  }

  const text = textParts.join("\n\n");
  if (text.replace(/\s/g, "").length < MIN_SOURCE_TEXT_CHARS) return null;

  return {
    fileName: input.fileName.trim().slice(0, 200) || "مادة الدرس",
    kind,
    units,
    text,
    pageCount: units.length,
    unread: Array.isArray(input.unread)
      ? input.unread.filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_SOURCE_UNITS)
      : [],
    uploadedAt: input.uploadedAt,
    ...(input.fileId ? { fileId: input.fileId } : {}),
  };
}

/** قراءة المادة المخزّنة — best-effort: أي شكل تالف ⇒ null. */
export function readSourceMaterial(raw: unknown): LessonSourceMaterial | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.units) || record.units.length === 0) return null;

  const units: SourceMaterialUnit[] = [];
  for (const item of record.units.slice(0, MAX_SOURCE_UNITS)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const unit = item as Record<string, unknown>;
    const text = typeof unit.text === "string" ? unit.text.trim().slice(0, MAX_SOURCE_UNIT_CHARS) : "";
    if (!text) continue;
    const number = typeof unit.number === "number" && Number.isInteger(unit.number) && unit.number > 0 ? unit.number : units.length + 1;
    const kind = typeof record.kind === "string" ? record.kind : "text";
    units.push({
      number,
      label: typeof unit.label === "string" && unit.label.trim() ? unit.label.trim().slice(0, 40) : unitLabel(kind, number),
      text,
    });
  }
  if (units.length === 0) return null;

  const storedText = typeof record.text === "string" ? record.text : units.map((u) => u.text).join("\n\n");
  return {
    fileName: typeof record.fileName === "string" && record.fileName.trim() ? record.fileName.trim().slice(0, 200) : "مادة الدرس",
    kind: typeof record.kind === "string" ? record.kind.slice(0, 20) : "text",
    units,
    text: storedText.slice(0, MAX_SOURCE_TEXT_CHARS),
    pageCount: units.length,
    unread: Array.isArray(record.unread)
      ? record.unread.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0).slice(0, MAX_SOURCE_UNITS)
      : [],
    uploadedAt: typeof record.uploadedAt === "string" ? record.uploadedAt : "",
    ...(typeof record.fileId === "string" && record.fileId.trim() ? { fileId: record.fileId.trim().slice(0, 64) } : {}),
  };
}

/**
 * دمج `fileId` في الشكل المخزَّن (raw jsonb) — للتحديث السيرفري best-effort
 * (fallback المواد المرفوعة قبل إضافة fileId). بيرجّع null لو raw مش كائن صالح
 * أو المعرّف فاضي — ولا بيغيّر في الأصل (نسخة جديدة).
 */
export function materialWithFileId(raw: unknown, fileId: string): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = fileId.trim().slice(0, 64);
  if (!id) return null;
  return { ...(raw as Record<string, unknown>), fileId: id };
}

/* ═════════════════════ التحويل لمقاطع citations ═════════════════════ */

/**
 * الوحدات ⇒ مقاطع بنفس شكل `TimedSegment` — عشان `parseCitedExplanation`
 * تتأكد من الاقتباس بنفس الدوال (quoteOverlap ≥ 0.6) من غير أي تفرّع.
 * `start`/`end` = 0 — المادة مالهاش ثواني، والمرجع المعروض بيبقى `unitLabel`.
 *
 * ⚠️ `index` = `unit.number` (مش موضع الوحدة في المصفوفة) — البرومبت بيعرض
 * `[U<رقم الوحدة>]` والموديل بينقل الرقم ده في `seg`؛ لو الفهرس كان موضعًا
 * (0-based) كان كل مرجع اتخانف بوحدة، والأخيرة (`U<N>`) اترفضت كلها.
 */
export function materialToSegments(material: LessonSourceMaterial): TimedSegment[] {
  return material.units.map((unit) => ({
    index: unit.number,
    start: 0,
    end: 0,
    text: unit.text,
  }));
}

/**
 * وسم المراجع بعد التحقق: `start` = null (مفيش ثواني) + `unitLabel`
 * (صفحة/شريحة/فقرة) — العارض بيعرض الوسم بدل التوقيت.
 */
export function attachUnitLabels(
  cited: LessonCitedExplanation,
  material: LessonSourceMaterial
): LessonCitedExplanation {
  return {
    sections: cited.sections.map((section) => ({
      ...section,
      claims: section.claims.map((claim) => {
        if (claim.seg === null || claim.seg === undefined) return claim;
        // seg = رقم الوحدة (1-based — يطابق unit.number) مش موضعها في المصفوفة.
        const unit = material.units.find((u) => u.number === claim.seg);
        return { ...claim, start: null, unitLabel: unit?.label } as typeof claim;
      }),
    })),
  };
}

/* ═════════════════════ البرومبت ═════════════════════ */

/** الشكل المطلوب — نفس CITED_SCHEMA بالظبط (التحقق نفسه بيقراه). */
const MATERIAL_SYSTEM = [
  "أنت «ماجيكلي»، مدرّس جامعي. مهمتك تشرح درس لطالب باستخدام **مادة الدرس المرفوعة** (ملف أو نص اللي الطالب رفعه بنفسه) — كل جملة بتقولها لازم يكون ليها **مصدر** في المادة نفسها.",
  "",
  "المطلوب:",
  "• قسّم الشرح إلى أقسام بترتيب الأفكار زي ما وردت في المادة.",
  "• في كل قسم جمل قصيرة، كل واحدة بتفسّر فكرة واحدة.",
  "• استخدم التعريفات والأمثلة والأرقام اللي في المادة فعلاً — متملاش من عندك.",
  "• `summary` = ملخص الدرس كله في سطرين (للاسترجاع السريع).",
  "",
  ...CITED_CITATION_RULES,
  "",
  GROUNDING_RULES,
  "",
  `أرجع JSON فقط بالشكل ده، بلا أي شرح خالص:\n${CITED_SCHEMA}`,
  "",
  `الحدود: أقسام=${MAX_SECTIONS} بحد أقصى، جمل=${MAX_CLAIMS_PER_SECTION} بحد أقصى للقسم.`,
].join("\n");

/**
 * رسائل التوليد المبني على مادة الطالب — نفس بنية `buildCitedMessages`
 * (سطر لكل وحدة برقم U<رقم>) عشان الموديل يرجع `seg` قابل للتحقق.
 */
export function buildMaterialMessages(input: {
  topic: string;
  subject: string;
  material: LessonSourceMaterial;
  /** تلميح وضع الشرح (عام/تفصيلي فوق المادة) — اختياري. */
  modeHint?: string;
  /** وصف الدرس من study_days — سياق إضافي (اختياري). */
  description?: string;
  /** تعليمة لغة الشرح الصريحة (مطلب «الشرح واعي بلغة المادة») — اختياري. */
  languageHint?: string;
}): AiChatMessage[] {
  const { topic, subject, material, modeHint, description, languageHint } = input;

  // نفس منطق capSegmentsForPrompt — ميزانية المدخل.
  const maxPromptChars = 16_000;
  const pickedUnits = material.units.filter((unit) => unit.text.trim().length > 0);
  const capped: typeof pickedUnits = [];
  let chars = 0;
  for (const unit of pickedUnits) {
    if (capped.length >= 240) break;
    chars += unit.text.length;
    if (chars > maxPromptChars && capped.length > 0) break;
    capped.push(unit);
  }

  const lines = capped.map((unit) => `[U${unit.number}] ${unit.text}`);

  const header = [
    `الدرس: "${topic}"${subject ? ` — مادة ${subject}` : ""}.`,
    description ? `وصف الدرس: ${description.slice(0, 500)}` : "",
    modeHint ?? "",
    // تعليمة لغة الشرح — فوق نص المادة مباشرة عشان تحكم الشرح كله.
    languageHint ?? "",
    `هذه مادة الدرس المرفوعة (${material.fileName} — ${material.units.length} وحدة؛ كل سطر: رقم الوحدة U<رقم> ثم النص):`,
    "استخدم أرقام الوحدات دي بالظبط في `seg`.",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: MATERIAL_SYSTEM },
    { role: "user", content: [header, "", ...lines].join("\n") },
  ];
}

/* ═════════════════════ ملاحظة عقود ═════════════════════
   حدود الشكل (MAX_HEADING_CHARS/MAX_CLAIM_CHARS/MAX_QUOTE_CHARS وغيرها)
   بيتحقق منها في parseCitedExplanation — الملف ده بيحترم نفس العقود. */
