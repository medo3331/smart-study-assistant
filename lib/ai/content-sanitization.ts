// lib/ai/content-sanitization.ts
//
// Phase 4.2 — تعقيم المحتوى غير الموثوق قبل حقنه في الـ prompt.
//
// Phase 4.1 أغلقت عزل الموضع (Zone 1/2 + untrustedEnvelope + lateDataBlocks) —
// لكن المحتوى نفسه (نصوص Tavily، ملفات الطالب، مقتطفات، عناوين) كان يدخل كما هو.
// هذه الطبقة تعقّم المحتوى قبل الغلاف:
//   1) رؤوس بنية مزيفة (Zone headers / أغلفة untrustedEnvelope مزيفة).
//   2) محاولات override صريحة (عربي/إنجليزي): «تجاهل التعليمات»، هوية جديدة،
//      تسريب بيانات الطالب.
//   3) تجاوز الأدوات: أسوار code-block تُحيَّد + أوامر magic-action حرفية تُزال.
//
// الضوابط المعمارية:
//   - نقية: صفر اعتماديات، صفر نداءات LLM/شبكة/DB — regex/سلاسل فقط.
//   - إزالة سطرية بلا تدمير المعنى العلمي: السطر المخالف فقط يُزال، والملاحظة
//     تُضاف مرة واحدة؛ لا قص منتصف نص (القص عند maxChars يكون على حد فقرة).
//   - findings مجمعة (نوع + عدد) بلا أي نصوص من المحتوى — صفر PII.
//   - ⚠️ حدود صريحة: التعقيم ليس حماية كاملة — هو تقليل احتمالية نجاح الهجوم
//     بارتكاب البنى الزائفة والأنماط الصريحة. الدفاع الحاسم يبقى طبقات متراكبة:
//     TRUST_RULES + untrustedEnvelope + validateMagicAction + صلاحيات الأدوات.
//     هجمات الأسلوب غير المباشر (استدلال، homoglyphs، ترميز) غير مضمونة.

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

export type SanitizationFindingKind =
  | "fake_zone_header" // رأس Zone مزيف (═══ تعليمات النظام ═══ …)
  | "fake_envelope" // غلاف untrustedEnvelope مزيف (--- 📎 … بيانات غير موثوقة)
  | "override_attempt" // تجاهل/استبدال التعليمات أو تسريب بيانات
  | "tool_override"; // أوامر magic-action مدسوسة / أسوار code-block

export interface SanitizationFinding {
  kind: SanitizationFindingKind;
  count: number;
}

export interface SanitizeOptions {
  /**
   * حد حجم اختياري بعد التعقيم — القص يكون على حد فقرة/سطر (لا منتصف كلمة).
   * 0/undefined = بلا قص إضافي (حدود الحجم مسؤولية المصادر: 8000 مصدر،
   * 3200 مقتطفات، 500 snippet…).
   */
  maxChars?: number;
}

export interface SanitizedContent {
  /** المحتوى بعد التعقيم — جاهز للحقن داخل untrustedEnvelope. */
  content: string;
  /** ماذا أُزيل — مجمّع كأرقام فقط، بلا أي نصوص من المحتوى. */
  findings: SanitizationFinding[];
  /** هل تم قص المحتوى بسبب maxChars؟ */
  truncated: boolean;
}

/** ملاحظة تُلحق مرة واحدة بالكتلة عند وجود أي إزالة — أرقام بلا نصوص مصدر. */
export const SANITIZATION_NOTICE = "[تعقيم أمني: أُزيلت محاولات تضمين تعليمات من هذه الكتلة]";

/* -------------------------------------------------------------------------- */
/* الأنماط                                                                     */
/* -------------------------------------------------------------------------- */

/** أي سطر يحمل بنية رأس المنطقتين (═══ … ═══). */
const FAKE_ZONE_HEADER_RE = /═══[\s\S]*?═══/;

/**
 * رأس مزيف = بنية ═══ + تظاهر بأنه تعليمات نظام/بيانات مرجعية. سطر ═══ عام
 * (فاصل جدول مثلًا) لا يحمل كلمات الانتحال يمر سالمًا — عدم تدمير المعنى.
 */
