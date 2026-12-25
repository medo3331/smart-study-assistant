/* ==========================================================================
   Workspace Source Context — bounded context builder (Batch 4D.1)
   ========================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";
import { retrieveMaterialContent } from "./material-retrieval";
import {
  LECTURE_CONTEXT_MAX_CHARS,
  retrieveSegments,
  segmentContext,
} from "./lecture-chat-context";
import type { TimedSegment } from "./lecture-intensive-prompts";
import {
  resolveWorkspaceSource,
  validateSourceOwnership,
  type ResolvedSource,
  type WorkspaceSourceResolution,
} from "./workspace-source-resolver";

export interface WorkspaceSourceContextOk {
  ok: true;
  source: ResolvedSource;
  context: string;
}

export interface WorkspaceSourceContextFail {
  ok: false;
  resolution: WorkspaceSourceResolution;
  message: string;
}

export type WorkspaceSourceContextResult = WorkspaceSourceContextOk | WorkspaceSourceContextFail;

const DEFAULT_MAX_CHARS = 8000;
/**
 * 📚 سقف سياق المحاضرات في الشات الموحد — نفس سقف شات المحاضرات المخصص
 *    (lecture-chat-context: 48k حرف). كان 8k وكان ده سبب إن المحاضرة الكبيرة
 *    المفتوحة في الشات ماكانتش بتتفهم — أول 8 آلاف حرف بس (≈ دقيقتين من
 *    محاضرة ساعتين) كانوا بيوصلوا للموديل. الاسترجاع الذكي بالكلمات المفتاحية
 *    (retrieveSegments) بيمدد الخدمة للمحاضرات الأطول من السقف كمان.
 */
const LECTURE_UNIFIED_MAX_CHARS = LECTURE_CONTEXT_MAX_CHARS;

/**
 * مقاطع مُوقّتة من transcript_data (نفس منطق extractSegments في
 * lecture-intensive — نسخة محلية لتفادي جرّ deps المزوّدين لهذه الوحدة
 * الخفيفة)؛ بلا مقاطع صالحة ⇒ مقطع زمني واحد من النص كله.
 */
function toTimedSegments(
  transcriptData: unknown,
  fallbackText: string,
): TimedSegment[] {
  const segments: TimedSegment[] = [];
  if (typeof transcriptData === "object" && transcriptData !== null) {
    const raw = (transcriptData as { segments?: unknown }).segments;
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item !== "object" || item === null) continue;
        const seg = item as { text?: unknown; start?: unknown; end?: unknown };
        if (typeof seg.text !== "string" || seg.text.trim() === "") continue;
        if (typeof seg.start !== "number" || !Number.isFinite(seg.start)) continue;
        segments.push({
          index: segments.length,
          start: seg.start,
          end: typeof seg.end === "number" && Number.isFinite(seg.end) ? seg.end : seg.start,
          text: seg.text.trim(),
        });
      }
    }
  }
  if (segments.length === 0 && fallbackText) {
    segments.push({ index: 0, start: 0, end: 0, text: fallbackText });
  }
  return segments;
}

export async function buildWorkspaceSourceContext(input: {
  supabase: SupabaseClient;
  userId: string;
  message: string;
  previousSourceId?: string | null;
  previousSourceFamily?: "lecture" | "material" | null;
  maxChars?: number;
  lectureId?: string | null;
  materialId?: string | null;
}): Promise<WorkspaceSourceContextResult> {
  const { supabase, userId, message } = input;
  const maxChars = input.maxChars ?? DEFAULT_MAX_CHARS;

  const resolution = await resolveWorkspaceSource({
    supabase,
    userId,
    message,
    previousSourceId: input.previousSourceId,
    previousSourceFamily: input.previousSourceFamily,
    lectureId: input.lectureId,
    materialId: input.materialId,
  });

  if (resolution.status !== "resolved" && resolution.status !== "empty_source") {
    return { ok: false, resolution, message: resolution.message ?? "Source not resolved." };
  }

  // empty_source has no source
  if (resolution.status === "empty_source") {
    return { ok: false, resolution, message: resolution.message ?? "Source has no usable content." };
  }

  const source = resolution.source;

  // revalidate ownership server-side
  const owned = await validateSourceOwnership(supabase, userId, source.family, source.id);
  if (!owned) {
    return {
      ok: false,
      resolution: { status: "not_found", candidates: [], message: "Source ownership could not be verified." },
      message: "Source ownership could not be verified.",
    };
  }

  if (source.family === "material") {
    const r = await retrieveMaterialContent(supabase, userId, source.id, maxChars);
    if (!r.ok) {
      return {
        ok: false,
        resolution: { status: "empty_source", source, message: r.message },
        message: r.message,
      };
    }
    // Clean NULL bytes (defensive)
    const cleaned = (r.material.content ?? "").replace(/\x00/g, "");
    return { ok: true, source, context: cleaned };
  }

  // lecture: read transcript with ownership filter — selection, not blind truncation.
  try {
    const { data, error } = await supabase
      .from("lectures")
      .select("transcript_text, transcript_data, transcript_reviewed_text")
      .eq("id", source.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) {
      return {
        ok: false,
        resolution: { status: "error", message: "Failed to load lecture content." },
        message: "Failed to load lecture content.",
      };
    }
    // ⚠️ النص المُراجَع مفضّل على الخام (نفس أولوية lecture chat).
    const raw =
      (data as { transcript_reviewed_text?: string | null }).transcript_reviewed_text ||
      (data as { transcript_text: string | null }).transcript_text ||
      "";
    // Clean NULL bytes (defensive)
    const text = String(raw).replace(/\x00/g, "").trim();
    if (!text) {
      return {
        ok: false,
        resolution: { status: "empty_source", source, message: "Lecture has no transcript." },
        message: "Lecture has no transcript.",
      };
    }
    // ✅ محاضرة أطول من السقف ⇒ نختار المقاطع الأقرب لسؤال الطالب
    //    (نفس منطق lecture-chat-context) بدل القص الأعمى من أول النص —
    //    اللي كان معناه إن الإجابة دايمًا من دقيقة صفر.
    //    السقف هنا 48k (نفس شات المحاضرات) — مش سقف الـ 8k العام للمواد.
    const lectureMax = Math.max(maxChars, LECTURE_UNIFIED_MAX_CHARS);
    if (text.length > lectureMax) {
      const segments = toTimedSegments(
        (data as { transcript_data?: unknown }).transcript_data,
        text,
      );
      if (segments.length > 1) {
        const selected = retrieveSegments(message, segments, lectureMax);
        return { ok: true, source, context: segmentContext(selected) };
      }
      return { ok: true, source, context: text.slice(0, lectureMax) };
    }
    return { ok: true, source, context: text };
  } catch (err) {
    console.error("[workspace-source-context] lecture fetch failed:", err);
    return {
      ok: false,
      resolution: { status: "empty_source", source, message: "Lecture content unavailable (NULL byte issue)." },
      message: "Lecture content unavailable.",
    };
  }
}
