import { NextResponse } from "next/server";

import { requireUser, checkRateLimit, clampText } from "@/lib/api-guard";
import { syncMaterialToWorkspace } from "@/lib/ai/library-sync";
import { createServiceClient } from "@/lib/supabase/admin";

/* ============================================================================
   📝 /api/workspace/paste-source — لصق نص محاضرة كمصدر (ستايل NotebookLM)
   ----------------------------------------------------------------------------
   الطالب يلصق نص المحاضرة (من_WORD/PDF منسوق أو مكتوب) + عنوان اختياري +
   مادة اختياري للتصنيف → النص يتسجّل كـ material في مكتبة مساحة العمل
   (نفس syncMaterialToWorkspace بتاع الرفع) → بيترجع معرّفه وبيتفتح درس
   ويبدأ مصدر للرحلة والتشخيص.
   ========================================================================== */

const MIN_CONTENT_CHARS = 40;
const MAX_CONTENT_CHARS = 200_000;

export async function POST(req: Request) {
  try {
    const { user, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit("paste-source:" + user.id, 10, 60_000, "message");
    if (limited) return limited;

    const body = (await req.json().catch(() => null)) as {
      title?: unknown;
      content?: unknown;
      subject?: unknown;
    } | null;

    const content = typeof body?.content === "string" ? body.content.trim() : "";
    if (content.length < MIN_CONTENT_CHARS) {
      return NextResponse.json(
        { error: { message: `النص قصير أوي — اكتب/الصق محتوى محاضرة كامل (٤٠ حرف على الأقل).` } },
        { status: 400 }
      );
    }
    if (content.length > MAX_CONTENT_CHARS) {
      return NextResponse.json(
        { error: { message: "النص طويل أوي — اقسّمه على محاضرتين (٢٠٠ ألف حرف كحد أقصى)." } },
        { status: 413 }
      );
    }

    const title =
      (typeof body?.title === "string" ? clampText(body.title, 200).trim() : "") || "نص محاضرة";
    const subject =
      typeof body?.subject === "string" ? clampText(body.subject, 120).trim() : "";

    // الدمج بخادم الخدمة — نفس مسار files/complete (RLS تجاوز مقصود مع فلتر المالك).
    const privileged = createServiceClient();
    const sync = await syncMaterialToWorkspace(privileged, {
      userId: user.id,
      title,
      fileType: "text",
      fileSize: new TextEncoder().encode(content).length,
      content,
      subject: subject || null,
    });
    if (!sync.ok) {
      return NextResponse.json(
        { error: { message: "تعذر حفظ النص — جرّب تاني." } },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      material: { id: sync.id, title: title.slice(0, 200) },
    });
  } catch (error) {
    console.error("paste-source:", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ غير متوقع. حاول تاني." } },
      { status: 500 }
    );
  }
}
