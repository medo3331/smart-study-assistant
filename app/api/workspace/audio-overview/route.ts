import { NextResponse, type NextRequest } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { aiRouter } from "@/lib/ai/router";
import { refreshModelStateCache } from "@/lib/ai/model-state";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";

/* ==========================================================================
   🎧 /api/workspace/audio-overview — نغطية صوتية حوارية (المرحلة 6 — نمط
      NotebookLM Audio Overview)
   ==========================================================================
   POST { materialId } — يولّد سكريبت حوار قصير (مذيع + د. سارة) من محتوى
   المصدر، والعميل يشغّله سطرًا سطرًا عبر /api/voice/speak الموجود.

   - 💳 كريدت واحد بسعر الملخص (CREDIT_COSTS.summarize) — يُحجز قبل المزوّد
     ويُسترجع عند الفشل. refId ثابت لكل (طالب × ملف) ⇒ الضغط المتكرر/إعادة
     المحاولة لا يخصم مرتين.
   - السكريبت من محتوى الملف فقط — من غير اختراع خارجي.
   ========================================================================== */

export const maxDuration = 120;

const OVERVIEW_MODEL = "openai/gpt-oss-20b";

type OverviewLine = { speaker: "مذيع" | "د. سارة"; text: string };

function parseScript(raw: string): OverviewLine[] {
  const cleaned = raw.replace(/```(?:json)?/gi, "").trim();
  const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
  const lines: OverviewLine[] = [];
  const pushLine = (speaker: unknown, text: unknown) => {
    if (typeof text !== "string" || text.trim().length < 5) return;
    const s = speaker === "د. سارة" ? "د. سارة" : "مذيع";
    lines.push({ speaker: s, text: text.trim().slice(0, 600) });
  };
  if (jsonMatch) {
    try {
      const parsed: unknown = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item !== "object" || item === null) continue;
          const rec = item as { speaker?: unknown; text?: unknown };
          pushLine(rec.speaker, rec.text);
        }
      }
    } catch { /* أسفل: fallback للأسطر */ }
  }
  if (lines.length === 0) {
    // fallback 1: أسطر «المذيع: ...» / «د. سارة: ...»
    for (const line of cleaned.split("\n")) {
      const m = line.match(/^\s*(?:[-*•]\s*)?(مذيع|د\.?\s*سارة|سارة)\s*[:：]\s*(.+)$/);
      if (m) pushLine(m[1].includes("سارة") ? "د. سارة" : "مذيع", m[2]);
    }
  }
  if (lines.length < 4) {
    // fallback 2 (آمن): قسّم النص لفقرات وبدّل المتكلمين — نغطية مفهومة بدل فشل تام.
    lines.length = 0;
    const paragraphs = cleaned
      .replace(/\[[\s\S]*\]/, "") // شيل أي JSON نصفي ناقص
      .split(/\n{2,}|(?<=[.!؟…])\s{2,}/)
      .map((p) => p.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
      .filter((p) => p.length >= 25)
      .slice(0, 12);
    paragraphs.forEach((p, i) => {
      lines.push({ speaker: i % 2 === 0 ? "مذيع" : "د. سارة", text: p.slice(0, 600) });
    });
  }
  return lines.slice(0, 20);
}

export async function POST(request: NextRequest) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`audio-overview:${user.id}`, 4, 60_000, "message");
  if (limited) return limited;

  await refreshModelStateCache();

  const body = (await request.json().catch(() => null)) as { materialId?: unknown } | null;
  const materialId = typeof body?.materialId === "string" ? body.materialId : "";
  if (!materialId) {
    return NextResponse.json({ error: { message: "مفيش معرّف ملف." } }, { status: 400 });
  }

  // الملكية + المحتوى — RLS بيقصر القراءة على ملفات الطالب.
  const { data: material } = await supabase
    .from("materials")
    .select("id, title, content, summary")
    .eq("id", materialId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!material) {
    return NextResponse.json({ error: { message: "الملف غير موجود." } }, { status: 404 });
  }

  // الملخص أولًا (أجمل للنغطية)، ومفيش ⇒ نص الملف.
  const row = material as { title: string; summary: string | null; content: string | null };
  const base = (row.summary?.trim() || row.content || "").replace(/\x00/g, "");
  if (base.trim().length < 200) {
    return NextResponse.json(
      { error: { message: "محتوى الملف قصير جدًا على نغطية صوتية. ارفع ملف أكبر أو ولّد ملخص الأول." } },
      { status: 422 },
    );
  }

  // 💳 حجز الكريدت — نفس عقد Credits الموحد (refId idempotent).
  const guard = await guardAiAccessAndReserve(supabase, user.id, OVERVIEW_MODEL, {
    cost: getCreditCost("summarize"),
    refId: `audio-overview:${user.id}:${materialId}`,
  });
  if (!guard.ok) return guard.response;

  const prompt = `أنت مذيع بودكاست تعليمي مصري. من المحتوى الأكاديمي المرفق، اكتب نغطية صوتية قصيرة (Audio Overview) على شكل حوار بينك وبين «د. سارة» خبيرة المادة:
- من 8 إلى 12 سطرًا.
- افتح بترحيب قصير، لخّص أهم النقاط في كلام بسيط، و«د. سارة» بتسأل أسئلة الطالب وبتوضّح النقاط الصعبة بأمثلة، وقفل بتشجيع.
- بلغة عربية بسيطة منطوقة، من غير أي مصطلحات إنجليزية غير الضرورية.
- ردّ بمصفوفة JSON بس: [{"speaker": "مذيع", "text": "..."}, {"speaker": "د. سارة", "text": "..."}] — من غير أي كلام تاني.

--- المحتوى ---
${base.slice(0, 6000)}`;

  let lines: OverviewLine[] = [];
  try {
    const res = await aiRouter.completeChat("chat", {
      messages: [
        {
          role: "system",
          content: "أنت كاتب سكريبتات بودكاست تعليمي دقيق: تُلخّص فقط المحتوى المُعطى ولا تخترع أبدًا.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
      timeoutMs: 90_000,
    });
    lines = parseScript(res.content);
  } catch (providerError) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    console.error("audio-overview: provider failed — reservation refunded", providerError);
    return NextResponse.json(
      { error: { message: "تعذّر توليد النغطية الصوتية حاليًا. جرّب تاني بعد شوية." } },
      { status: 502 },
    );
  }

  if (lines.length < 4) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId);
    return NextResponse.json(
      { error: { message: "السكريبت طلع ناقص. جرّب تاني." } },
      { status: 502 },
    );
  }

  return NextResponse.json({ ok: true, lines, title: row.title });
}
