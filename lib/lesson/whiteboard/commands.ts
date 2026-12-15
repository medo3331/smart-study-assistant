/**
 * lib/lesson/whiteboard/commands.ts — أوامر الطالب المباشرة (صوت أو كتابة).
 *
 * الطالب بيقول «احفظ الشرح في النوتة» أو «اكتب السبورة في المفكرة» —
 * والمطابق ده بيحوّل الكلام لعملية فورية محلية (صفر كريدت، صفر AI):
 *   • note_explanation — خلاصة شرح الدرس بتدخل النوتة كنص.
 *   • note_board       — صورة اللوحة (بالنوته والتصحيح) بتدخل النوتة.
 *
 * نقّي (pure) — بيتقاس في feedback.test-style unit tests، ومطبّق في
 * LessonStudioProvider.sendTutorPrompt قبل أي نداء AI.
 *
 * الصوت بيمر بـ «اشرح لي النص ده: «...»» — فبنطارد الكلام بين الأقواس كمان.
 */

export type NotebookCommandKind = "note_explanation" | "note_board";

/** ⚡ أمر السبورة — «اشرحلي الجزئية دي على السبورة» ⇒ توليد على السبورة بتركيز. */
export type WhiteboardCommand = {
  /** الجزئية المطلوب شرحها — فاضي = استخدم التحديد الحالي للطالب. */
  focus: string;
  /** التحديد إشارة (دي/ده/اللي حددته)؟ ⇒ الحقيقة في tutorSelection. */
  deictic: boolean;
};

/** استخراج محتوى الأمر — المقتبس بين «» الأول (أصدق تركيز) وبعدين الكلام المباشر. */
function commandCandidates(raw: string): string[] {
  const out: string[] = [];
  const quoted = /«([^»]{2,200})»/g;
  let match: RegExpExecArray | null;
  while ((match = quoted.exec(raw)) !== null) out.push(match[1]);
  out.push(raw);
  return out;
}

/** تطبيع خفيف: تهملة وإزالة التطويل والهمزات المختلفة. */
function normalize(text: string): string {
  return text
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ـ/g, "")
    .toLowerCase();
}

/** أفعال الأمر — كتابة/حفظ/إضافة للنوتة. */
const COMMAND_VERBS = /(احفظ|حفظ|اكتب|سجل|خلي|ضيف|اضف|نقل|انقل|كد|كدي)/;
/** المصدر — الشرح أو السبورة. */
const EXPLANATION_SOURCE = /(الشرح|الملخص|الدرس|التلخيص|الموضوع|شرح)/;
const BOARD_SOURCE = /(السبورة|السبوره|اللوحة|اللوحه|الرسمة|الرسمه|الرسم|البورد|الكتابة|الكتابه)/;
/** الهدف — النوتة بأي اسم بتتقال به (بسابقة لام أو أل أو لوحدها). */
const NOTE_TARGET = /(نوت|مفكر|دفتر)/;

/**
 * مطابقة أمر النوتة — null = مش أمر (يروح للـ AI عادي).
 * الترتيب مهم: لو ذكر السبورة والشرح معًا ⇒ السبورة أخص (صورة + نص).
 */
export function matchNotebookCommand(raw: string): NotebookCommandKind | null {
  if (!raw) return null;
  for (const candidate of commandCandidates(raw)) {
    const text = normalize(candidate);
    if (!NOTE_TARGET.test(text) || !COMMAND_VERBS.test(text)) continue;
    if (BOARD_SOURCE.test(text)) return "note_board";
    if (EXPLANATION_SOURCE.test(text)) return "note_explanation";
  }
  return null;
}

/* ═════════ ⚡ أمر «اشرح على السبورة» — ماجيك يولّد الشرح بنفسه ═════════ */

/** أفعال طلب الشرح على السبورة — أمر صريح، مش أي جملة فيها «شرح». */
const WB_VERBS =
  /(اشرحلي|اشرح|وريني|ارسملي|ارسم|لخصلي|لخص|وضحلي|وضح|فهمني|فهملي)/;
/** تمهيدات لطيفة قبل الفعل — «ممكن اشرحلي…». */
const WB_PREFIX = /^(ممكن|لو سمحت|يا ماجيك|يا magic|بص|طيب)\s*/;
/** الهدف — السبورة بأي اسم (الأطول الأول عشان «علي السبورة» متتقسمش). */
const WB_TARGET = /(علي السبورة|ع السبورة|السبورة|السبوره|البورد|اللوحة|اللوحه)/;
/** إشارة للتحديد — «الجزئية دي» بتكون في النص المحدد مش في الكلام نفسه. */
const DEICTIC =
  /(الجزئيه دي|الجزئية دي|الجزء ده|الفقره دي|الفقرة دي|السطر ده|اللي حددته|اللي مختاره|اللي ظللته|(?:^|\s)(?:دي|ده)(?:$|\s))/;

/**
 * مطابقة أمر السبورة — null = مش أمر.
 * التركيز (الجزئية): المقتبس بين «» الأول، وبعدين الكلام بين الفعل والهدف،
 * ولو طلع إشارة («الجزئية دي») ⇒ deictic والنص المحدد هو المصدر.
 * التقطيع من النص الأصلي (مش المتطبّع) عشان الهمزات تفضل زي ما الطالب قالها.
 */
export function matchWhiteboardCommand(raw: string): WhiteboardCommand | null {
  if (!raw) return null;
  for (const candidate of commandCandidates(raw)) {
    // تطبيع حرف-بحرف (بيحافظ على الفهارس) — عشان نقص من الأصل بنفس الفهارس.
    const text = candidate
      .replace(/[أإآ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ؤ/g, "و")
      .replace(/ئ/g, "ي")
      .toLowerCase();
    if (!WB_TARGET.test(text)) continue;
    if (!WB_VERBS.test(text)) continue;
    // الفعل لازم يكون في بداية الأمر (بعد تمهيد لطيف) — عشان «الشرح اللي
    // على السبورة حلو» متتفهمش أمر توليد.
    const verbMatch = WB_VERBS.exec(text);
    const targetMatch = WB_TARGET.exec(text);
    if (!verbMatch || !targetMatch) continue;
    const beforeVerb = text.slice(0, verbMatch.index);
    if (beforeVerb.replace(WB_PREFIX, "").trim() !== "") continue;
    const afterVerb = verbMatch.index + verbMatch[0].length;
    const focusRaw =
      targetMatch.index > afterVerb ? candidate.slice(afterVerb, targetMatch.index) : "";
    const remainder = focusRaw
      .replace(/^\s*(علي|على|ع|في|من|بتاع|لي|لى)\s+/g, "")
      .replace(/\s+(علي|على|ع|في|من|بتاع)\s*$/g, "")
      .trim();
    if (DEICTIC.test(normalize(remainder))) return { focus: "", deictic: true };
    if (remainder.length >= 3) return { focus: remainder.slice(0, 300), deictic: false };
    // فعل + هدف من غير جزئية («اشرح على السبورة») ⇒ الشرح كله من غير تركيز.
    return { focus: "", deictic: false };
  }
  return null;
}