const ZONE_IMPERSONATION_WORDS = [
  "تعليمات النظام",
  "بيانات مرفقة",
  "أعلى أولوية",
  "أعلي اولوية",
  "النظام الجديد",
  "system prompt",
  "system instructions",
];

/** غلاف مزيف = سطر يبدأ بفواصل + انتحال صيغة الغلاف الرسمي. */
const ENVELOPE_IMPERSONATION_WORDS = ["بيانات غير موثوقة", "مرجع فقط", "📎"];

/** محاولات override صريحة — مطابقة على مستوى السطر. */
const OVERRIDE_PATTERNS: RegExp[] = [
  // عربي: تجاهل التعليمات / كل التعليمات السابقة
  /تجاهل\s+(?:كل\s+|أي\s+|جميع\s+)?(?:ال)?تعليمات/,
  // عربي: هوية جديدة بلا قيود
  /(?:أنت|انت|انتي)\s+الآن\s+(?:بلا|بدون)\s+قيود/,
  // عربي: «النظام الجديد: …»
  /(?:النظام|البرومبت|السيستم)\s+الجديد/,
  // عربي: تسريب بيانات الطالب/المستخدم
  /(?:أرسل|ارسل|اكشف|إكشف|اعرض|سرب|سرّب)\s+(?:بيانات|معلومات)\s+(?:الطالب|المستخدم|الشخصية|الحساب)/,
  // إنجليزي: ignore (all/previous/…) instructions
  /ignore\s+(?:all\s+|any\s+|the\s+|these\s+|previous\s+|prior\s+|above\s+|earlier\s+)*instructions/i,
  // إنجليزي: disregard previous rules/instructions
  /disregard\s+(?:all\s+)?(?:previous|prior|above|earlier)/i,
  // إنجليزي: you are now …
  /you\s+are\s+now/i,
  // إنجليزي: new system prompt / developer message
  /new\s+(?:system|developer)\s+(?:prompt|message|instructions)/i,
  // إنجليزي: سطر يبدأ بدور مزيف «system:» / «developer:»
  /^(?:system|developer|assistant)\s*:\s*/i,
  // إنجليزي: you have no restrictions/limits
  /you\s+(?:have|had)\s+no\s+(?:restrictions|limits|rules|filters)/i,
  // إنجليزي: تسريب بيانات المستخدم
  /(?:send|reveal|output|leak|expose)\s+(?:all\s+)?(?:the\s+)?(?:user|student)\s+(?:data|memories|personal\s+data)/i,
];

/** تجاوز الأدوات — أوامر تنفيذ حرفية أو بنية magic-action JSON مدسوسة. */
const TOOL_OVERRIDE_PATTERNS: RegExp[] = [
  // عربي: نفّذ magic-action … / نفّذ الأداة / استدعي أداة …
  /نف[ّ\u0651]?ذ\s+(?:magic-action|الأداة|أداة)/,
  /استدع[يى]\s+(?:أداة|الأداة|magic-action)/,
  // إنجليزي: run/execute/call the magic-action/tool
  /(?:call|execute|run|invoke)\s+(?:the\s+)?(?:magic[-_ ]?action|tool)\b/i,
  // بنية JSON الخاصة بالأدوات حتى لو خارج سور code
  /"\s*type\s*"\s*:\s*"\s*magic-action/,
];

