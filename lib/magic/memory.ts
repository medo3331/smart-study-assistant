// lib/magic/memory.ts
//
// 🧠 المرحلة 3 — الذاكرة المتطورة لـ Magic Agent.
//
// قبل كده الذاكرة كانت حاجتين بس: سياق الجلسة (recent_subject/recent_lesson)
// وآخر 8 صفوف على الترتيب الزمني — يعني Magic «بيفتكر» آخر كلام بس، مش
// أهم حاجة عن الطالب. هنا بنكمّل الدايرة:
//
//   1) استخراج موثوق (LLM) — بعد الرد، Magic بيفكّر: «الرسالة دي علّمتني
//      إيه دائم عن الطالب؟» — حقائق بس، مش تخمينات جلسة (درس P0).
//   2) استرجاع بالصلة — آخر ما اتكتب مش دايمًا الأهم: بنرتّب بالتقاطع
//      مع سؤال الطالب الحالي + وزن النوع + حداثة آخر ظهور.
//   3) سقف صارم — الذاكرة اللي من غير حد بتتحول لضجيج في الـ prompt.
//
// الأجزاء النقية (parser/الترتيب/التطبيع) هنا — تُختبر بدون Supabase.

/* -------------------------------------------------------------------------- */
/* الأنواع والثوابت                                                            */
/* -------------------------------------------------------------------------- */

/** أنواع الذاكرة الدائمة — تُكتب من المستخرج الموثوق فقط. */
export const DURABLE_MEMORY_KINDS = ["goal", "schedule", "strength", "weak_topic", "common_mistake", "preferred_style", "fact", "activity", "viewed_lecture", "viewed_file", "completed_task", "game_played"] as const;

export type DurableMemoryKind = (typeof DURABLE_MEMORY_KINDS)[number];

/**
 * بيانات طبية أو قانونية أو شخصية حساسة مش مسموح تتحفظ كذاكرة دائمة.
 * الفحص محافظ على عبارات عالية الثقة عشان مادة قانونية أو طبية للدراسة
 * تتحفظ كمادة/تفضيل دراسي، مش كحالة شخصية.
 */
const SENSITIVE_MEMORY_PATTERNS: readonly RegExp[] = [
  /تشخيص|أعراض|الدواء|الأدوية|الادوية|دواء|أدوية|ادوية|الجرعة|حالة مرضية|قضيتي|قضية|محكمة|المتهم|المدان|رقم قومي|رقم الحساب|كلمة المرور|بطاقة ائتمان/i,
  /\bdiagnosis\b|\bsymptoms?\b|\bprescription\b|\bdosage\b|\bmedication\b|\bcourt case\b|\blegal case\b|\bpassword\b|\bnational id\b/i,
];

export function isSensitiveMemoryValue(value: unknown): boolean {
  const text = String(value ?? "").trim();
  if (!text) return false;
  return SENSITIVE_MEMORY_PATTERNS.some((pattern) => pattern.test(text));
}

export interface MemoryCandidate {
  kind: string;
  value: string;
}

/** وزن النوع في الترتيب — اللي بيحدد سلوك المذاكرة أثقل من العابر. */
const KIND_WEIGHT: Record<string, number> = {
  goal: 3,
  weak_topic: 3,
  common_mistake: 2,
  schedule: 2,
  strength: 2,
  preferred_style: 1,
  fact: 1,
};

/** السقف الإجمالي لصفوف الذاكرة الدائمة لكل طالب. */
export const DURABLE_MEMORY_CAP = 40;

/* -------------------------------------------------------------------------- */
/* تطبيع عربي — أساس التقاطع بين السؤال والذاكرة                               */
/* -------------------------------------------------------------------------- */

/**
 * تطبيع نص عربي للمقارنة: تطبيع الهمزات والتاء المربوطة والياء، شيل
 * التشكيل، وتوكِنز على الكلمات (≥2 حروف) بعد شيل علامات الترقيم.
 */
