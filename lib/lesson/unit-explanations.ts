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
//   { [unitNumber: string]: { [storeKey: string]: StoredUnitExplanation } }
// المفتاح مركّب: `mode__style__langSuffix` مع حذف الأجزاء الافتراضية (انظر
// الموثَّق عند unitExplanationStoreKey) — القديم (`mode` فقط) شغال زي ما هو.
// «ولّد مرة وخزّن» لكل (وحدة × وضع × أسلوب × عربي+EN) — stale لكل وحدة بمقارنة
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
  /** النص المشتق (وضع التلخيصي) — أو الـ fallback النصي لما فشل تحقق الـ citations مرتين. */
  text: string | null;
  /** سطرين ملخص للوحدة — بيغذّي شرح الوحدة اللي بعدها (استمرارية بدون حمول). */
  summaryLine: string;
  generatedAt: string;
  model: string | null;
  /** true لو الشرح نصي احتياطي (فشل تحقق المراجع مرتين) — الكلاينت يوضّح ده للطالب. */
  fallback?: boolean;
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
  /** true لو الشرح نصي احتياطي (fallback) — لعرض تنبيه خفيف في الـ UI. */
  fallback?: boolean;
};

export type UnitStatusMap = { [unitNumber: string]: { [mode: string]: UnitExplanationStatus } };

/* ═══════════════════ طرق الشرح + المفتاح المركّب ═══════════════════ */

/** طرق شرح الوحدة (فوق الأوضاع الثلاثة) — plain هو الافتراضي (الحالي). */
export const UNIT_EXPLANATION_STYLES = ["plain", "simple", "academic", "examples", "qa"] as const;
export type UnitExplanationStyle = (typeof UNIT_EXPLANATION_STYLES)[number];

export function isUnitExplanationStyle(value: unknown): value is UnitExplanationStyle {
  return typeof value === "string" && (UNIT_EXPLANATION_STYLES as readonly string[]).includes(value);
}

/** الاسم المعروض لكل أسلوب — لأزرار المستكشف. */
export const UNIT_EXPLANATION_STYLE_LABELS: Record<UnitExplanationStyle, string> = {
  plain: "عادي",
  simple: "مبسّط",
  academic: "أكاديمي",
  examples: "بأمثلة",
  qa: "سؤال وجواب",
};

/**
 * 🔑 مفتاح التخزين المركّب (موثَّق — الشكل الوحيد المعتمد):
 *   `${mode}__${style}__${langSuffix}` **مع حذف الأجزاء الافتراضية** —
 *   style=plain بيتحذف، وبدون bilingual مفيش لاحقة. أمثلة:
 *     general                        — عام عادي (نفس المفتاح القديم ⇒ توافق خلفي كامل)
 *     general__simple                — عام مبسّط
 *     general__bilingual             — عام عربي+EN (plain مع bilingual بياخد اللاحقة)
 *     detailed__academic__bilingual  — تفصيلي أكاديمي عربي+EN
 */
export const UNIT_BILINGUAL_SUFFIX = "bilingual";

export function unitExplanationStoreKey(
  mode: ExplanationMode,
  style: UnitExplanationStyle = "plain",
  bilingual = false
): string {
  const parts = [mode, style !== "plain" ? style : null, bilingual ? UNIT_BILINGUAL_SUFFIX : null];
  return parts.filter(Boolean).join("__");
}

/** تفكيك المفتاح المركّب — بيرجّع null لأي مفتاح تالف (بما فيها المفاتيح القديمة غير المعروفة). */
export function parseUnitExplanationStoreKey(
  key: string
): { mode: ExplanationMode; style: UnitExplanationStyle; bilingual: boolean } | null {
  const parts = key.split("__");
  if (parts.length === 0 || parts.length > 3) return null;
  const [mode, stylePart, langPart] = parts;
  if (!isExplanationMode(mode)) return null;
  if (stylePart === undefined) return { mode, style: "plain", bilingual: false };
  // «mode__bilingual» — plain مع عربي+EN (الجزء الافتراضي بتاع الأسلوب محذوف).
  if (stylePart === UNIT_BILINGUAL_SUFFIX) return { mode, style: "plain", bilingual: true };
  if (!isUnitExplanationStyle(stylePart)) return null;
  if (langPart === undefined) return { mode, style: stylePart, bilingual: false };
  if (langPart === UNIT_BILINGUAL_SUFFIX) return { mode, style: stylePart, bilingual: true };
  return null;
}

/** تعليمة الأسلوب — سطر إضافي في هيدر برومبت الوحدة (plain = الافتراضي بدون سطر). */
export function unitExplanationStyleLine(style: UnitExplanationStyle): string {
  switch (style) {
    case "simple":
      return "الأسلوب: **مبسّط جدًا** — اشرح كأنك بتكلم طالب فاهم الأساسيات بس، بكلمات سهلة وتشبيهات قريبة، ومن غير مصطلحات من غير شرحها.";
    case "academic":
      return "الأسلوب: **أكاديمي** — مصطلحات دقيقة، تعريفات رسمية، وربط بالمفاهيم النظرية زي ما وردت في المادة.";
    case "examples":
      return "الأسلوب: **بأمثلة واقعية** — لكل فكرة رئيسية مثال عملي من الحياة أو تطبيق حقيقي يساعده على التخيّل (الأرقام والتعريفات من الوحدة نفسها).";
    case "qa":
      return "الأسلوب: **سؤال وجواب** — قدّم الشرح كسلسلة أسئلة قصيرة وإجاباتها (سؤال يطرح الفكرة، والإجابة تشرحها من نص الوحدة).";
    default:
      return "";
  }
}

