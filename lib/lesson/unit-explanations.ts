// lib/lesson/unit-explanations.ts
//
// 🧩 شرح الوحدات (slides/pages) لوحدها — إصلاح الـ 500/504 من إنتاج.
//
// قبل كده: شرح مادة الطالب المرفوعة (46 صفحة) بيتولّد في **نداء LLM واحد**
// (كل المادة في البرومبت + شرح كامل بـ citations) — بياخد أكتر من مهلة
// الـ serverless (504) أو بيرجع ردود مقطوعة/مرفوضة (500). الحل: التوليد
// **لكل وحدة على حدة** عند الطلب (lazy per-unit) — نداء صغير سريع لكل
// شريحة، ومفيش نداء ضخم أصلًا.
//
// التخزين: `lesson_content.unit_explanations` jsonb (db/135 — additive):
//   { [unitNumber: string]: { [mode: string]: StoredUnitExplanation } }
// «ولّد مرة وخزّن» لكل (وحدة × وضع) — stale لكل وحدة بمقارنة
// generatedAt < uploadedAt بتاع المادة.
//
// الملف **نقي** (pure) — مافيش fetch ولا process.env — قابل للاختبار بـ vitest.

import type { AiChatMessage } from "@/lib/ai/types";
import { GROUNDING_RULES } from "@/lib/ai/lecture-prompts";
import { MAX_CLAIMS_PER_SECTION, MAX_SECTIONS } from "@/lib/ai/lecture-intensive-prompts";
import {
  CITED_CITATION_RULES,
  CITED_SCHEMA,
  type LessonCitedExplanation,
  type TimedSegment,
} from "@/lib/lesson/citations";
import { isExplanationMode, type ExplanationMode } from "@/lib/lesson/explanations";
import type { LessonSourceMaterial, SourceMaterialUnit } from "@/lib/lesson/source-material";

/* ═══════════════════════════ الحدود ═══════════════════════════ */

/** أقصى وحدات ليها شرح مخزَّن (نفس MAX_SOURCE_UNITS). */
export const MAX_UNIT_EXPLANATION_UNITS = 120;

/** أقصى حروف لسطر الملخص (الاستمرارية بين الوحدات — سطرين). */
export const MAX_UNIT_SUMMARY_LINE_CHARS = 400;

/** أقصى حروف لنص الوحدة في برومبت الشرح — الوحدة أصلاً ≤ 4000 من source-material. */
export const MAX_UNIT_PROMPT_CHARS = 4_000;

/* ═══════════════════════════ الأنواع ═══════════════════════════ */

/** شرح مخزَّن لوحدة واحدة بوضع واحد — cited (عام/تفصيلي) أو نص م derivé (تلخيصي). */
export type StoredUnitExplanation = {
  kind: "cited" | "text";
  /** الشرح الم citied المتحقَّق منه (cited modes) — المرجع unitLabel للوحدة نفسها. */
  cited: LessonCitedExplanation | null;
  /** النص المشتق (وضع التلخيصي). */
  text: string | null;
  /** سطرين ملخص للوحدة — بيغذّي شرح الوحدة اللي بعدها (استمرارية بدون حمول). */
  summaryLine: string;
  generatedAt: string;
  model: string | null;
};

/** الشكل المخزَّن في `lesson_content.unit_explanations`. */
export type UnitExplanationStore = {
  [unitNumber: string]: { [mode: string]: StoredUnitExplanation };
};

/** حالة الوحدة للكلاينت (خفيفة — بدون محتوى) — مصدر شريط الـ slides. */
export type UnitExplanationStatus = {
  generatedAt: string;
  stale: boolean;
  kind: "cited" | "text";
};

export type UnitStatusMap = { [unitNumber: string]: { [mode: string]: UnitExplanationStatus } };

/* ═══════════════════════════ القراءة والكتابة ═══════════════════════════ */