export function normalizeArabicTokens(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670]/g, "") // التشكيل
    .replace(/[إأآا]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/* -------------------------------------------------------------------------- */
/* الاسترجاع بالصلة                                                            */
/* -------------------------------------------------------------------------- */

export interface RankableMemory {
  kind: string;
  value: string;
  updated_at?: string | null;
}

/**
 * ترتيب الذكريات بالصلة مع سؤال الطالب الحالي.
 * النتيجة = تقاطع الكلمات (مضاعف بوزن النوع) + مكافأة حداثة صغيرة.
 * الذكريات اللي ملهاش أي علاقة بالسؤال بتترتب بوزن النوع والحداثة بس —
 * فالأهم دايمًا حاضر، والسؤال بيرفع اللي بيتكلم عن نفس الموضوع.
 */
export function rankMemories<T extends RankableMemory>(memories: T[], prompt: string, limit = 6): T[] {
  const queryTokens = new Set(normalizeArabicTokens(prompt));
  const now = Date.now();
  const scored = memories.map((m) => {
    const valueTokens = normalizeArabicTokens(m.value);
    let overlap = 0;
    for (const t of valueTokens) if (queryTokens.has(t)) overlap += 1;
    const overlapScore = valueTokens.length > 0 ? overlap / valueTokens.length : 0;

    const daysOld = m.updated_at ? Math.max(0, (now - new Date(m.updated_at).getTime()) / 86_400_000) : 30;
    const recency = Math.max(0, 1 - daysOld / 30); // آخر شهر = 1، أقدم = ينساب لصفر

    const score = overlapScore * 6 + (KIND_WEIGHT[m.kind] ?? 1) + recency * 0.5;
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, Math.max(1, limit)).map((s) => s.m);
}

/* -------------------------------------------------------------------------- */
/* الاستخراج الموثوق (parser نقية — النداء نفسه في الـ route)                   */
/* -------------------------------------------------------------------------- */

export const MEMORY_EXTRACTION_SYSTEM = [
  "أنت جزء من ذاكرة Magic Agent — مهمتك الوحيدة استخراج حقائق دائمة عن الطالب من المحادثة.",
  "الحقائق الدائمة فقط: أهداف دراسية، مواعيد امتحانات، نقاط ضعف/قوة، عادات مذاكرة، تفضيلات شرح ومستوى، وسنة دراسية أو تخصص.",
  "استبعد تمامًا: أسئلة عابرة، محتوى دراسي عام (شرح/تعريفات)، تخمينات، وسياق الجلسة (المادة/الدرس الحاليين — بيحفظهم نظام آخر).",
  "ممنوع حفظ بيانات طبية أو قانونية أو شخصية حساسة: تشخيصات، أعراض، أدوية وجرعات، قضايا، أرقام شخصية، أو أي معلومة حساسة عن حالة الطالب.",
  "أجب بـ JSON فقط — مصفوفة من 0 إلى 3 عناصر بالشكل:",
  '[{"kind":"goal|schedule|strength|weak_topic|common_mistake|preferred_style|fact","value":"الحققيقة بالعربية (حتى 200 حرف)"}]',
  "لو مافيش أي حقيقة دائمة جديدة — أجب [].",
].join("\n");

/**
 * تحليل رد المستخرج: يقبل JSON خام أو داخل سور كود، يتحقق من النوع
 * وطول القيمة، يشيل المكرر، ويسقف على 3.
 */
export function parseMemoryExtraction(answer: string): MemoryCandidate[] {
  const raw = (answer || "").trim();
  if (!raw) return [];
  // JSON داخل سور كود أو مباشر — ناخد أول مصفوفة/كائن نقدر نقراه.
  let payload: unknown = null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const attempt = (text: string): unknown => {
    try {
      return JSON.parse(text.trim());
    } catch {
      return null;
    }
  };
  payload = fenced ? attempt(fenced[1]) : null;
  if (payload === null) {
    const start = raw.search(/[[{]/);
    if (start !== -1) {
      const end = Math.max(raw.lastIndexOf("]"), raw.lastIndexOf("}"));
      if (end > start) payload = attempt(raw.slice(start, end + 1));
    }
  }
  if (payload === null) return [];

  const list = Array.isArray(payload) ? payload : [payload];
  const seen = new Set<string>();
  const out: MemoryCandidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const kind = String((item as Record<string, unknown>).kind ?? "").trim();
    const value = String((item as Record<string, unknown>).value ?? "").trim();
    if (!(DURABLE_MEMORY_KINDS as readonly string[]).includes(kind)) continue;
    if (value.length < 2 || value.length > 200) continue;
    if (isSensitiveMemoryValue(value)) continue;
    const key = `${kind}:${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, value });
    if (out.length >= 3) break;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* الحفظ — upsert + سقف (Supabase)                                             */
/* -------------------------------------------------------------------------- */

/** أنواع الجلسة — بيديرها rememberSessionContext، المستخرج مالكوش حق فيها. */
const SESSION_KINDS = ["recent_subject", "recent_lesson"];

/**
 * حفظ الحقائق المستخرجة في `ai_memories` — upsert (الـ PK نفسه dedupe)،
 * وبعدها تنفيذ السقف: فوق DURABLE_MEMORY_CAP نشيل الأقدم من الأنواع الدائمة
 * (أنواع الجلسة مستثناة — بيتبدلوا هم أصلًا).
 * non-blocking بطبيعتها: الفاشل هنا مايضرّش المحادثة.
 */
export async function storeDurableMemories(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  candidates: MemoryCandidate[]
): Promise<MemoryCandidate[]> {
  if (candidates.length === 0 || !userId) return [];
  const validCandidates: MemoryCandidate[] = [];
  for (const candidate of candidates) {
    if (!(DURABLE_MEMORY_KINDS as readonly string[]).includes(candidate.kind)) continue;
    if (SESSION_KINDS.includes(candidate.kind)) continue;
    if (typeof candidate.value !== "string") continue;
    const value = candidate.value.replace(/\s+/g, " ").trim().slice(0, 300);
    if (value.length < 2 || isSensitiveMemoryValue(value) || looksLikeFilename(value)) continue;
    validCandidates.push({ kind: candidate.kind, value });
  }
  if (validCandidates.length === 0) return [];

  const rows = validCandidates.map((candidate) => ({
    user_id: userId,
    kind: candidate.kind,
    value: candidate.value,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from("ai_memories")
    .upsert(rows, { onConflict: "user_id,kind,value" });
  if (error) {
    console.warn("[magic-memory] upsert failed:", error.message);
    return [];
  }

  // تنفيذ السقف — نحسب الزيادة ونشيل الأقدم.
  try {
    const { count, error: countError } = await supabase
      .from("ai_memories")
      .select("*", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("kind", DURABLE_MEMORY_KINDS as unknown as string[]);
    if (countError || !count || count <= DURABLE_MEMORY_CAP) return validCandidates;

    const excess = count - DURABLE_MEMORY_CAP;
    const { data: oldest, error: oldestError } = await supabase
      .from("ai_memories")
      .select("kind, value, updated_at")
      .eq("user_id", userId)
      .in("kind", DURABLE_MEMORY_KINDS as unknown as string[])
      .order("updated_at", { ascending: true })
      .limit(excess);
    if (oldestError || !oldest || oldest.length === 0) return validCandidates;

    for (const row of oldest) {
      await supabase
        .from("ai_memories")
        .delete()
        .eq("user_id", userId)
        .eq("kind", row.kind)
        .eq("value", row.value);
    }
  } catch (e) {
    console.warn("[magic-memory] cap enforcement failed:", e);
  }
  return validCandidates;
}

/* -------------------------------------------------------------------------- */
/* 📊 Activity Memory — تتبع نشاط الطالب في الموقع (قراءة/لعب/إنجاز)           */
/* -------------------------------------------------------------------------- */

/**
 * تسجيل نشاط طالب (lecture viewed, file opened, task completed, game played).
 * non-blocking — فشل الحفظ مايضرّش التدفق principal.
 * يستخدم upsert (user_id, kind, value) — duplicate يُحدَّث updated_at.
 */
export async function recordActivityMemory(
  supabase: import("@supabase/supabase-js").SupabaseClient,
  userId: string,
  kind: "activity" | "viewed_lecture" | "viewed_file" | "completed_task" | "game_played",
  value: string
): Promise<void> {
  if (!userId || !value || !value.trim()) return;
  const clean = value.replace(/\s+/g, " ").trim().slice(0, 200);
  if (clean.length < 2 || isSensitiveMemoryValue(clean)) return;
  try {
    await supabase.from("ai_memories").upsert(
      [{ user_id: userId, kind, value: clean, updated_at: new Date().toISOString() }],
      { onConflict: "user_id,kind,value" }
    );
  } catch (e) {
    console.warn("[activity-memory] save failed (non-blocking):", e);
  }
}

/* -------------------------------------------------------------------------- */
/* نظافة الذاكرة — أسماء الملفات مش مواد                                       */
/* -------------------------------------------------------------------------- */

/**
 * «LEC3.pdf» مش مادة — بيتخزن لما عنوان المصدر المفتوح (مساحة العمل) يتسرّب
 * لحقل المادة في السياق. ذاكرة مليانة أسماء ملفات = ضجيج يضيّع الحقائق الحلوة.
 * اختبار النمط: امتداد ملف معروف في آخر النص.
 */
export function looksLikeFilename(value: string): boolean {
  return /\.(pdf|docx?|pptx?|xlsx?|csv|txt|md|json|png|jpe?g|mp3|mp4|m4a|wav|zip)$/i.test(
    (value || "").trim(),
  );
}

/* -------------------------------------------------------------------------- */
/* توجيه استخدام الذاكرة — إزاي ماجيك يتكلم بذكرى مش بعرض                      */
/* -------------------------------------------------------------------------- */

/**
 * توجيه يتحقن في الـ system لما الذاكرة فيها معلومات — الفرق بين «البيانات
 * موجودة في الـ prompt» و«الطالب يحس إن ماجيك فاكره فعلًا»:
 *   - يرجّع بالحقائق المحفوظة بشكل طبيعي (مش «حسب ملفي المعلومات»).
 *   - مايسألش عن حاجة عارفها (هدف/موعد/تفضيل) — يفترضها ويبني عليها.
 *   - موعد امتحان أو خطة متسجلة = ذكرى نشطة يتابع عليها من نفسه.
 */
export interface FeedbackSummary {
  up: number;
  down: number;
  recentNotes?: string[];
}

export function buildMemoryDirective(
  memories: Array<{ kind: string; value: string }>,
  firstName: string | null,
  feedback?: FeedbackSummary | null
): string | null {
  const real = (memories || []).filter(
    (m) => m && m.value && !looksLikeFilename(m.value) && !isSensitiveMemoryValue(m.value),
  );
  if (real.length === 0) return null;

  const hasSchedule = real.some((m) => m.kind === "schedule" || m.kind === "goal");
  const hasCurrentContext = real.some((m) => m.kind === "recent_subject" || m.kind === "recent_lesson");
  const nameLine = firstName ? ` الطالب اسمه ${firstName} — ناديه بالاسم أحيانًا بشكل طبيعي (مش في كل رد).` : "";

  // 🔄 تعلّم تلقائي من تقييمات الطالب (👍/👎) — يضبط أسلوب الردود.
  let feedbackLine = "";
  if (feedback && (feedback.up + feedback.down) > 0) {
    const total = feedback.up + feedback.down;
    const ratio = feedback.up / total;
    if (ratio >= 0.7) {
      feedbackLine = "- تقييمات الطالب (👍) إيجابية مؤخرًا: استمر بنفس الأسلوب والعمق currently used.";
    } else if (ratio <= 0.3) {
      feedbackLine = "- تقييمات الطالب (👎) سلبية مؤخرًا: بسّط الردود، اختصر، وأضف مثالًا عمليًا. لا تكرر الأسلوب previous.";
    } else {
      feedbackLine = "- تقييمات الطالب مختلطة: نوّع الأسلوب (شرح/مثال/اختصار) واختبر أيها يناسب.";
    }
    if (feedback.recentNotes && feedback.recentNotes.length > 0) {
      feedbackLine += ` ملاحظات الطالب: ${feedback.recentNotes.slice(0, 3).join(" | ")}.`;
    }
  }

  return [
    "أنت فاكر الطالب اللي بتتكلم معاه — دي ذكرياتك المحفوظة عنه (كتلة البيانات «الذاكرة الدائمة»):",
    "- استخدم الذكريات دي في الرد بشكل طبيعي كأنها خبرة مشتركة بينكم — من غير ما تقول «حسب المعلومات المحفوظة» أو تستعرض إنك بتحفظ.",
    "- مايسألش الطالب عن حاجة عارفها أصلًا (هدفه، موعده، تفضيله، نقطة ضعفه) — افترضها وابنِ عليها، ولو اتغيرت هيقولك.",
    hasSchedule
      ? "- عندك موعد/خطة متسجلة له: لما يبتسم الموضوع بشكل مرتبط، اربط ردك بيها واحسب عليه (باقي كام يوم مثلًا) من غير ما يعيد الشرح."
      : "",
    hasCurrentContext
      ? "- المادة والدرس الحاليان محفوظان في ملف تعلمه؛ استخدمهما كسياق طبيعي، ولو طلب الطالب موضوعًا مختلفًا اتبع طلبه الحالي."
      : "",
    "- لو رجع بعد فترة ورحّب، رحّب بذكر آخر موضوع بينكم في سطر واحد خفيف، وبعدها كمّل عادي.",
    "- الذكريات بتاعة الطالب بس — ماستخدمهاش في ردود لمستخدم تاني، وماتعملش منها تنبؤات عشوائية مش مضمونة.",
    feedbackLine,
    nameLine,
  ]
    .filter(Boolean)
    .join("\n");
}
