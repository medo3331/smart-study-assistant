/**
 * 🖼️ كتالوج صور الملف الأصلي + تنقية صور البورد — سيرفر فقط (pure).
 *
 * الملف الأصلي للمادة (PDF في مكتبة الطالب) بيترندر صفحة-صفحة عند العرض
 * عبر /api/files/[id]/pages/[page]/image — مفيش تخزين ولا استخراج هنا.
 * الكتالوج بيرشّح صفحات من نص الوحدات: صفحة بتذكر شكل/مخطط/جدول،
 * أو صفحة نصها قصير جدًا (ممسوحة أو رسمة).
 */
import { readSourceMaterial } from "@/lib/lesson/source-material";
import { MAX_IMAGES_PER_LESSON, type WhiteboardLesson } from "./types";

/** كتالوج صور — نفس العقد في generate.ts. */
export type WhiteboardImageCatalog = {
  fileId: string;
  pageCount: number;
  /** صفحات مرشّحة: فيها أشكال/جداول/نص قصير (صفحة ممسوحة أو رسم). */
  pages: { page: number; label: string; hint: string }[];
};

/** كلمات بتلمّح لصفحة فيها شكل/رسم/جدول في نصها. */
const FIGURE_HINT_RE = /شكل|رسم|مخطط|جدول|figure|diagram|table|chart|صورة/i;

/** أقصى عدد صفحات مرشّحة في الكتالوج — حماية لحجم البرومبت. */
export const CATALOG_PAGES_MAX = 8;

/**
 * بناء كتالوج الصور من صف الدرس — null لو مفيش ملف PDF أصلي
 * (وقتها قاعدة 18 في البرومبت بتمنع kind:"image" تمامًا).
 */
export function buildImageCatalog(row: Record<string, unknown> | null): WhiteboardImageCatalog | null {
  const material = readSourceMaterial(row?.source_material);
  const fileId = material?.fileId?.trim();
  if (!fileId || material?.kind !== "pdf") return null;
  const pageCount = Math.min(500, Math.max(1, material.pageCount || 1));

  const pages: WhiteboardImageCatalog["pages"] = [];
  for (const unit of material.units) {
    const short = unit.text.trim().length < 200;
    const mentions = FIGURE_HINT_RE.test(unit.text);
    if (!short && !mentions) continue;
    pages.push({
      page: Math.min(pageCount, unit.number),
      label: unit.label,
      hint: short ? "صفحة بنص قليل — غالبًا رسم أو صورة ممسوحة" : "النص بيذكر شكل أو مخطط أو جدول",
    });
    if (pages.length >= CATALOG_PAGES_MAX) break;
  }
  if (pages.length === 0) return null;
  return { fileId, pageCount, pages };
}

/**
 * تنقية صور البورد بعد التوليد — صفحات بره الكتالوج أو عددين فوق الحد ⇒
 * العنصر يتشال (لو الكتالوج نفسه مش موجود، كل الصور تتشال).
 * التعديل في مكان الـ lesson الممرَّر.
 */
export function sanitizeWhiteboardImages(lesson: WhiteboardLesson, catalog: WhiteboardImageCatalog | null): void {
  const allowed = catalog ? new Set(catalog.pages.map((p) => p.page)) : null;
  let remaining = MAX_IMAGES_PER_LESSON;
  for (const chapter of lesson.chapters) {
    for (const segment of chapter.segments) {
      if (!segment.draws.some((d) => d.kind === "image")) continue;
      segment.draws = segment.draws.filter((d) => {
        if (d.kind !== "image") return true;
        if (!allowed || !allowed.has(d.page) || remaining <= 0) return false;
        remaining -= 1;
        return true;
      });
    }
  }
}
