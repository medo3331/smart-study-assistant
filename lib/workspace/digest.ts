import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Lightweight workspace metadata digest (~150-300 tokens).
 * NO file content. Only names, counts, dates.
 * Injected into system prompt on every message.
 */
export async function getWorkspaceDigest(
  supabase: SupabaseClient,
  userId: string
): Promise<string | null> {
  // 3 parallel lightweight queries (indexed on user_id)
  const [materialsRes, lecturesRes, chatsRes, subjectsRes] = await Promise.all([
    supabase
      .from("materials")
      .select("id, title, file_type, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(3),
    supabase
      .from("lectures")
      .select("id, title, original_filename, status, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(3),
    supabase
      .from("chat_conversations")
      .select("id, title, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(3),
    supabase
      .from("study_configs")
      .select("subject")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const materials = materialsRes.data ?? [];
  const lectures = lecturesRes.data ?? [];
  const chats = chatsRes.data ?? [];

  // Empty workspace → no digest needed
  if (materials.length === 0 && lectures.length === 0) {
    return null;
  }

  // Exact counts (fast head:true queries)
  const [materialsCount, lecturesCount, chatsCount] = await Promise.all([
    supabase.from("materials").select("*", { count: "exact", head: true }).eq("user_id", userId),
    supabase.from("lectures").select("*", { count: "exact", head: true }).eq("user_id", userId),
    supabase.from("chat_conversations").select("*", { count: "exact", head: true }).eq("user_id", userId),
  ]);

  const lines: string[] = ["=== مساحة عمل الطالب (بيانات وصفية فقط) ==="];

  if (materials.length > 0) {
    const titles = materials.map(m =>
      `"${truncate(m.title, 60)}" (${m.file_type ?? "file"}، ${formatDate(m.created_at)})`
    );
    lines.push(`- الملفات: ${materialsCount.count ?? materials.length} | آخرها: ${titles.join(" · ")}`);
  } else {
    lines.push(`- الملفات: 0`);
  }

  if (lectures.length > 0) {
    const titles = lectures.map(l =>
      `"${truncate(l.title ?? l.original_filename ?? "بدون عنوان", 60)}" (${l.status}، ${formatDate(l.created_at)})`
    );
    lines.push(`- المحاضرات: ${lecturesCount.count ?? lectures.length} | آخرها: ${titles.join(" · ")}`);
  } else {
    lines.push(`- المحاضرات: 0`);
  }

  const subjects = (subjectsRes.data ?? [])
    .map((r: { subject: string | null }) => (r.subject ?? "").trim())
    .filter(Boolean);
  const uniqueSubjects = Array.from(new Set(subjects));
  if (uniqueSubjects.length > 0) {
    lines.push(`- المواد المسجلة: ${uniqueSubjects.map((s) => `"${truncate(s, 40)}"`).join(" · ")}`);
  } else {
    lines.push(`- المواد المسجلة: 0`);
  }

  lines.push(`- المحادثات: ${chatsCount.count ?? chats.length}${chats[0]?.title ? ` | آخرها: "${truncate(chats[0].title, 60)}"` : ""}`);

  lines.push("");
  lines.push("=== تعليمات ===");
  lines.push("- لا تفترض محتوى أي مصدر. الأسماء فقط.");
  // ⚠️ ممنوع أي إشارة «استخدم أداة» — الـ provider مش مسجّل أدوات،
  // والموديل بتخيّل تدعية فيرفضها Groq (42 → 400 → 502).
  lines.push("- لا تستدعِ أي أدوات. اكتب الإجابة نصًا فقط.");
  lines.push("- لو الطالب طلب محتوى ولم يُرفق مصدر، اطلب منه تحديد المصدر بدل التخمين.");
  // ⚠️ عبارة «مش لاقي» تُستخدم فقط عند طلب صريح عن ملفاته — وإلا بتتحول
  // أسئلة المعلومات العامة لإجابات رفض خاطئة.
  lines.push("- استخدم «مش لاقي في محاضراتك/ملفاتك» فقط لو سأل صراحةً عن ملفاته.");

  return lines.join("\n");
}

function truncate(s: string | null | undefined, max: number): string {
  if (!s) return "";
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function formatDate(iso: string): string {
  return new Date(iso).toISOString().split("T")[0];
}