import { NextResponse } from "next/server";

import { checkRateLimit, requireUser } from "@/lib/api-guard";
import { extractDocument } from "@/lib/extract-text";
import { MAX_FILE_BYTES as UNIFIED_MAX_FILE_BYTES, fileCategory } from "@/lib/files/limits";
import { toMaterial, type MaterialRow } from "@/lib/pages-data";
import {
  ingestExtractedDocument,
  findDocumentByChecksum,
  IngestError,
} from "@/lib/ai/ingest/document-pipeline";

/* ==========================================================================
   📄 /api/documents — رفع مستند + استخراجه صفحة بصفحة
   ============================================================================

   POST (multipart: file)
     بيستخرج الملف **على السيرفر**، وبيعمل اتنين:
       ① `materials` — النص المدمج (زي ما كان) ⇒ الـ chat source resolver
          والـ file analysis بيفضلوا شغّالين زي ما هما.
       ② `documents` + `knowledge_base` — الملف والصفحات ⇒ «العرض
          التقديمي» يقدر يبني عليه.

   GET ?materialId=<id>
     بيرجّع المستند بتاع مادة (id · title · page_count · unread_pages · deck).

   ⚠️ **ليه الرفع اتنقل للسيرفر**: الـ workspace كان بيطلّع النص (٦٠ ألف
   حرف) في المتصفح وبيحفظه. دلوقتي الـ workspace بيرفع الملف بس، والسيرفر
   بيستخرج ويخزّن. ده بيخلّي:
   - الـ payload بين المتصفح والسيرفر **أصغر بكتير** (الملف مش الـ نص).
   - استخراج الـ PPTX (اللي مافيش له ingestion في المتصفح أصلاً) ممكن.
   - الصفحات بتتخزّن **مرّة واحدة** بدل ما كل عميل يعيد الاستخراج.
   ========================================================================== */

/** أقصى حجم الصور. */
const MAX_IMAGE_BYTES = 1024 * 1024;
/** أقصى طول النص المدمج (موحد مع `/api/files/complete`). */
const MAX_TEXT_CHARS = 200_000;

