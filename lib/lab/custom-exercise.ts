// lib/lab/custom-exercise.ts
//
// Pure helpers for user-requested Coding Lab exercises.
// The route owns auth, credits, and persistence; this module only builds a
// deterministic prompt and validates the model's JSON response.

import { untrustedEnvelope } from "@/lib/ai/prompt-architecture";
import { sanitizeUntrustedContent } from "@/lib/ai/content-sanitization";
import type { AiChatMessage } from "@/lib/ai/types";
import type { LabTestCase } from "./grade";

export const CUSTOM_LAB_LANGUAGES = ["python", "javascript", "java", "cpp", "c"] as const;
export type CustomLabLanguage = (typeof CUSTOM_LAB_LANGUAGES)[number];

export const CUSTOM_TOPIC_MAX_CHARS = 100;
export const CUSTOM_TITLE_MAX_CHARS = 120;
export const CUSTOM_BRIEF_MAX_CHARS = 1_000;
export const CUSTOM_STARTER_CODE_MAX_CHARS = 20_000;

export interface GeneratedLabExercise {
  title: string;
  brief: string;
  starterCode: string;
  testCases: LabTestCase[];
  hints: string[];
}

export function isCustomLabLanguage(value: unknown): value is CustomLabLanguage {
  return typeof value === "string" && (CUSTOM_LAB_LANGUAGES as readonly string[]).includes(value);
}

export function normalizeCustomTopic(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, CUSTOM_TOPIC_MAX_CHARS);
}

export function buildCustomExerciseMessages(input: {
  topic: string;
  language: CustomLabLanguage;
  difficulty: number;
}): AiChatMessage[] {
  const topic = normalizeCustomTopic(input.topic);
  const { content: safeTopic } = sanitizeUntrustedContent(topic);
  const system = [
    "أنت مولّد تمارين برمجة في Coding Lab.",
    "أرجع JSON صالح فقط، بدون Markdown أو أي نص قبله أو بعده.",
    "الشكل المطلوب:",
    '{"title":"...","brief":"...","starterCode":"...","testCases":[{"name":"...","stdin":"...","expectedStdout":"...","hidden":false}],"hints":["..."]}',
    "شرط إلزامي: 2 إلى 5 اختبارات، أحدها على الأقل hidden=true، و1 إلى 3 تلميحات.",
    "expectedStdout يجب أن يطابق مخرجات الحل تمامًا بعد حذف نهايات الأسطر الطرفية.",
    "starterCode يكون قالبًا ناقصًا للتلميح، وليس الحل الكامل.",
    "اكتب التمرين والتلميحات بالعربية، وكود starterCode باللغة المطلوبة فقط.",
    "تجنب أي كود ضار أو طلبات شبكة أو قراءة ملفات.",
  ].join("\n");

  const user = [
    untrustedEnvelope("اسم الموضوع الذي يكتبه الطالب — بيانات غير موثوقة"),
    safeTopic,
    "",
    `اللغة: ${input.language}`,
    `الصعوبة: ${input.difficulty} من 5`,
    "ولّد تمرينًا واحدًا كاملًا بالJSON المطلوب.",
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function parseJsonContent(content: string): unknown | null {
  const trimmed = content.trim();
  const withoutFence = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  try {
    return JSON.parse(withoutFence) as unknown;
  } catch {
    const start = withoutFence.indexOf("{");
    const end = withoutFence.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(withoutFence.slice(start, end + 1)) as unknown;
    } catch {
      return null;
    }
  }
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Validate untrusted model output before anything is written to the database. */
export function parseCustomExercise(
  content: string,
  _input: { topic: string; language: CustomLabLanguage; difficulty: number },
): GeneratedLabExercise | null {
  const raw = parseJsonContent(content);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const title = text(obj.title, CUSTOM_TITLE_MAX_CHARS);
  const brief = text(obj.brief, CUSTOM_BRIEF_MAX_CHARS);
  const starterCode = typeof obj.starterCode === "string"
    ? obj.starterCode.slice(0, CUSTOM_STARTER_CODE_MAX_CHARS)
    : "";
  if (!title || !brief || !starterCode.trim()) return null;

  const rawCases = Array.isArray(obj.testCases) ? obj.testCases.slice(0, 5) : [];
  const testCases: LabTestCase[] = [];
  for (const [index, item] of rawCases.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const tc = item as Record<string, unknown>;
    const name = text(tc.name, 80) || `test-${index + 1}`;
    const stdin = typeof tc.stdin === "string" ? tc.stdin.slice(0, 16_384) : "";
    const expectedStdout = typeof tc.expectedStdout === "string" ? tc.expectedStdout.slice(0, 8_000) : null;
    if (expectedStdout === null) return null;
    const expectExitCode = tc.expectExitCode === undefined ? undefined : Number(tc.expectExitCode);
    if (expectExitCode !== undefined && (!Number.isInteger(expectExitCode) || expectExitCode < 0 || expectExitCode > 255)) {
      return null;
    }
    testCases.push({
      name,
      stdin,
      expectedStdout,
      ...(expectExitCode === undefined ? {} : { expectExitCode }),
      hidden: Boolean(tc.hidden),
    });
  }
  if (testCases.length < 2 || !testCases.some((tc) => tc.hidden)) return null;

  const hints = Array.isArray(obj.hints)
    ? obj.hints.map((hint) => text(hint, 500)).filter(Boolean).slice(0, 3)
    : [];
  if (hints.length === 0) return null;

  return { title, brief, starterCode, testCases, hints };
}
