/**
 * 📏 حدود الملفات — وحدة خفيفة تصلح للـ client والـ server.
 *
 * كانت الحدود موزّعة: `lib/files/storage.ts` (سيرفر، 100MB PDF) و
 * `app/dashboard/workspace/page.tsx` (8MB ثابت في الواجهة) — فالطالب كان
 * بيلاقي «٨ ميجا بس» في مساحة العمل رغم إن التخزين بيدعم 100MB، ومسار
 * الرفع عبر API route كان بيقع في حد Vercel (~4.5MB) قبل الاثنين.
 * الحل: الرفع المباشر بتذكرة موقّعة + الحدود دي مصدر واحد للحقيقة.
 */

/** فئات الملفات — مطابقة لقيد files.file_type في db/epic2. */
export type FileCategory = "pdf" | "word" | "text" | "image" | "video" | "audio";

/** أقصى حجم ملف لكل فئة (بايت) — نفس حدود `study-files` في storage.ts.
 *  ⚠️ الفيديو نزل من 1GB لـ200MB: هو أكبر مصدر خطر تكلفة تخزين، وحصة
 *  الفيديو المنفصلة في lib/files/storage-quota.ts بتحمي كمان من التراكم. */
export const MAX_FILE_BYTES: Record<FileCategory, number> = {
  pdf: 100 * 1024 * 1024,
  word: 50 * 1024 * 1024,
  text: 5 * 1024 * 1024,
  image: 25 * 1024 * 1024,
  video: 200 * 1024 * 1024,
  audio: 300 * 1024 * 1024,
};

const EXTENSION_TO_CATEGORY: Record<string, FileCategory> = {
  pdf: "pdf",
  doc: "word",
  docx: "word",
  rtf: "word",
  // ⚠️ PPTX بيتصنف 'word' (فئة «مستندات») — قيد files.file_type في القاعدة
  //    مبيسمحش بفئة pptx مستقلة، و`detectFileKind` بيحدد النوع الفعلي من
  //    الامتداد وقت المعالجة فبيستخرج الشرائح صح.
  ppt: "word",
  pptx: "word",
  // ⚙️ 0.5e — Excel بنفس منطق pptx: فئة «مستندات»، والنوع الفعلي من الامتداد.
  xls: "word",
  xlsx: "word",
  txt: "text",
  md: "text",
  csv: "text",
  // ⚠️ `detectFileKind` بيقبل .json — فلواجهة تقبله لازم السيرفر يقبله
  //    (كان ناقص ⇒ واجهة تقبل ما السيرفر يرفضه).
  json: "text",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  mp4: "video",
  mov: "video",
  webm: "video",
  mp3: "audio",
  m4a: "audio",
  wav: "audio",
  ogg: "audio",
};

/** فئة الملف من الامتداد — null يعني نوع مش مدعوم. */
export function fileCategory(filename: string): FileCategory | null {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TO_CATEGORY[ext] ?? null;
}

/**
 * قيمة `accept` لواجهات رفع المستندات — مصدر واحد للحقيقة.
 *
 * ⚠️ **PPTX مدعوم في السيرفر بالكامل** (`detectFileKind` بيستخرج الشرائح
 *    و`fileCategory` بيرجّع 'word') — لكن قوائم `accept` في الواجهات كانت
 *    ناقصاه ⇒ الطالب مش شايف ملفات العروض في منتقي الملفات أصلًا.
 *    أي واجهة رفع مستندات بتستخدم الثابت ده بدل قائمة يدوية منسية.
 */
export const DOCUMENT_UPLOAD_ACCEPT =
  ".pdf,.docx,.pptx,.txt,.md,.csv,.json,image/*";
