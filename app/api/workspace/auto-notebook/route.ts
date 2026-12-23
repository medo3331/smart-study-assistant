import { NextResponse } from "next/server";
import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { guardAiAccessAndReserve, refundAiCreditIfNeeded } from "@/lib/ai/ai-credit-guard";
import { getCreditCost } from "@/lib/ai/credit-pricing";
import { aiRouter, extractJson } from "@/lib/ai/router";
import { refreshModelStateCache } from "@/lib/ai/model-state";
import { resolveUsageRequestContext } from "@/lib/ai/usage-context";
import { recordAiOperation } from "@/lib/ai/operations";

/**
 * /api/workspace/auto-notebook — تسمية الدفاتر أوتوماتيك من محتوى الملفات.
 *
 * الطالب مش مضطر يكتب اسم الدفتر: السيرفر بياخد أسماء الملفات + عينة من
 * محتواها، والموديل بيستنتج **اسم المادة/الدفتر** لكل ملف، وبعدين بننشئ
 * workspace_subjects لو مش موجود ونربط الملفات بيها. النداء AI **واحد**
 * لكل الدفعة (كريدت واحد)، والنتايج بتترجّع للعميل عشان يعيد التحميل.
 */

const SAMPLE_CHARS = 1500;
const MAX_FILES_PER_CALL = 30;

export async function POST(req: Request) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`workspace:auto-notebook:${user.id}`, 10, 60_000, "message");
  if (limited) return limited;

  const body = (await req.json().catch(() => null)) as { materialIds?: unknown } | null;
  const materialIds = Array.isArray(body?.materialIds)
    ? (body.materialIds as unknown[]).filter((x): x is string => typeof x === "string").slice(0, MAX_FILES_PER_CALL)
    : [];
  if (materialIds.length === 0) {
    return NextResponse.json({ error: { message: "مفيش ملفات للتصنيف." } }, { status: 400 });
  }

  await refreshModelStateCache();

  const { data: materials, error: fetchError } = await supabase
    .from("materials")
    .select("id, title, content")
    .eq("user_id", user.id)
    .in("id", materialIds);
  if (fetchError || !materials || materials.length === 0) {
    return NextResponse.json({ error: { message: "الملفات مش موجودة." } }, { status: 404 });
  }

  const usage = resolveUsageRequestContext(req, user.id);
  const guard = await guardAiAccessAndReserve(supabase, user.id, "chat", {
    isAnonymous: Boolean(user.is_anonymous),
    cost: getCreditCost("chat"),
  });
  if (!guard.ok) return guard.response;

  try {
    const list = materials.map((m: { id: string; title: string; content: string | null }) => ({
      id: m.id,
      title: m.title,
      sample: (m.content ?? "").slice(0, SAMPLE_CHARS),
    }));
    const completion = await aiRouter.completeChat("chat", {
      messages: [
        {
          role: "system",
          content:
            "أنت مساعد تنظيم مصادر طالب. لكل ملف في القائمة استنتج **اسم المادة/الدفتر** من عنوانه ومحتواه: " +
            "اسم قصير واضح (٢–٤ كلمات كحد أقصى) بالعربية أو الإنجليزية حسب لغة المحتوى، من غير علامات ترقيم زايدة. " +
            "ملفات لنفس الموضوع تاخد **نفس الاسم** عشان تتجمع في دفتر واحد. " +
            "رد **JSON فقط** بالشكل: [{\"id\":\"<id الملف>\",\"name\":\"<اسم الدفتر>\"}] — من غير أي نص تاني.",
        },
        { role: "user", content: JSON.stringify(list) },
      ],
      temperature: 0.2,
      usage,
    });

    type NameRow = { id?: unknown; name?: unknown };
    let parsed: NameRow[] | null = null;
    try {
      const value: unknown = extractJson(completion.content);
      if (Array.isArray(value)) parsed = value as NameRow[];
    } catch { /* parse فشل ⇒ نرجع للأسماء الافتراضية */ }

    const nameById = new Map<string, string>();
    for (const row of parsed ?? []) {
      if (typeof row?.id === "string" && typeof row?.name === "string" && row.name.trim()) {
        nameById.set(row.id, row.name.trim().slice(0, 80));
      }
    }

    const results: { materialId: string; notebookId: string; notebookName: string }[] = [];
    for (const m of materials) {
      /* fallback: اسم الملف من غير امتداد لو الموديل ماردش باسم */
      const fallbackName = (m.title ?? "مادة").replace(/\.[a-z0-9]+$/i, "").trim().slice(0, 80) || "مادة";
      const name = nameById.get(m.id) ?? fallbackName;

      const { data: existing } = await supabase
        .from("workspace_subjects")
        .select("id, name")
        .eq("user_id", user.id)
        .eq("name", name)
        .maybeSingle();
      let notebookId = existing?.id as string | undefined;
      if (!notebookId) {
        const { data: created, error: insErr } = await supabase
          .from("workspace_subjects")
          .insert({ user_id: user.id, name })
          .select("id")
          .single();
        if (insErr || !created) continue;
        notebookId = created.id as string;
      }
      const { error: upErr } = await supabase
        .from("materials")
        .update({ subject_id: notebookId })
        .eq("id", m.id)
        .eq("user_id", user.id);
      if (!upErr && notebookId) results.push({ materialId: m.id, notebookId, notebookName: name });
    }

    await recordAiOperation(supabase, {
      userId: user.id,
      provider: completion.provider,
      model: completion.model,
      taskType: "chat",
      status: "completed",
      contentLength: completion.content.length,
    }).catch(() => {});

    return NextResponse.json({ results });
  } catch (error) {
    await refundAiCreditIfNeeded(supabase, user.id, guard.refId).catch(() => {});
    console.error("auto-notebook failed:", error);
    return NextResponse.json({ error: { message: "تعذر تصنيف الملفات أوتوماتيك." } }, { status: 502 });
  }
}
