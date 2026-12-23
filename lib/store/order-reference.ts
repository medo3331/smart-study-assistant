/**
 * مرجع الطلب البشري — `MG-7K4P` (الجزء النقي — بيتستورد من الكلاينت كمان).
 *
 * ليه: التحويل اليدوي (إنستا باي / فودافون كاش) بيوصل الإدارة كرقم مجهول.
 * المستخدم بيكتب المرجع في خانة ملاحظة التحويل، والأدمن بيطابقه على الطلب
 * بدل ما يخمّن من سكرين شوت. المرجع نفسه **مش دليل دفع** — إثبات الدفع هو
 * مطابقة المبلغ والمرجع على المحفظة؛ الصورة مجرد تلميح.
 *
 * الأبجدية مستبعدة `0 1 I O` — الأربعة دول أكتر حاجة بتتقرا غلط لما حد
 * ينقل المرجع من الشاشة أو يقولها في التليفون.
 *
 * نقي (بلا Supabase وبلا Next) عشان يتختبر مباشرة: الاختيار العشوائي
 * بيتحقن من برّه.
 */

export const ORDER_REFERENCE_PREFIX = "MG";
export const ORDER_REFERENCE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const ORDER_REFERENCE_LENGTH = 4;

/** نفس صيغة العرض بالظبط: MG-XXXX بحروف الأبجدية فوق. */
const ORDER_REFERENCE_PATTERN = /^MG-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;

/**
 * ⚠️ التوليد نفسه في `order-reference-server.ts` (بيحتاج node:crypto).
 * الملف ده **بلا أي import من node** عن قصد: لوحة الأدمن مكوّن كلاينت
 * وبتستورد `orderReferenceSearchTerm`، وأي `node:crypto` هنا كان هيكسر
 * باندل المتصفح.
 */

/** Max محاولات عند تصادم الفهرس الفريد في قاعدة البيانات. */
export const ORDER_REFERENCE_MAX_ATTEMPTS = 3;

/** بيبني المرجع من الحروف الأربعة — الفصل في مكان واحد عشان العرض والتحقق ما يختلفوش. */
export function formatOrderReference(chars: string): string {
  return `${ORDER_REFERENCE_PREFIX}-${chars.toUpperCase()}`;
}

export function isValidOrderReference(value: unknown): value is string {
  return typeof value === "string" && ORDER_REFERENCE_PATTERN.test(value.trim().toUpperCase());
}

/** مدخل الأدمن/المستخدم → مرجع مطبَّع، أو null لو مش بصيغة صحيحة. */
export function normalizeOrderReference(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return ORDER_REFERENCE_PATTERN.test(normalized) ? normalized : null;
}

/** صيغة البحث في لوحة الأدمن: بيقبل `7k4p` أو `MG-7K4P` ويرجّع المرجع الكامل. */
export function orderReferenceSearchTerm(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toUpperCase();
  if (!raw) return null;
  if (ORDER_REFERENCE_PATTERN.test(raw)) return raw;
  const bare = raw.replace(/^MG-?/, "");
  if (ORDER_REFERENCE_PATTERN.test(`MG-${bare}`)) return `MG-${bare}`;
  return null;
}
