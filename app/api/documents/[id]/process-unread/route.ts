import { NextResponse } from "next/server";
import { getDocumentProxy, renderPageAsImage } from "unpdf";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { createServiceClient } from "@/lib/supabase/admin";
import { FILE_BUCKET } from "@/lib/files/storage";
import { renderCanvasImport } from "@/lib/extract-text";
import { transcribePageWithVision } from "@/lib/ai/ingest/page-vision";

/** معالجة دفعة صفحات مصوّرة بالرؤية قد تستغرق وقتًا. */
export const maxDuration = 180;

const DEFAULT_BATCH_SIZE = 6;
const MAX_BATCH_SIZE = 10;

/* ==========================================================================
   🔄 POST /api/documents/[id]/process-unread
   ══════════════════════════════════════════════════════════════════════════
   يعالج دفعة من الصفحات/السلايدات غير المقروءة (`unread_pages`) في مستند
   مرفوع بالفعل (مفيد للملفات الكبيرة أو المحاضرات المصوّرة التي تتجاوز
   سقف الـ OCR الأولي وقت الرفع)، مع تحديث `knowledge_base` و`documents`
   و`materials.content` فورًا حتى تظهر للشات والشرح والـ RAG.
   ========================================================================== */

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`doc-process-unread:${user.id}`, 12, 60_000, "message");
  if (limited) return limited;

  const { id } = await ctx.params;
  const body = (await request.json().catch(() => null)) as { batchSize?: unknown } | null;
  const rawBatch = typeof body?.batchSize === "number" ? Math.floor(body.batchSize) : DEFAULT_BATCH_SIZE;
  const batchSize = Math.max(1, Math.min(MAX_BATCH_SIZE, rawBatch));

  const { data: docData, error: docError } = await supabase
    .from("documents")
    .select("id, title, storage_path, unread_pages, page_count, material_id, status")
    .eq("user_id", user.id)
    .eq("id", id)
    .maybeSingle();

  if (docError || !docData) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "المستند غير موجود." } },
      { status: 404 },
    );
  }

  const doc = docData as {
    id: string;
    title: string | null;
    storage_path?: string | null;
    unread_pages?: number[] | null;
    page_count?: number | null;
    material_id?: string | null;
    status?: string | null;
  };

  const unread = Array.isArray(doc.unread_pages)
    ? [...new Set(doc.unread_pages.filter((p): p is number => typeof p === "number" && Number.isInteger(p) && p >= 1))].sort(
        (a, b) => a - b,
      )
    : [];

  const totalPages = typeof doc.page_count === "number" && doc.page_count > 0 ? doc.page_count : 0;

  if (unread.length === 0) {
    return NextResponse.json({
      ok: true,
      done: true,
      processedPages: [],
      failedPages: [],
      remainingUnread: [],
      totalPages,
      readPages: totalPages,
      status: "ready",
    });
  }

  if (!doc.storage_path) {
    return NextResponse.json(
      {
        error: {
          code: "SOURCE_FILE_MISSING",
          message: "الملف الأصلي غير مرتبط بالتخزين — أعد رفع الملف لاستكمال قراءة الصفحات.",
        },
      },
      { status: 409 },
    );
  }

  const targetPages = unread.slice(0, batchSize);
  const privileged = createServiceClient();

  let bytes: Uint8Array;
  try {
    const { data: blobData, error: dlError } = await privileged.storage
      .from(FILE_BUCKET)
      .download(doc.storage_path);
    if (dlError || !blobData) {
      return NextResponse.json(
        { error: { code: "DOWNLOAD_FAILED", message: "تعذّر تنزيل الملف الأصلي من التخزين." } },
        { status: 502 },
      );
    }
    bytes = new Uint8Array(await blobData.arrayBuffer());
  } catch {
    return NextResponse.json(
      { error: { code: "DOWNLOAD_FAILED", message: "تعذّر تنزيل الملف الأصلي من التخزين." } },
      { status: 502 },
    );
  }

  const recovered: Array<{ page: number; text: string }> = [];
  const failedPages: number[] = [];

  try {
    const pdf = await getDocumentProxy(bytes);
    for (const page of targetPages) {
      if (page > pdf.numPages) {
        failedPages.push(page);
        continue;
      }
      try {
        const img = await renderPageAsImage(pdf, page, {
          canvasImport: renderCanvasImport,
          scale: 1.5,
        });
        const pngBytes = img instanceof Uint8Array ? img : new Uint8Array(img as ArrayBuffer);
        const text = await transcribePageWithVision(pngBytes, { pageNumber: page });
        if (text && text.trim().length > 0) {
          recovered.push({ page, text: text.trim() });
        } else {
          failedPages.push(page);
        }
      } catch {
        failedPages.push(page);
      }
    }
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "PDF_RENDER_FAILED",
          message: "تعذّر فتح صفحات PDF لاستكمال القراءة.",
        },
      },
      { status: 422 },
    );
  }

  const recoveredSet = new Set(recovered.map((r) => r.page));
  const remainingUnread = unread.filter((p) => !recoveredSet.has(p));

  // تحديث صفوف knowledge_base لكل صفحة تمت قراءتها.
  for (const item of recovered) {
    try {
      const { data: existingRow } = await privileged
        .from("knowledge_base")
        .select("id")
        .eq("user_id", user.id)
        .eq("source_id", doc.id)
        .eq("source_page", String(item.page))
        .limit(1)
        .maybeSingle();

      if (existingRow?.id) {
        await privileged
          .from("knowledge_base")
          .update({ content: item.text })
          .eq("id", existingRow.id)
          .eq("user_id", user.id);
      } else {
        await privileged.from("knowledge_base").insert({
          user_id: user.id,
          source_id: doc.id,
          source_name: doc.title ?? "مستند",
          source_page: String(item.page),
          chunk_index: item.page,
          content: item.text,
        });
      }
    } catch {
      // best-effort: لا نُسقط باقي الدفعة لو صف واحد فشل.
    }
  }

  // تحديث documents.unread_pages و status.
  const nextStatus = remainingUnread.length === 0 ? "ready" : "partial";
  await privileged
    .from("documents")
    .update({
      unread_pages: remainingUnread,
      status: nextStatus,
    })
    .eq("id", doc.id)
    .eq("user_id", user.id);

  // إلحاق النص الجديد بـ materials.content ليصل فورًا لشات الدفتر وأدوات الـ Map-Reduce.
  if (recovered.length > 0 && doc.material_id) {
    try {
      const { data: mat } = await privileged
        .from("materials")
        .select("content")
        .eq("id", doc.material_id)
        .eq("user_id", user.id)
        .maybeSingle();
      const currentContent = typeof mat?.content === "string" ? mat.content : "";
      const addition = recovered
        .map((r) => `\n\n--- صفحة ${r.page} ---\n${r.text}`)
        .join("");
      const nextContent = `${currentContent}${addition}`.slice(0, 300_000);
      await privileged
        .from("materials")
        .update({ content: nextContent })
        .eq("id", doc.material_id)
        .eq("user_id", user.id);
    } catch {
      // best-effort
    }
  }

  return NextResponse.json({
    ok: true,
    done: remainingUnread.length === 0,
    processedPages: recovered.map((r) => r.page),
    failedPages,
    remainingUnread,
    totalPages,
    readPages: Math.max(0, totalPages - remainingUnread.length),
    status: nextStatus,
    recoveredContent: recovered,
  });
}
