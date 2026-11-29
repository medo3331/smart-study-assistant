import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { cairoDateString } from "@/lib/time/cairo";
import { computeAndRecordProactive } from "@/lib/magic/proactive-data";

/* ==========================================================================
   Magic Proactive — رسايل Magic الاستباقية للطالب (المرحلة 4).
   GET: بيجيب لقطة حالته الحقيقية، يقرر بالقواعد (cooldowns + سقف 2)،
   يسجّل في magic_proactive_log (الـ unique هو قفل التكرار)، ويرجّع الجديد.
   بدون AI ⇒ بدون خصم Credits. القراءات كلها best-effort.
   ========================================================================== */

export async function GET() {
  try {
    const { user, supabase, response: authError } = await requireUser("success");
    if (authError) return authError;

    const today = cairoDateString();
    const nudges = await computeAndRecordProactive(supabase, user.id, today);

    return NextResponse.json({ success: true, nudges });
  } catch (err) {
    console.error("magic-proactive:", err);
    return NextResponse.json({ success: false, nudges: [] }, { status: 500 });
  }
}