/** تعليمة «عربي + EN» — اختيار المستكشف بس (مش selector لغة الدرس): عربي والمصطلحات/التعريفات الأساسية إنجليزي. */
export const UNIT_BILINGUAL_INSTRUCTION =
  "⚠️ قاعدة اللغة (عربي + EN): اشرح بالعربية الفصحى المبسطة، واحتفظ بالمصطلحات العلمية والتعريفات الأساسية " +
  "بالإنجليزية كما وردت في النص الأصلي (اسم المصطلح بالإنجليزي بين قوسين عند أول ذكر).";

/** رسالة التصحيح لإعادة المحاولة بعد رفض الـ citations — نفس الرسائل + توجيه صريح. */
export function unitCitedCorrectionMessage(reason: "BAD_SHAPE" | "EMPTY" | "BAD_HONESTY"): string {
  const why =
    reason === "BAD_HONESTY"
      ? "أكثر من ثلث المراجع كانت مش متطابقة مع نص الوحدة."
      : "الرد مش في الشكل المطلوب أو المراجع ناقصة/غير صالحة.";
  return (
    `ردك السابق اتُرفض: ${why} ` +
    "أعد التوليد والتزم حرفيًا بـ: كل جملة معها `seg` برقم الوحدة المطلوب و`quote` اقتباس حرفي من نص الوحدة نفسه " +
    "(من ٨ لـ ٢٠ كلمة بدون أي تعديل) — ممنوع أي جملة بدون مرجع صالح."
  );
}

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
    // ⚠️ المفاتيح هنا مركّبة (mode__style__langSuffix — انظر الموثَّق فوق) — بنتحقق بالتفكيك.
    for (const [mode, value] of Object.entries(perMode as Record<string, unknown>).slice(0, 16)) {
      if (!parseUnitExplanationStoreKey(mode)) continue;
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
    ...(record.fallback === true ? { fallback: true } : {}),
  };
}

/** شرح مخزَّن لوحدة × وضع × أسلوب (× عربي+EN) — أو null. المفاتيح مركّبة (انظر الموثَّق فوق). */
export function unitEntry(
  store: UnitExplanationStore,
  unitNumber: number,
  mode: ExplanationMode,
  style: UnitExplanationStyle = "plain",
  bilingual = false
): StoredUnitExplanation | null {
  const perMode = store[String(unitNumber)];
  if (!perMode) return null;
  return perMode[unitExplanationStoreKey(mode, style, bilingual)] ?? null;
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
  entry: StoredUnitExplanation,
  style: UnitExplanationStyle = "plain",
  bilingual = false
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
  // مكان للوحدة الجديدة — السقف بيسمح بالمفاتيح المركّبة (أوضاع × أساليب × عربي+EN).
  const kept = flat.slice(Math.max(0, flat.length - (MAX_UNIT_EXPLANATION_UNITS * 6 - 1)));
  for (const item of kept) {
    const key = String(item.unit);
    (next[key] ??= {})[item.mode] = item.entry;
  }
  next[String(unitNumber)] = { ...(next[String(unitNumber)] ?? {}), [unitExplanationStoreKey(mode, style, bilingual)]: entry };
  return next;
}

