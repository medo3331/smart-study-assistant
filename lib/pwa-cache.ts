/* مسح كاش صفحات الـ PWA عند تسجيل الخروج أو تبديل الحساب.
 *
 * الـ Service Worker (public/sw.js) بيخزّن صفحات تمت زيارتها في كاش
 * `magicly-pages-*` عشان الأوفلاين. الصفحات دي ممكن تكون فيها بيانات
 * مستخدم مسجّل الدخول، فلو اتبقّت بعد الخروج ممكن تظهر لليستمري التالي
 * على نفس الجهاز (خصوصًا عند الفشل أو الأوفلاين). بنمسح الكاش ده عند
 * كل خروج وكل دخول ناجح.
 *
 * بنمسح كاش الصفحات **بس**: `magicly-precache-*` فيه صفحة الأوفلاين
 * والأصول الأساسية، و`magicly-static-*` فيه أصول مهاشّدة (أسماؤها
 * بتتغيّر مع أي تعديل فمافيهاش بيانات مستخدم) — مسحهم هيبطّئ الفتح
 * الجاي من غير أي مكسب أمني.
 *
 * المسح best-effort: فشله (متصفح قديم بلا Cache Storage مثلًا) مابهيمنعش
 * الخروج أو الدخول من التمام.
 */

export async function clearCachedPages(): Promise<void> {
  try {
    if (typeof caches === "undefined") return;
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith("magicly-pages-"))
        .map((k) => caches.delete(k))
    );
  } catch {
    /* best-effort — تجاهل */
  }
}
