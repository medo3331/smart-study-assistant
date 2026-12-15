/**
 * مصادر السبورة — اختيار مصدر الشرح قبل التوليد (طلب المستخدم: السبورة مستقلة
 * عن الشرح النصي — المستخدم هو اللي بيختار المصدر).
 *
 * الأنواع:
 *  - lesson  📎 ملفات الدرس: الشرح المخزّن/التفريغ/المادة المرفوعة (السلوك القديم).
 *  - lecture 🎙️ محاضرة من مساحة العمل: تفريغ محاضرة يحددها الطالب.
 *  - text    📝 نص ملصوق: الطالب يكتب/يلصق المحتوى بنفسه.
 *  - ai      🤖 شرح بالذكاء الاصطناعي: الموديل يكتب شرح المدرّس للموضوع أولًا (أغلى).
 *
 * كل الدوال هنا pure — القص والتقسيم والتحقق فقط، أي نداء شبكة/AI في الراوت.
 */

export type WhiteboardSourceKind = "lesson" | "lecture" | "file" | "text" | "ai";

export type WhiteboardSourceSlide = { title: string; text: string; source: "lecture" | "files" | "ai" | "text" };

/** أعلى طول للنص الملصوق/المُولَّد قبل القصّ (≈ 5 صفحات). */
export const SOURCE_TEXT_MAX = 20_000;

/** أقصى عدد سلايدات تدخل البرومبت (كل سلايد ≈ 500 حرف). */
export const SLIDES_MAX = 8;

const SLIDE_TEXT_MAX = 500;

export type ParsedSource =
  | { ok: true; kind: WhiteboardSourceKind; text: string; lectureId: string; fileId: string }
  | { ok: false; error: string; code: string };

/** قراءة والتحقق من حقل source في جسم الطلب — كل التحقق على السيرفر. */
export function parseWhiteboardSource(body: Record<string, unknown> | null): ParsedSource {
  const raw = body?.source;
  // الغياب = السلوك القديم (مصادر الدرس المخزّنة).
  if (raw === undefined || raw === null) return { ok: true, kind: "lesson", text: "", lectureId: "", fileId: "" };

  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "مصدر الشرح غير صالح.", code: "BAD_SOURCE" };
  }
  const src = raw as Record<string, unknown>;
  const kind = typeof src.kind === "string" ? src.kind : "";

  if (kind === "lesson") return { ok: true, kind: "lesson", text: "", lectureId: "", fileId: "" };

  if (kind === "lecture") {
    const lectureId = typeof src.lectureId === "string" ? src.lectureId.trim().slice(0, 64) : "";
    if (!lectureId) return { ok: false, error: "اختار محاضرة الأول.", code: "BAD_SOURCE" };
    return { ok: true, kind: "lecture", text: "", lectureId, fileId: "" };
  }

  if (kind === "file") {
    // 📄 ملف من مكتبة الطالب (مرفوع الآن أو من قبل) — النص بيتستخرج على السيرفر.
    const fileId = typeof src.fileId === "string" ? src.fileId.trim().slice(0, 64) : "";
    if (!fileId) return { ok: false, error: "اختار ملف الأول.", code: "BAD_SOURCE" };
    return { ok: true, kind: "file", text: "", lectureId: "", fileId };
  }

  if (kind === "text" || kind === "ai") {
    // ai: النص اختياري (تلميح/نقاط إضافية) — الموديل هو اللي بيكتب الشرح.
    const text = typeof src.text === "string" ? src.text.trim().slice(0, SOURCE_TEXT_MAX) : "";
    if (kind === "text" && text.length < 40) {
      return { ok: false, error: "النص قصير جدًا — اكتب 40 حرف على الأقل عن الدرس.", code: "BAD_SOURCE" };
    }
    return { ok: true, kind, text, lectureId: "", fileId: "" };
  }

  return { ok: false, error: "نوع مصدر الشرح غير معروف.", code: "BAD_SOURCE" };
}

/**
 * تقسيم نص حر (ملصوق/مُولَّد/تفريغ) لمقالب سبورة منظّمة:
 * عناوين markdown أولًا، وإلا فقرات — كل سلايد ≈ 500 حرف.
 */
export function slidesFromText(raw: string, topic: string, source: WhiteboardSourceSlide["source"]): WhiteboardSourceSlide[] {
  const text = raw.trim().slice(0, SOURCE_TEXT_MAX);
  if (!text) return [];

  const slides: WhiteboardSourceSlide[] = [];

  // ١) عناوين markdown ## — كل عنوان = سلايد (زي تقسيم الشرح النصي).
  const sections = text.split(/^#{1,3}\s+/gm).filter((s) => s.trim());
  const hasHeadings = sections.length > 1;
  const chunks = hasHeadings ? sections : text.split(/\n{2,}/).filter((p) => p.trim());

  for (const chunk of chunks) {
    const firstLine = chunk.split("\n")[0]?.replace(/[:：]\s*$/, "").trim() ?? "";
    const heading = hasHeadings ? firstLine.slice(0, 120) : "";
    const body = (hasHeadings ? chunk.split("\n").slice(1).join("\n") : chunk).trim();
    if (!body && !heading) continue;
    const content = body || heading;
    // فقرة أطول من حد السلايد ⇒ قصّها لمقاطع متتالية (تفريغ المحاضرات سطر طويل).
    if (content.length > SLIDE_TEXT_MAX) {
      for (let i = 0; i < content.length && slides.length < SLIDES_MAX; i += SLIDE_TEXT_MAX) {
        const part = content.slice(i, i + SLIDE_TEXT_MAX);
        if (!part.trim()) break;
        slides.push({
          title: heading || (slides.length === 0 ? topic : `${topic} — تكملة ${slides.length + 1}`),
          text: part,
          source,
        });
      }
      continue;
    }
    slides.push({
      title: heading || (slides.length === 0 ? topic : `${topic} — تكملة ${slides.length + 1}`),
      text: content,
      source,
    });
  }

  return slides.slice(0, SLIDES_MAX).map((s) => ({ ...s, text: s.text.trim().slice(0, SLIDE_TEXT_MAX) }));
}