export async function POST(request: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const limited = await checkRateLimit(
      `document-upload:${user.id}`,
      10,
      60_000,
      "message",
    );
    if (limited) return limited;

    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json(
        { error: { message: "مفيش ملف اتبعت، تأكد من اختيار ملف وإعادة الإرسال." } },
        { status: 400 },
      );
    }

    const allowedTypes = ["application/pdf", "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "image/", "text/"];
    const fileType = file.type;
    if (fileType && !allowedTypes.some((t) => fileType.startsWith(t))) {
      return NextResponse.json(
        { error: { message: "نوع الملف غير مدعوم. يرجى رفع PDF، PowerPoint، أو صور." } },
        { status: 400 },
      );
    }

    // ── الاستخراج (على السيرفر) ──
    // البايتات تُقرأ مرة واحدة: checksum (dedupe) + الاستخراج من نفس الذاكرة.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const uploadFile = new File([bytes], file.name, { type: file.type });
    const category = fileCategory(file.name);
    const maxFileBytes = category ? UNIFIED_MAX_FILE_BYTES[category] : UNIFIED_MAX_FILE_BYTES.pdf;
    const extracted = await extractDocument(uploadFile, {
      maxFileBytes,
      maxImageBytes: MAX_IMAGE_BYTES,
      maxTextChars: MAX_TEXT_CHARS,
    });

    // ── Dedupe مبكر: نفس المحتوى (checksum) لنفس المالك ⇒ لا material
    //     ولا مستند مكرر — نرجّع الموجود. (اسم متكرر بمحتوى مختلف ⇒ جديد.) ──
    const existingDoc = await findDocumentByChecksum(supabase, user.id, bytes);
    if (existingDoc && !request.headers.has("x-magicly-reprocess")) {
      return NextResponse.json({
        ok: true,
        deduplicated: true,
        document: {
          id: existingDoc.id,
          title: file.name,
          file_type: file.type || null,
          status: existingDoc.status,
          page_count: existingDoc.page_count,
          unread_pages: existingDoc.unread_pages ?? [],
        },
        material: null,
        page_count: existingDoc.page_count,
        unread: existingDoc.unread_pages ?? [],
      });
    }

    // ── ① المادة (النص المدمج) — زي ما كانت ──
    const { data: materialRow, error: materialError } = await supabase
      .from("materials")
      .insert({
        user_id: user.id,
        title: file.name,
        file_type: file.type || null,
        file_size: file.size,
        content: extracted.text,
      })
      .select("id, title, file_type, file_size, content, summary, key_questions, note, created_at")
      .single();

    if (materialError) {
      console.error(
        `documents: فشل حفظ المادة [${materialError.code ?? "no-code"}]`,
      );
      return NextResponse.json(
        { error: { message: "مقدرناش نحفظ الملف. تأكد من أن الملف ليس ثقيلاً جداً وحاول تاني." } },
        { status: 500 },
      );
    }

    // ⚠️ **نحوّل الصف لشكل `Material`** (camelCase) — نفس `fetchMaterials`.
    //    الراوت بيرجّع الصف زي ما هو (snake_case) ⇒ الواجهة كانت بتقرأ
    //    `fileType === undefined` ⇒ **زرار «عرض» مش بيظهر خالص**،
    //    و`createdAt === undefined` ⇒ التاريخ «Invalid Date».
    const material = toMaterial(materialRow as MaterialRow);

    // ── ② المستند + الصفحات — عبر خط المعالجة الموحّد ──
    //    (idempotent · checksum dedupe · تصنيف · فهرسة صفحة-بصفحة بمرجع أصلي
    //     · تقرير حالة صريح بدل «جاهز» بصمت عند فشل الفهرسة)
    let ingest;
    try {
      ingest = await ingestExtractedDocument(supabase, {
        userId: user.id,
        title: file.name,
        fileType: file.type || null,
        fileSize: file.size,
        fileKind: extracted.kind,
        bytes,
        extracted,
        materialId: material.id,
      });
    } catch (ingestErr) {
      // المادة اتحفظت — فشل الفهرسة مش لازم يمسحها، بس نبلّغ بوضوح.
      if (ingestErr instanceof IngestError) {
        console.error(`documents: ingest failed [${ingestErr.code}]`, ingestErr.message);
        return NextResponse.json(
          { error: { code: ingestErr.code, message: "اتسجّل الملف بس الفهرسة فشلت. جرّب تاني." } },
          { status: ingestErr.status },
        );
      }
      throw ingestErr;
    }

    const statusLabel = ingest.status === "ready"
      ? "جاري الفهرسة"
      : ingest.status === "indexed"
        ? "مؤلف successfully"
        : ingest.status || "غير معروف";

    return NextResponse.json({
      ok: true,
      deduplicated: ingest.deduplicated,
      material,
      document: {
        id: ingest.documentId,
        title: file.name,
        file_type: file.type || null,
        status: ingest.status,
        status_label: statusLabel,
        page_count: ingest.pageCount,
        unread_pages: ingest.unreadPages,
        indexing_error: ingest.indexingError,
      },
      page_count: ingest.pageCount,
      unread: ingest.unreadPages,
      pages_indexed: ingest.pagesIndexed,
      classification: ingest.classification ?? "غير مصنف",
      message: ingest.status === "ready"
        ? "تم الرفع بنجاح وبدأ الفهرسة"
        : "تم الرفع والتخزين",
    });
  } catch (error) {
    console.error("documents: خطأ", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ أثناء رفع الملف. حاول تاني." } },
      { status: 500 },
    );
  }
}

/* ═══════════════════════════ GET ═══════════════════════════ */

/** بيرجّع المستند بتاع مادة (للـ UI). */
export async function GET(request: Request) {
  try {
    const { user, supabase, response: authError } = await requireUser("message");
    if (authError) return authError;

    const materialId = new URL(request.url).searchParams.get("materialId");
    const lectureId = new URL(request.url).searchParams.get("lectureId");

    if (!materialId && !lectureId) {
      return NextResponse.json(
        { error: { message: "لازم تحدّد المادة أو المحاضرة." } },
        { status: 400 },
      );
    }

    // ⚠️ **المستند بيتحدد بمصدر واحد**: يا `material_id` (ملف مرفوع)
    //    يا `lecture_id` (محاضرة). والقيد في القاعدة بيمنع الاتنين مع بعض.
    const query = supabase
      .from("documents")
      .select(
        "id, title, file_type, page_count, status, unread_pages, deck, source_unit, thumbnail",
      )
      .eq("user_id", user.id);

    const { data: document, error } = materialId
      ? await query.eq("material_id", materialId).maybeSingle()
      : await query.eq("lecture_id", lectureId!).maybeSingle();

    if (error) {
      console.error(`documents: فشل جلب المستند [${error.code ?? "no-code"}]`);
      return NextResponse.json(
        { error: { message: "مقدرناش نقرأ المستند." } },
        { status: 500 },
      );
    }
    if (!document) {
      return NextResponse.json(
        {
          error: {
            code: "NO_DOCUMENT",
            message: materialId
              ? "مفيش مستند متسجّل للمادة دي."
              : "مفيش عرض متسجّل للمحاضرة دي.",
          },
        },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true, document });
  } catch (error) {
    console.error("documents GET: خطأ", error);
    return NextResponse.json(
      { error: { message: "حصل خطأ." } },
      { status: 500 },
    );
  }
}