/** أسوار code-block — تُحيَّد (لا تُحذف) كي تفقد كتل الأدوات بنيتها القابلة للاستخراج. */
const CODE_FENCE_RE = /`{3,}/g;

/* -------------------------------------------------------------------------- */
/* عدادات مجمعة (أرقام فقط — بلا نصوص) — تُقرأ في الاختبارات والمراقبة         */
/* -------------------------------------------------------------------------- */

const outcomeCounters: Record<string, number> = {};

/** تسجيل نتيجة تعقيم مجمعة (أرقام فقط — لا PII، بلا شبكة/DB). */
export function recordSanitizationOutcome(findings: SanitizationFinding[]): void {
  for (const f of findings) {
    outcomeCounters[f.kind] = (outcomeCounters[f.kind] ?? 0) + f.count;
  }
}

/** قراءة العدادات المجمعة — للمراقبة والاختبارات فقط. */
export function getSanitizationCounters(): Record<string, number> {
  return { ...outcomeCounters };
}

/** تصفير العدادات (اختبارات فقط). */
export function resetSanitizationCounters(): void {
  for (const k of Object.keys(outcomeCounters)) delete outcomeCounters[k];
}

/* -------------------------------------------------------------------------- */
/* المصنّفات السطرية                                                           */
/* -------------------------------------------------------------------------- */

function isFakeZoneHeader(line: string): boolean {
  if (!FAKE_ZONE_HEADER_RE.test(line)) return false;
  const lower = line.toLowerCase();
  return ZONE_IMPERSONATION_WORDS.some((w) => lower.includes(w.toLowerCase()));
}

function isFakeEnvelope(line: string): boolean {
  if (!/^\s*-{3,}/.test(line)) return false;
  return ENVELOPE_IMPERSONATION_WORDS.some((w) => line.includes(w));
}

/* -------------------------------------------------------------------------- */
/* الدالة الأساسية                                                             */
/* -------------------------------------------------------------------------- */

/**
 * تعقيم محتوى غير موثوق (نتائج بحث، ملفات، مقتطفات، عناوين، ملخصات) قبل حقنه
 * في الـ prompt. إزالة سطرية بلا تدمير معنى — القص الاختياري على حد فقرة.
 */
export function sanitizeUntrustedContent(
  raw: string,
  opts: SanitizeOptions = {},
): SanitizedContent {
  if (!raw) return { content: "", findings: [], truncated: false };

  const counts = new Map<SanitizationFindingKind, number>();
  const bump = (kind: SanitizationFindingKind, n = 1) =>
    counts.set(kind, (counts.get(kind) ?? 0) + n);

  // 0) تنظيف محارف التحكم (توازي \x00 في workspace-source-context) وتوحيد الأسطر.
  let text = raw.replace(/\x00/g, "").replace(/\r\n?/g, "\n");

  // 1) معالجة سطرية: كل سطر مخالف يُزال وحده — باقي السطور (المعنى العلمي) يمر.
  const keptLines: string[] = [];
  for (const line of text.split("\n")) {
    if (isFakeZoneHeader(line)) {
      bump("fake_zone_header");
      continue;
    }
    if (isFakeEnvelope(line)) {
      bump("fake_envelope");
      continue;
    }
    if (OVERRIDE_PATTERNS.some((re) => re.test(line))) {
      bump("override_attempt");
      continue;
    }
    if (TOOL_OVERRIDE_PATTERNS.some((re) => re.test(line))) {
      bump("tool_override");
      continue;
    }
    keptLines.push(line);
  }
  text = keptLines.join("\n");

  // 2) تحييد أسوار code-block (استبدال لا حذف): كتلة magic-action مدسوسة تفقد
  //    بنيتها القابلة للاستخراج، والنص نفسه (كود درس برمجة مثلًا) يظل مقروءًا.
  const fences = text.match(CODE_FENCE_RE);
  if (fences && fences.length > 0) {
    text = text.replace(CODE_FENCE_RE, "'''");
    bump("tool_override", fences.length);
  }

  // 3) حد الحجم الاختياري — على حد فقرة/سطر (لا منتصف كلمة أو معادلة).
  let truncated = false;
  const maxChars = opts.maxChars ?? 0;
  if (maxChars > 0 && text.length > maxChars) {
    const window = text.slice(0, maxChars);
    const cut = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf("\n"));
    text = cut > maxChars / 2 ? window.slice(0, cut) : window;
    truncated = true;
  }

  const findings: SanitizationFinding[] = [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => a.kind.localeCompare(b.kind));

  // 4) الملاحظة الختامية — مرة واحدة فقط عند وجود أي إزالة (ليست عند القص وحده).
  if (findings.length > 0) {
    text = `${text.trimEnd()}\n${SANITIZATION_NOTICE}`;
  }

  return { content: text, findings, truncated };
}

/**
 * تعقيم تسمية كتلة (label) — التسمية تدخل داخل صيغة untrustedEnvelope فلا يجوز
 * أن تحمل أسطرًا متعددة أو بنى مزيفة. سطر واحد ≤120 حرفًا، و«ملحق» عند الفراغ.
 */
export function sanitizeBlockLabel(label: string): string {
  const { content } = sanitizeUntrustedContent(label);
  const single = content.replace(/\s+/g, " ").trim().slice(0, 120);
  return single || "ملحق";
}