/** قراءة المخزَّن — best-effort: أي شكل تالف ⇒ {} (فشل الحفظ ما يكسرش العرض). */
export function readUnitExplanations(raw: unknown): UnitExplanationStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const store: UnitExplanationStore = {};
  for (const [key, perMode] of Object.entries(record).slice(0, MAX_UNIT_EXPLANATION_UNITS)) {
    if (!perMode || typeof perMode !== "object" || Array.isArray(perMode)) continue;
    const unitNumber = Number(key);
    if (!Number.isInteger(unitNumber) || unitNumber < 1) continue;
    const modes: { [mode: string]: StoredUnitExplanation } = {};
    for (const [mode, value] of Object.entries(perMode as Record<string, unknown>).slice(0, 8)) {
      if (!isExplanationMode(mode)) continue;
      const entry = readEntry(value);
      if (entry) modes[mode] = entry;
    }
    if (Object.keys(modes).length > 0) store[String(unitNumber)] = modes;
  }
  return store;
}

function readEntry(value: unknown): StoredUnitExplanation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const generatedAt = typeof record.generatedAt === "string" ? record.generatedAt : "";
  if (!generatedAt) return null;
  const kind = record.kind === "text" ? "text" : record.kind === "cited" ? "cited" : null;
  if (!kind) return null;
  const text = typeof record.text === "string" ? record.text.slice(0, 8_000) : null;
  const cited =
    record.cited && typeof record.cited === "object" && !Array.isArray(record.cited)
      ? (record.cited as LessonCitedExplanation)
      : null;
  if (kind === "cited" && !cited) return null;
  if (kind === "text" && !text?.trim()) return null;
  return {
    kind,
    cited,
    text: kind === "text" ? text : null,
    summaryLine: typeof record.summaryLine === "string" ? record.summaryLine.slice(0, MAX_UNIT_SUMMARY_LINE_CHARS) : "",
    generatedAt,
    model: typeof record.model === "string" ? record.model.slice(0, 120) : null,
  };
}

/** شرح مخزَّن لوحدة × وضع — أو null. */
export function unitEntry(store: UnitExplanationStore, unitNumber: number, mode: ExplanationMode): StoredUnitExplanation | null {
  const perMode = store[String(unitNumber)];
  if (!perMode) return null;
  return perMode[mode] ?? null;
}

/** هل الشرح المخزَّن أقدم من المادة الحالية (stale لكل وحدة)؟ */
export function isUnitEntryStale(entry: StoredUnitExplanation, uploadedAt: string): boolean {
  if (!uploadedAt) return false;
  const generated = new Date(entry.generatedAt).getTime();
  const uploaded = new Date(uploadedAt).getTime();
  if (!Number.isFinite(generated) || !Number.isFinite(uploaded)) return false;
  return generated < uploaded;
}

/**
 * دمج شرح وحدة جديدة — نقية: بترجع نسخة جديدة (بلا تعديل في المكان).
 * الوحدات فوق الحد بتتنفد (الأقدم generatedAt بيتمسح) عشان الـ jsonb ما يتضخمش.
 */
export function withUnitExplanation(
  store: UnitExplanationStore,
  unitNumber: number,
  mode: ExplanationMode,
  entry: StoredUnitExplanation
): UnitExplanationStore {
  const next: UnitExplanationStore = {};
  const flat: { unit: number; mode: string; entry: StoredUnitExplanation }[] = [];
  for (const [key, perMode] of Object.entries(store)) {
    const unit = Number(key);
    if (!Number.isInteger(unit) || unit === unitNumber) continue;
    for (const [m, e] of Object.entries(perMode)) {
      if (readEntry(e)) flat.push({ unit, mode: m, entry: e as StoredUnitExplanation });
    }
  }
  flat.sort((a, b) => a.entry.generatedAt.localeCompare(b.entry.generatedAt));
  // مكان للوحدة الجديدة (سقف 3 أوضاع × 120 وحدة).
  const kept = flat.slice(Math.max(0, flat.length - (MAX_UNIT_EXPLANATION_UNITS * 3 - 1)));
  for (const item of kept) {
    const key = String(item.unit);
    (next[key] ??= {})[item.mode] = item.entry;
  }
  next[String(unitNumber)] = { ...(next[String(unitNumber)] ?? {}), [mode]: entry };
  return next;
}

