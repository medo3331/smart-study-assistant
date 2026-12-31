// ===========================================================================
// MAGICLY — Cafe: حساب الديكور الموسمي (شتاء / رمضان) + إعدادات الأدمن
// ===========================================================================

import type { SupabaseClient } from "@/lib/community/handlers";

export type CafeDecor = "none" | "winter" | "ramadan";

/** نطاقات رمضان التقريبية (هجري يتقدم ~11 يوم كل سنة) */
const RAMADAN_RANGES: [string, string][] = [
  ["2026-02-18", "2026-03-19"],
  ["2027-02-08", "2027-03-09"],
  ["2028-01-28", "2028-02-26"],
];

/** الديكور الافتراضي حسب تاريخ القاهرة */
export function autoDecor(now = new Date()): CafeDecor {
  const cairo = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(now); // YYYY-MM-DD
  const month = Number(cairo.slice(5, 7));
  if (month === 12 || month === 1 || month === 2) {
    // رمضان له أولوية على الشتا
    for (const [from, to] of RAMADAN_RANGES) {
      if (cairo >= from && cairo <= to) return "ramadan";
    }
    return "winter";
  }
  for (const [from, to] of RAMADAN_RANGES) {
    if (cairo >= from && cairo <= to) return "ramadan";
  }
  return "none";
}

/** الديكور الفعلي: إعداد الأدمن لو موجود، وإلا_AUTO */
export async function getActiveDecor(client: SupabaseClient): Promise<CafeDecor> {
  try {
    const { data } = await client.from("cafe_settings").select("value").eq("key", "decor").maybeSingle();
    const value = (data as { value?: string } | null)?.value;
    if (value === "winter" || value === "ramadan" || value === "none") return value;
    return autoDecor();
  } catch {
    return autoDecor();
  }
}
