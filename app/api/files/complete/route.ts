import { NextResponse, after, type NextRequest } from "next/server";

import { createServiceClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { FILE_BUCKET, MAX_FILE_BYTES, verifyUploadedObject } from "@/lib/files/storage";
import { toMaterial } from "@/lib/pages-data";
import { detectFileKind, extractDocument } from "@/lib/extract-text";
import { syncMaterialToWorkspace } from "@/lib/ai/library-sync";
import { ingestExtractedDocument } from "@/lib/ai/ingest/document-pipeline";
import { runAutoBrief } from "@/lib/ai/ingest/auto-brief";
import { logGrowthEvent } from "@/lib/growth/server";

/** الاستخراج والفهرسة ممكن ياخدوا دقايق على PDF كبير — ما نقطعناش العملية. */
export const maxDuration = 300;

/* ==========================================================================
   📁 /api/files/complete — إقرار الرفع بعد ما الملف وصل التخزين
   ══════════════════════════════════════════════════════════════════════════

   POST JSON { fileId }
     → بيتأكد من الـ Storage نفسه إن الكائن موجود (ومفيش تزوير حجم)،
       وبعد كده بيحط stage='ready' — اللي بيخلي الملف يظهر في المكتبة.
   ========================================================================== */

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user || user.is_anonymous) {
      return NextResponse.json(
        { error: { code: "UNAUTHENTICATED", message: "لازم تسجّل دخول الأول." } },
        { status: 401 },
      );
    }

    const body = (await request.json().catch(() => null)) as { fileId?: unknown } | null;
    const fileId = typeof body?.fileId === "string" ? body.fileId : "";
    if (!fileId) {
      return NextResponse.json(
        { error: { code: "BAD_REQUEST", message: "مفيش معرّف ملف." } },
        { status: 400 },
      );
    }

    // قراءة الصف بالعميل (RLS) — لو مش ملكه مش هيظهر أصلاً.
    const { data: record, error: fetchError } = await supabase
      .from("files")
      .select("id, storage_path, stage, profile_id, file_type")
      .eq("id", fileId)
      .maybeSingle();

    if (fetchError || !record) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "الملف غير موجود." } },
        { status: 404 },
      );
    }
    if (record.stage === "ready") {
      return NextResponse.json({ ok: true, alreadyReady: true });
    }

    const verified = await verifyUploadedObject(record.storage_path);
    if (!verified.exists) {
      return NextResponse.json(
        {
          error: {
            code: "UPLOAD_NOT_FOUND",
            message: "الملف لسه ماوصلش التخزين — جرّب ترفعه تاني.",
          },
        },
        { status: 409 },
      );
    }

    // 💾 إعادة فحص حصة التخزين بالحجم الحقيقي من التخزين (مش كلام المتصفح)
    //    — صفوف 'uploading' مش بتتحسب، فده بوابة الفعلي قبل التفعيل.
    //    الفشل ⇒ مسح الكائن والصف (مفيش ملف يتفعّل فوق حصته).
    {
      const { checkWorkspaceStorageQuota } = await import("@/lib/files/storage-quota");
      const storageQuota = await checkWorkspaceStorageQuota(supabase, {
        userId: record.profile_id,
        incomingBytes: verified.size,
        fileType: record.file_type,
      });
      if (!storageQuota.allowed) {
        try {
          const { deleteObject } = await import("@/lib/files/storage");
          await deleteObject(record.storage_path);
        } catch { /* best-effort */ }
        await createServiceClient().from("files").delete().eq("id", fileId);
        return NextResponse.json(
          { error: { code: "STORAGE_QUOTA_EXCEEDED", message: storageQuota.reason } },
          { status: 413 },
        );
      }
    }

    const privileged = createServiceClient();
    const { error: updateError } = await privileged
      .from("files")
      .update({
        stage: "ready",
        // الحجم الحقيقي من التخزين، مش من كلام المتصفح.
        file_size: verified.size,
        updated_at: new Date().toISOString(),
      })
      .eq("id", fileId);

    if (updateError) {
      console.error(`files/complete: فشل تحديث الحالة — ${updateError.message}`);
      return NextResponse.json(
        { error: { code: "UPDATE_FAILED", message: "الملف اترفع بس التسجيل متحدّثش. حاول تاني." } },
        { status: 502 },
      );
    }

    // 📚 دمج المكتبات + الفهرسة الموحّدة — الملف بيتسجّل كمان كـ material
    //    في مساحة العمل، **وصفحاته بتتفهرس** (documents + knowledge_base)
    //    بنفس خط المعالجة بتاع مساحة العمل — بدل ما مكتبة الملفات كانت
    //    بتضيّع الصفحات خالص. best-effort: فشله ما يفشّلش الرفع.
    let materialSynced = false;
    let syncedMaterial: ReturnType<typeof toMaterial> | null = null;
    let documentInfo: {
      id: string;
      title: string;
      file_type: string | null;
      status: string;
      page_count: number;
      unread_pages: number[];
    } | null = null;
    let pageIndexing: { documentId: string; pagesIndexed: number; error: string | null } | null = null;
    try {
      const { data: meta } = await privileged
        .from("files")
        .select("profile_id, original_name, file_type, file_size")
        .eq("id", fileId)
        .maybeSingle();
      const metaRow = meta as { profile_id?: string; original_name?: string; file_type?: string; file_size?: number } | null;
      if (metaRow?.profile_id && metaRow.original_name) {
        const { data: blobData } = await privileged.storage.from(FILE_BUCKET).download(record.storage_path);
        if (blobData) {
          const bytes = new Uint8Array(await blobData.arrayBuffer());
          const uploadFile = new File([bytes], metaRow.original_name);
          const kind = detectFileKind(metaRow.file_type ?? "", metaRow.original_name);
          let content: string | null = null;
          let extracted: Awaited<ReturnType<typeof extractDocument>> | null = null;
          if (kind) {
            // 🔭 سقوف الرؤية حسب باقة صاحب الملف (fail-open ⇒ افتراضيات free).
            let visionPrimaryMaxPages: number | undefined;
            let visionMaxPages: number | undefined;
            try {
              const { resolveServiceTier } = await import("@/lib/ai/service-registry");
              const tier = await resolveServiceTier(supabase, metaRow.profile_id);
              if (tier === "ultra") {
                visionPrimaryMaxPages = 32;
                visionMaxPages = 12;
              } else if (tier === "pro") {
                visionPrimaryMaxPages = 16;
                visionMaxPages = 8;
              }
            } catch { /* افتراضيات free */ }
            extracted = await extractDocument(uploadFile, {
              // نفس سقف سياسة الرفع (MAX_FILE_BYTES.pdf) — مش 50MB قديمة.
              maxFileBytes: MAX_FILE_BYTES.pdf,
              maxImageBytes: 1024 * 1024,
              maxTextChars: 200_000,
              ...(visionPrimaryMaxPages !== undefined ? { visionPrimaryMaxPages } : {}),
              ...(visionMaxPages !== undefined ? { visionMaxPages } : {}),
            });
            content = extracted.text;
          }
          const sync = await syncMaterialToWorkspace(privileged, {
            userId: metaRow.profile_id,
            title: metaRow.original_name,
            fileType: metaRow.file_type ?? null,
            fileSize: verified.size,
            content,
          });
          materialSynced = sync.ok;

          // 🔗 الفهرسة الموحّدة (نفس pipeline مساحة العمل) — نصوص/مستندات فقط.
          if (extracted && sync.ok) {
            try {
              const ingest = await ingestExtractedDocument(privileged, {
                userId: metaRow.profile_id,
                title: metaRow.original_name,
                fileType: metaRow.file_type ?? null,
                fileSize: verified.size,
                fileKind: extracted.kind,
                bytes,
                extracted,
                materialId: sync.id,
                // 🔗 P4b — رابط التخزين للرندرة البصرية للصفحات.
                storagePath: record.storage_path,
              });
              pageIndexing = {
                documentId: ingest.documentId,
                pagesIndexed: ingest.pagesIndexed,
                error: ingest.indexingError,
              };
              documentInfo = {
                id: ingest.documentId,
                title: metaRow.original_name,
                file_type: metaRow.file_type ?? null,
                status: ingest.status,
                page_count: ingest.pageCount,
                unread_pages: ingest.unreadPages,
              };

              // ⚡ الموجز التلقائي (المرحلة 1) — بعد الرد: ملخص + 3 أسئلة
              //    مفتاحية يلاقيهم الطالب على الكارت فورًا بلا أي نقرة.
              //    best-effort خلف `after()` — فشله ما يمسّش الرفع.
              const briefUserId = metaRow.profile_id;
              const briefMaterialId = sync.id;
              const briefDocumentId = ingest.documentId;
              const briefClient = privileged;
              after(async () => {
                await runAutoBrief(briefClient, {
                  userId: briefUserId,
                  materialId: briefMaterialId,
                  documentId: briefDocumentId,
                });
              });
            } catch (ingestErr) {
              console.warn("files/complete: page indexing failed (non-blocking):", ingestErr);
            }

            // مادة مساحة العمل بالشكل اللي الـ UI يفهمه (camelCase).
            if (sync.ok) {
              const { data: materialRow } = await privileged
                .from("materials")
                .select("id, title, file_type, file_size, content, summary, key_questions, note, created_at")
                .eq("id", sync.id)
                .maybeSingle();
              if (materialRow) syncedMaterial = toMaterial(materialRow as Parameters<typeof toMaterial>[0]);
            }
          }
        }
      }
    } catch (e) {
      console.warn("files/complete: material sync failed (non-blocking):", e);
    }

    trackFileUploaded(user.id);

    return NextResponse.json({
      ok: true,
      size: verified.size,
      materialSynced,
      material: syncedMaterial,
      document: documentInfo,
      pageIndexing,
    });
  } catch (error) {
    console.error("files/complete:", error);
    return NextResponse.json(
      { error: { code: "UNKNOWN", message: "حصل خطأ غير متوقع. حاول تاني." } },
      { status: 500 },
    );
  }
}

/** 📊 تتبع النمو — ملف اترفع وخلص (أول خطوة فعلية في الاستخدام). */
function trackFileUploaded(userId: string): void {
  void logGrowthEvent("file_uploaded", { userId });
}
