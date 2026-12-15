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

/** استخراج محتوى الأمر — الكلام المباشر أو المقتبس بين «». */
function commandCandidates(raw: string): string[] {
  const out = [raw];
  const quoted = /«([^»]{2,200})»/g;
  let match: RegExpExecArray | null;
  while ((match = quoted.exec(raw)) !== null) out.push(match[1]);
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
