import { NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDocumentProxy, renderPageAsImage } from "unpdf";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET } from "@/lib/files/storage";
import { renderCanvasImport } from "@/lib/extract-text";
import {
  guardAiAccessAndReserve,
  refundAiCreditIfNeeded,
} from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { analyzePageRegion, hasVisionProvider } from "@/lib/ai/ingest/page-vision";

/* ==========================================================================
   🔍 /api/documents/[id]/explain-region — سؤال عن منطقة محددة من صفحة (P4b)
   ============================================================================
   POST { "page": number, "region": {x,y,w,h} (نِسَب 0..1), "question"?: string }

   - القصّ **سيرفر-سايد** من الملف الأصلي في التخزين ⇒ البكسلات المُحلَّلة
     مصدرها حتمًا مستند الطالب نفسه — لا صور عشوائية من العميل.
   - 💳 كريدت من سعر قائم (CREDIT_COSTS["image-analysis"]) — لا تسعير جديد.
     حجز قبل المزوّد + استرجاع عند الفشل (نفس عقد Credits الموحد).
   - لا مزوّد رؤية ⇒ رفض صادق **قبل** الحجز.
   - refId = (طالب × مستند × صفحة × منطقة × سؤال) ⇒ إعادة المحاولة المتطابقة
     لا تخصم مرتين.
   ============================================================================ */

type Region = { x: number; y: number; w: number; h: number };

/** فحص نِسَب المنطقة — قيم 0..1 ومساحة معقولة. */
function parseRegion(raw: unknown): Region | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const x = Number(r.x);
  const y = Number(r.y);
  const w = Number(r.w);
  const h = Number(r.h);
  for (const v of [x, y, w, h]) {
    if (!Number.isFinite(v)) return null;
  }
  if (w < 0.01 || h < 0.01) return null; // تحديد تافه — لا تحليل له
  if (x < -0.01 || y < -0.01 || w > 1.01 || h > 1.01) return null;
  if (x + w > 1.02 || y + h > 1.02) return null;
  return {
    x: Math.max(0, x),
    y: Math.max(0, y),
    w: Math.min(w, 1 - Math.max(0, x)),
    h: Math.min(h, 1 - Math.max(0, y)),
  };
}

