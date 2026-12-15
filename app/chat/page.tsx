import type { Metadata } from "next";
import { UnifiedChat } from "@/components/unified-ai/UnifiedChat";
import { LowCreditsBanner } from "@/components/upsell/LowCreditsBanner";
import { ExhaustedGuard } from "@/components/upsell/ExhaustedGuard";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "مساعد Magic — Unified AI",
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

function first(params: SearchParams, key: string): string {
  const v = params[key];
  if (Array.isArray(v)) return v[0] ?? "";
  return v ?? "";
}

/**
 * المساعد الموحد الوحيد — يستقبل سياق الدرس من الداشبورد عبر query params
 * (?configId=&lessonDay=&subject=&lesson=&title=) ويمرره كـ hidden context.
 *
 * 📚 فتح مصدر من مساحة العمل: ?lectureId= أو ?fileId= — الشات بيتعرف على
 * المحاضرة/الملف من أول رسالة (شيب «مفتوح» + السياق بيتحقق ملكيته على السيرفر).
 */
export default async function ChatPage({
  searchParams,
}: {
  searchParams?: Promise<SearchParams>;
}) {
  const params = (await searchParams) ?? {};
  const configId = first(params, "configId");
  const conversationId = first(params, "conversation");
  const lessonDayRaw = first(params, "lessonDay");
  const lessonDay = lessonDayRaw && Number.isInteger(Number(lessonDayRaw)) ? Number(lessonDayRaw) : undefined;
  const subject = first(params, "subject");
  const lessonTopic = first(params, "lesson") || first(params, "topic");
  const title = first(params, "title");
  const content = first(params, "content");
  const q = first(params, "q");
  const lectureId = first(params, "lectureId");
  const fileId = first(params, "fileId");

  // 📚 عنوان المصدر المفتوح — RLS بيقصر القراءة على ملفات الطالب، وأي فشل صامت
  // (الشيب بيعرض اسم عام والسياق بيتحقق سيرفرًا في كل طلب على أي حال).
  let sourceTitle: string | undefined;
  const sourceId = lectureId || fileId;
  if (sourceId) {
    try {
      const supabase = await createClient();
      const table = lectureId ? "lectures" : "materials";
      const { data: row } = await supabase
        .from(table)
        .select(lectureId ? "title, original_filename" : "title")
        .eq("id", sourceId)
        .maybeSingle();
      if (row) {
        const t = lectureId
          ? (row as { title: string | null; original_filename: string | null }).title
            || (row as { original_filename: string | null }).original_filename
          : (row as { title: string | null }).title;
        if (t && t.trim()) sourceTitle = t.trim();
      }
    } catch { /* بدون عنوان — الشيب عام */ }
  }

  const initialContext: Record<string, unknown> = {};
  if (configId) initialContext.configId = configId;
  if (lessonDay !== undefined) initialContext.lessonDay = lessonDay;
  if (subject) initialContext.subject = subject;
  if (lessonTopic) initialContext.lesson = lessonTopic;

  const lesson =
    title || content || lessonTopic
      ? {
          title: title || lessonTopic || "",
          subject: subject || "",
          content: content || "",
          description: "",
        }
      : undefined;

  const hasContext = Object.keys(initialContext).length > 0;
  return (
    <>
      <LowCreditsBanner />
      <ExhaustedGuard />
      <UnifiedChat
        initialContext={hasContext ? initialContext : undefined}
        lesson={lesson}
        initialConversationId={conversationId || undefined}
        initialDraft={q ? q.slice(0, 500) : undefined}
        initialSourceId={sourceId || undefined}
        initialSourceFamily={lectureId ? "lecture" : fileId ? "material" : undefined}
        initialSourceTitle={sourceTitle}
      />
    </>
  );
}