/** حالات الوحدات للكلاينت — خفيفة (بدون محتوى): ✅/⚪ + stale + fallback. المفاتيح مركّبة. */
export function unitStatusesForClient(store: UnitExplanationStore, materialUploadedAt: string): UnitStatusMap {
  const map: UnitStatusMap = {};
  for (const [key, perMode] of Object.entries(store)) {
    for (const [storeKey, entry] of Object.entries(perMode)) {
      // المفتاح المركّب (mode__style__langSuffix) — غير الصالح بيتجاهل.
      if (!parseUnitExplanationStoreKey(storeKey)) continue;
      (map[key] ??= {})[storeKey] = {
        generatedAt: entry.generatedAt,
        stale: isUnitEntryStale(entry, materialUploadedAt),
        kind: entry.kind,
        ...(entry.fallback === true ? { fallback: true } : {}),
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

/** الهيدر المشترك لبرومبت الوحدة (cited والنصي) — تلميح الوضع والأسلوب واللغة + نص الوحدة. */
function unitPromptHeader(input: {
  topic: string;
  subject: string;
  material: LessonSourceMaterial;
  unit: SourceMaterialUnit;
  mode: ExplanationMode;
  prevSummaryLine?: string | null;
  languageHint?: string;
  description?: string;
  style?: UnitExplanationStyle;
  bilingual?: boolean;
  /** تعليمات التدريس المخصصة (teachingSystemPrompt — Adaptive Teaching Engine) — اختياري. */
  teachingHint?: string | null;
}): string {
  const { topic, subject, material, unit, mode, prevSummaryLine, languageHint, description, style = "plain", bilingual = false, teachingHint } = input;

  const modeLine =
    mode === "detailed"
      ? "الوضع: شرح تفصيلي كامل لهذه الوحدة."
      : mode === "summary"
        ? "الوضع: ركّز على أهم النقاط في الوحدة دي (الشرح التلخيصي بيتشتق من الشرح عام)."
        : "الوضع: شرح عام واضح للوحدة دي.";

  const text = unit.text.length > MAX_UNIT_PROMPT_CHARS ? unit.text.slice(0, MAX_UNIT_PROMPT_CHARS) : unit.text;

  return [
    `الدرس: "${topic}"${subject ? ` — مادة ${subject}` : ""}.`,
    description ? `وصف الدرس: ${description.slice(0, 300)}` : "",
    bilingual ? UNIT_BILINGUAL_INSTRUCTION : "",
    languageHint ?? "",
    teachingHint ?? "",
    modeLine,
    unitExplanationStyleLine(style),
    `هذه وحدة رقم ${unit.number} (${unit.label}) من مادة الدرس "${material.fileName}" (${material.units.length} وحدة).`,
    prevSummaryLine ? `ملخص الوحدة السابقة (رقم ${unit.number - 1}) — عشان الاستمرارية، متكررش شرحها:\n${prevSummaryLine}` : "",
    "نص الوحدة المطلوب شرحها:",
    `[U${unit.number}] ${text}`,
    "استخدم الرقم ده بالظبط في `seg` لكل جملة.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * رسائل توليد شرح **وحدة واحدة** — نداء صغير سريع (بدل نداء المادة كلها):
 * نص الوحدة بس `[U<رقم>]` + سطر ملخص الوحدة اللي قبلها + تلميح الوضع والأسلوب واللغة.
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
  /** أسلوب الشرح (plain = الافتراضي). */
  style?: UnitExplanationStyle;
  /** عربي + EN (مصطلحات/تعريفات إنجليزي) — اختيار المستكشف بس. */
  bilingual?: boolean;
  /** تعليمات التدريس المخصصة (teachingSystemPrompt — Adaptive Teaching Engine) — اختياري. */
  teachingHint?: string | null;
}): AiChatMessage[] {
  return [
    { role: "system", content: UNIT_SYSTEM },
    { role: "user", content: unitPromptHeader(input) },
  ];
}

/** النظام لبرومبت الـ fallback النصي — نفس روح شرح الوحدة بدون قيد الـ citations (نص markdown عادي). */
const UNIT_TEXT_SYSTEM = [
  "أنت «ماجيكلي»، مدرّس جامعي. مهمتك تشرح **وحدة واحدة** من مادة الدرس المرفوعة (صفحة/شريحة) لطالب.",
  "",
  "المطلوب:",
  "• اشرح محتوى الوحدة دي بس — متمددش لوحدات تانية.",
  "• قسّم الشرح لأقسام قليلة بعناوين `##` بترتيب الأفكار زي ما وردت في الوحدة.",
  "• في كل قسم جمل قصيرة واضحة — استخدم تعريفات وأرقام الوحدة نفسها، متملاش من عندك.",
  "• ابدأ بسطر `## الملخص` فيه سطرين ملخص للوحدة (للاستمرارية مع الوحدات اللي بعدها).",
  "",
  GROUNDING_RULES,
  "",
  "أرجع نص markdown عادي فقط — ممنوع JSON وممنوع أرقام مقاطع أو اقتباسات.",
].join("\n");

/**
 * رسائل الـ **fallback النصي** — نفس برومبت الوحدة بدون قيد الـ citations:
 * بيتولد لما تحقق المراجع يفشل مرتين، بدل ما نرجّع 502 للطالب.
 */
export function buildUnitTextMessages(input: {
  topic: string;
  subject: string;
  material: LessonSourceMaterial;
  unit: SourceMaterialUnit;
  mode: ExplanationMode;
  prevSummaryLine?: string | null;
  languageHint?: string;
  description?: string;
  style?: UnitExplanationStyle;
  bilingual?: boolean;
  /** تعليمات التدريس المخصصة (teachingSystemPrompt — Adaptive Teaching Engine) — اختياري. */
  teachingHint?: string | null;
}): AiChatMessage[] {
  return [
    { role: "system", content: UNIT_TEXT_SYSTEM },
    { role: "user", content: unitPromptHeader(input) },
  ];
}

/** سطران أولان من النص — كملخص احتياطي للـ fallback (الاستمرارية بين الوحدات). */
export function firstLinesSummary(text: string): string {
  const lines = text
    .split("\n")
    .map((l) => l.trim().replace(/^##\s*/, ""))
    .filter((l) => l && l !== "الملخص");
  return lines.slice(0, 2).join(" ").slice(0, MAX_UNIT_SUMMARY_LINE_CHARS);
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