/** هاش قصير للسؤال + المنطقة (3 خانات عشرية) — مكوّن refId ثابت. */
function regionRefHash(question: string, region: Region): string {
  const rounded = Object.values(region)
    .map((v) => v.toFixed(3))
    .join(",");
  return createHash("sha256")
    .update(`${question.trim().toLowerCase()}\u0000${rounded}`)
    .digest("hex")
    .slice(0, 8);
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(
    `doc-region:${user.id}`,
    12,
    60_000,
    "message",
  );
  if (limited) return limited;

  const { id } = await ctx.params;

  const body = (await request.json().catch(() => null)) as {
    page?: unknown;
    region?: unknown;
    question?: unknown;
  } | null;
  const page = Number(body?.page);
  const question = typeof body?.question === "string" ? body.question : "";
  const region = parseRegion(body?.region);
  if (!Number.isInteger(page) || page < 1 || page > 10_000) {
    return NextResponse.json(
      { error: { code: "BAD_PAGE", message: "رقم الصفحة غير صالح." } },
      { status: 400 },
    );
  }
  if (!region) {
    return NextResponse.json(
      { error: { code: "BAD_REGION", message: "المنطقة المحددة غير صالحة." } },
      { status: 400 },
    );
  }
  if (!hasVisionProvider()) {
    // رفض صادق قبل الحجز — لا مزوّد رؤية مُهيَّأ.
    return NextResponse.json(
      {
        error: {
          code: "VISION_UNAVAILABLE",
          message: "تحليل الصور مش متاح حاليًا. جرّب شرح الصفحة بالنص.",
        },
      },
      { status: 503 },
    );
  }

  // الملكية + رابط التخزين — استعلام مقيد بالمالك (سقوط رقيق لو العمود غايب).
  let storagePath: string | null = null;
  let docTitle = "المستند";
  try {
    const { data, error } = await supabase
      .from("documents")
      .select("storage_path, title")
      .eq("user_id", user.id)
      .eq("id", id)
      .maybeSingle();
    if (error || !data) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
        { status: 404 },
      );
    }
    const row = data as { storage_path?: string | null; title?: string | null };
    storagePath = row.storage_path ?? null;
    docTitle = row.title ?? docTitle;
  } catch {
    // عمود storage_path غير موجود (هجرة 169 غير مطبقة).
    return NextResponse.json(
      {
        error: {
          code: "IMAGE_UNAVAILABLE",
          message: "الصورة مش متاحة للمستند ده.",
        },
      },
      { status: 404 },
    );
  }
  if (!storagePath) {
    return NextResponse.json(
      {
        error: {
          code: "IMAGE_UNAVAILABLE",
          message: "الصورة مش متاحة — الملف الأصلي مش مرتبط بالمستند.",
        },
      },
      { status: 404 },
    );
  }

  // رندرة الصفحة + قصّ المنطقة — كلها قبل الحجز (تحضير رخيص).
  let croppedPng: Uint8Array;
  try {
    const privileged = createServiceClient();
    const { data: blobData } = await privileged.storage
      .from(FILE_BUCKET)
      .download(storagePath);
    if (!blobData) {
      return NextResponse.json(
        { error: { code: "IMAGE_UNAVAILABLE", message: "الملف الأصلي مش موجود في التخزين." } },
        { status: 404 },
      );
    }
    const bytes = new Uint8Array(await blobData.arrayBuffer());
    const pdf = await getDocumentProxy(bytes);
    if (page > pdf.numPages) {
      return NextResponse.json(
        { error: { code: "PAGE_OUT_OF_RANGE", message: `الصفحة خارج النطاق (${pdf.numPages} صفحة).` } },
        { status: 422 },
      );
    }
    const rendered = await renderPageAsImage(pdf, page, {
      scale: 1.5,
      toDataURL: false,
      canvasImport: renderCanvasImport,
    });
    // قصّ المنطقة من الصورة المرندرة.
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const img = await loadImage(Buffer.from(rendered as ArrayBuffer));
    const sx = Math.round(region.x * img.width);
    const sy = Math.round(region.y * img.height);
    const sw = Math.max(8, Math.round(region.w * img.width));
    const sh = Math.max(8, Math.round(region.h * img.height));
    const canvas = createCanvas(sw, sh);
    const c2d = canvas.getContext("2d");
    c2d.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    croppedPng = new Uint8Array(await canvas.encode("png"));
  } catch (err) {
    console.error(`explain-region: فشل تحضير منطقة صفحة ${page} من ${id}:`, err);
    return NextResponse.json(
      { error: { code: "RENDER_FAILED", message: "تعذّر تجهيز الصورة. جرّب تاني." } },
      { status: 502 },
    );
  }

  // ── 💳 حجز الكريدت قبل المزوّد — سعر قائم (image-analysis)، لا تسعير جديد ──
  const refId = `doc-region:${user.id}:${id}:${page}:${regionRefHash(question, region)}`;
  const guard = await guardAiAccessAndReserve(supabase, user.id, "openai/gpt-oss-20b", {
    cost: getCreditCost("image-analysis"),
    refId,
  });
  if (!guard.ok) return guard.response;

  const prompt =
    `هذه صورة مقصوصة من صفحة ${page} في مستند «${docTitle}».\n` +
    (question.trim()
      ? `سؤال الطالب عن الجزء الظاهر: ${question.trim()}\n\nاشرح الجزء الظاهر في الصورة وفقًا للسؤال. `
      : "اشرح الجزء الظاهر في الصورة شرحًا تعليميًا: ما يمثله، المصطلحات، وأي تفاصيل مهمة. ") +
    "اعتمد فقط على ما يظهر فعليًا في الصورة ولا تخترع. أجب بالعربية بأسلوب بسيط.\n" +
    `اختم بسطر منفصل: [المصدر: ${docTitle} — صفحة ${page} — جزء محدد]`;

  try {
    const explanation = await analyzePageRegion(croppedPng, {
      pageNumber: page,
      prompt,
    });
    if (!explanation) throw new Error("vision returned no useful content");
    return NextResponse.json({
      ok: true,
      page,
      explanation,
      citation: { documentId: id, title: docTitle, page, region },
      question: question.trim() || null,
    });
  } catch (providerError) {
    // ❌ فشل المزوّد/المعالجة ⇒ استرجاع الحجز (لا خصم على فشل).
    await refundAiCreditIfNeeded(supabase, user.id, refId);
    console.error("explain-region: provider failed — reservation refunded", providerError);
    return NextResponse.json(
      { error: { message: "تعذّر تحليل الجزء المحدد حاليًا. جرّب تاني بعد شوية." } },
      { status: 502 },
    );
  }
}
