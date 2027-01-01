import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { isSensitiveMemoryValue } from "@/lib/magic/memory";
import {
  LEARNING_MEMORY_KINDS,
  normalizeLearningMemoryValue,
} from "@/lib/ai/learning-memory";

/**
 * 🔒 أنواع الذاكرة المسموحة — نفس قائمة CHECK في Phase 2 migration.
 * أي نوع خارج القائمة يُرفض قبل أي كتابة.
 */
const MEMORY_KINDS = new Set<string>([
  ...LEARNING_MEMORY_KINDS,
  "activity", "viewed_lecture", "viewed_file", "completed_task", "game_played",
]);

/** تنظيف موحّد للقيمة الجديدة قبل الحفظ. */
function normalizeMemoryValue(value: string): string {
  return normalizeLearningMemoryValue(value) ?? "";
}

/** Reference values identify existing rows and may be one character long. */
function normalizeMemoryReference(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 300);
}

export async function GET() {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const { data, error } = await supabase
    .from("ai_memories")
    .select("user_id, kind, value, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: { message: "تعذر تحميل الذاكرة." } }, { status: 500 });
  }

  const memories = (data ?? []).filter(
    (row: { value?: unknown }) => typeof row.value === "string" && normalizeLearningMemoryValue(row.value) !== null,
  );
  return NextResponse.json({ memories });
}

export async function DELETE(req: Request) {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const body = await req.json().catch(() => null);
  const kind = typeof body?.kind === "string" ? body.kind : "";
  const value = normalizeMemoryReference(typeof body?.value === "string" ? body.value : "");
  if (!MEMORY_KINDS.has(kind) || !value) {
    return NextResponse.json({ error: { message: "kind أو value غير صالح." } }, { status: 400 });
  }

  const { error } = await supabase
    .from("ai_memories")
    .delete()
    .eq("user_id", user.id)
    .eq("kind", kind)
    .eq("value", value);

  if (error) {
    return NextResponse.json({ error: { message: "تعذر حذف الذاكرة." } }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}

export async function PATCH(req: Request) {
  const { user, supabase, response } = await requireUser("message");
  if (response) return response;

  const body = await req.json().catch(() => null);
  const kind = typeof body?.kind === "string" ? body.kind : "";
  const oldValue = normalizeMemoryReference(typeof body?.oldValue === "string" ? body.oldValue : "");
  const newValue = normalizeMemoryValue(typeof body?.newValue === "string" ? body.newValue : "");
  if (!MEMORY_KINDS.has(kind) || !oldValue || !newValue || isSensitiveMemoryValue(newValue)) {
    return NextResponse.json(
      { error: { message: "kind, oldValue, newValue مطلوبة وصالحة." } },
      { status: 400 }
    );
  }

  const { error: deleteError } = await supabase
    .from("ai_memories")
    .delete()
    .eq("user_id", user.id)
    .eq("kind", kind)
    .eq("value", oldValue);

  if (deleteError) {
    return NextResponse.json({ error: { message: "تعذر تعديل الذاكرة." } }, { status: 500 });
  }

  const { error: insertError } = await supabase
    .from("ai_memories")
    .insert({ user_id: user.id, kind, value: newValue, updated_at: new Date().toISOString() });

  if (insertError) {
    return NextResponse.json({ error: { message: "تعذر حفظ التعديل." } }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}