/** حالات الوحدات للكلاينت — خفيفة (بدون محتوى): ✅/⚪ + stale. */
export function unitStatusesForClient(store: UnitExplanationStore, materialUploadedAt: string): UnitStatusMap {
  const map: UnitStatusMap = {};
  for (const [key, perMode] of Object.entries(store)) {
    for (const [mode, entry] of Object.entries(perMode)) {
      if (!isExplanationMode(mode)) continue;
      (map[key] ??= {})[mode] = {
        generatedAt: entry.generatedAt,
        stale: isUnitEntryStale(entry, materialUploadedAt),
        kind: entry.kind,
      };
    }
  }
  return map;
}

/** سطر الملخص من وحدة سابقة — للاستمرارية (يفضّل نفس الوضع، وإلا general). */
export function previousUnitSummaryLine(
  store: UnitExplanationStore,
  unitNumber: number
): string | null {
  const perMode = store[String(unitNumber - 1)];
  if (!perMode) return null;
  const preferred = perMode.general ?? perMode.detailed ?? perMode.summary ?? null;
  const line = preferred?.summaryLine?.trim();
  return line ? line.slice(0, MAX_UNIT_SUMMARY_LINE_CHARS) : null;
}

/* ═══════════════════════════ البرومبت ═══════════════════════════ */

/** الوحدة ⇒ مقطع citations برقمها الأصلي — `seg` = unit.number بالظبط. */
export function unitToSegment(unit: SourceMaterialUnit): TimedSegment {
  return { index: unit.number, start: 0, end: 0, text: unit.text };
}

/** وسم مراجع شرح وحدة واحدة: المرجع الصحيح = `seg` === رقم الوحدة. */
export function attachSingleUnitLabel(
  cited: LessonCitedExplanation,
  unit: SourceMaterialUnit
): LessonCitedExplanation {
  return {
    sections: cited.sections.map((section) => ({
      ...section,
      claims: section.claims.map((claim) => {
        if (claim.seg !== unit.number) return claim;
        return { ...claim, start: null, unitLabel: unit.label } as typeof claim;
      }),
    })),
  };
}

const UNIT_SYSTEM = [
  "أنت «ماجيكلي»، مدرّس جامعي. مهمتك تشرح **وحدة واحدة** من مادة الدرس المرفوعة (صفحة/شريحة) لطالب — كل جملة بتقولها لازم يكون ليها **مصدر** في نص الوحدة نفسه.",
  "",
  "المطلوب:",
  "• اشرح محتوى الوحدة دي بس — متمددش لوحدات تانية.",
  "• قسّم الشرح لأقسام قليلة بترتيب الأفكار زي ما وردت في الوحدة.",
  "• في كل قسم جمل قصيرة، كل واحدة بتفسّر فكرة واحدة.",
  "• استخدم التعريفات والأمثلة والأرقام اللي في الوحدة فعلاً — متملاش من عندك.",
  "• `summary` = ملخص الوحدة دي في سطرين (للاستمرارية مع الوحدات اللي بعدها).",
  "",
  ...CITED_CITATION_RULES,
  "",
  GROUNDING_RULES,
  "",
  `أرجع JSON فقط بالشكل ده، بلا أي شرح خالص:\n${CITED_SCHEMA}`,
  "",
  `الحدود: أقسام=${Math.min(MAX_SECTIONS, 4)} بحد أقصى، جمل=${MAX_CLAIMS_PER_SECTION} بحد أقصى للقسم.`,
].join("\n");

/**
 * رسائل توليد شرح **وحدة واحدة** — نداء صغير سريع (بدل نداء المادة كلها):
 * نص الوحدة بس `[U<رقم>]` + سطر ملخص الوحدة اللي قبلها + تلميح الوضع واللغة.
 * `seg` = رقم الوحدة بالظبط (يتم التحقق منه ضد نص نفس الوحدة).
 */
