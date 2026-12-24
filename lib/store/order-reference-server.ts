/**
 * توليد مرجع الطلب — الجزء اللي محتاج `node:crypto` (سيرفر فقط).
 *
 * منفصل عن `order-reference.ts` عن قصد: الملف ده بيتستورد في راوت الـAPI
 * وفي lib/store/purchase-requests، بينما الجزء النقي بيتستورد في مكوّنات
 * الكلاينت (لوحة الأدمن). لو الاتنين في ملف واحد، `node:crypto` بيوصل
 * لباندل المتصفح.
 */

import { randomInt } from "node:crypto";

import {
  formatOrderReference,
  ORDER_REFERENCE_ALPHABET,
  ORDER_REFERENCE_LENGTH,
  ORDER_REFERENCE_MAX_ATTEMPTS,
} from "@/lib/store/order-reference";

export { ORDER_REFERENCE_MAX_ATTEMPTS };

/**
 * مرجع جديد. `pick` اختياري للاختبارات فقط (لازم يرجّع عدد صحيح في
 * [0, max)) — الافتراضي `randomInt` من crypto مش Math.random، عشان
 * المراجع ما تبقاش قابلة للتوقّع من برّه.
 */
export function generateOrderReference(pick: (max: number) => number = (max) => randomInt(max)): string {
  const size = ORDER_REFERENCE_ALPHABET.length;
  let chars = "";
  for (let i = 0; i < ORDER_REFERENCE_LENGTH; i += 1) {
    const raw = Math.trunc(pick(size));
    // حماية من pick محقون خارج المدى في الاختبارات — ما ينفعش يطلع "undefined" في المرجع.
    const index = ((raw % size) + size) % size;
    chars += ORDER_REFERENCE_ALPHABET[index];
  }
  return formatOrderReference(chars);
}