export function buildUnitMessages(input: {
  topic: string;
  subject: string;
  material: LessonSourceMaterial;
  unit: SourceMaterialUnit;
  mode: ExplanationMode;
  /** سطرين ملخص الوحدة السابقة — اختياري (أول وحدة ملهاش). */
  prevSummaryLine?: string | null;
  /** تعليمة لغة الشرح الصريحة. */
  languageHint?: string;
  /** وصف الدرس — سياق إضافي (اختياري). */
  description?: string;
}): AiChatMessage[] {
  const { topic, subject, material, unit, mode, prevSummaryLine, languageHint, description } = input;

  const modeLine =
    mode === "detailed"
      ? "الوضع: شرح تفصيلي كامل لهذه الوحدة."
      : mode === "summary"
        ? "الوضع: ركّز على أهم النقاط في الوحدة دي (الشرح التلخيصي بيتشتق من الشرح عام)."
        : "الوضع: شرح عام واضح للوحدة دي.";

  const text = unit.text.length > MAX_UNIT_PROMPT_CHARS ? unit.text.slice(0, MAX_UNIT_PROMPT_CHARS) : unit.text;

  const header = [
    `الدرس: "${topic}"${subject ? ` — مادة ${subject}` : ""}.`,
    description ? `وصف الدرس: ${description.slice(0, 300)}` : "",
    languageHint ?? "",
    modeLine,
    `هذه وحدة رقم ${unit.number} (${unit.label}) من مادة الدرس "${material.fileName}" (${material.units.length} وحدة).`,
    prevSummaryLine ? `ملخص الوحدة السابقة (رقم ${unit.number - 1}) — عشان الاستمرارية، متكررش شرحها:\n${prevSummaryLine}` : "",
    "نص الوحدة المطلوب شرحها:",
    `[U${unit.number}] ${text}`,
    "استخدم الرقم ده بالظبط في `seg` لكل جملة.",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: UNIT_SYSTEM },
    { role: "user", content: header },
  ];
}

/* ═══════════════════════════ كشف «اشرح slide N» ═══════════════════════════ */

const ARABIC_INDIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** تطبيع الأرقام العربية الهندية/الفارسية إلى لاتيني. */
function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (d) => {
    const i = ARABIC_INDIC_DIGITS.indexOf(d);
    return i >= 0 ? String(i) : String("۰۱۲۳۴۵۶۷۸۹".indexOf(d));
  });
}

/**
 * كشف نية «اشرح slide N» على رسالة الطالب (client-side قبل الإرسال) —
 * بيرجّع رقم الوحدة لو الرسالة بتطلب شرح شريحة/صفحة/سلايد بعينها
 * والرقم جوّه عدد الوحدات، وإلا null.
 *
 * أمثلة: «اشرح slide 12» · «اشرح الشريحة 5» · «اشرح صفحة 3» · «explain slide 3»
 * «سلايد ٧» · «اشرح السلايد رقم 12 من المحاضرة»
 */
export function parseExplainSlideIntent(text: string, unitCount: number): number | null {
  if (!text || unitCount < 1) return null;
  const normalized = normalizeDigits(text);
  // «اشرح … slide/شريحة/صفحة/سلايد … رقم … N» أو «slide N» مباشرة.
  const match = normalized.match(
    /(?:اشرح|explain|افتح|اعرض)[^\d]{0,40}?(?:s\s?l\s?i\s?d\s?e|slides?|شريحة|الشريحة|شرائح|سلايد|السلايد|صفحة|الصفحة|slide)\D{0,12}(\d{1,3})/i
  ) ?? normalized.match(/(?:s\s?l\s?i\s?d\s?e|slides?|شريحة|سلايد|صفحة)\s*(?:رقم\s*)?(\d{1,3})/i);
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isInteger(n) || n < 1 || n > unitCount) return null;
  return n;
}
