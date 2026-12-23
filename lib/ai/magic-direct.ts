/**
 * ⚡ Magic Direct Answers — إجابات فورية للأسئلة اللي محتاجة بيانات الطالب.
 *
 * الفكرة: مش كل سؤال لازم يمر على LLM. الرصيد/المواد/الذاكرة بيانات سيرفر
 * موثوقة، فبنرجعها مباشرة من الداتابيز في Egyptian Arabic طبيعي.
 * العميل مش بيبعت أي بيانات حساسة، والسيرفر بيقري ملكية المستخدم فقط.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getDetailedAIContext } from "@/lib/education/context";
import { getChatUsageStatus } from "@/lib/ai/chat-usage";
import { isSensitiveMemoryValue } from "@/lib/magic/memory";

export type MagicDirectKind = "balance" | "subjects" | "memory";

export interface MagicDirectResult {
  ok: true;
  answer: string;
  direct: MagicDirectKind;
  metadata?: { balance?: number; subjects?: string[]; memories?: number };
}

const BALANCE_RE = /(رصيد|رصيدي|balance|credits?\b|كريدت بتاعي|كريدتي)/i;
const CREDITS_RE = /كريدت/i;
const CREDITS_AMOUNT_RE = /(كام|كم|عندي|بتاعي|باقي)/i;
const SUBJECTS_RE = /(المواد|موادي|subjects?|materials?)/i;
const SUBJECTS_WANT_RE = /(عندي|موجوده|موجودة|متاحه|متاحة|شوف|اعرض|ليست)/i;
const MEMORY_RE = /(الذاكرة|ذاكرتي|memory|فاكر عني|معرف عني)/i;

export function detectMagicDirectQuery(prompt: string): MagicDirectKind | null {
  const text = (prompt || "").trim();
  if (!text || text.length > 180) return null;
  if (BALANCE_RE.test(text) || (CREDITS_RE.test(text) && CREDITS_AMOUNT_RE.test(text))) return "balance";
  if (MEMORY_RE.test(text)) return "memory";
  if (SUBJECTS_RE.test(text) && SUBJECTS_WANT_RE.test(text)) return "subjects";
  return null;
}

function formatBalanceAnswer(balance: number, rollingRemaining?: number): string {
  const base = `رصيدك الحالي ${balance} كريدت ⚡`;
  return rollingRemaining !== undefined
    ? `${base} — ومتاح في نافذة الرسايل ${rollingRemaining} رسالة.` 
    : base;
}

function formatSubjectsAnswer(subjects: string[]): string {
  if (subjects.length === 0) {
    return "مفيش مواد مسجلة في بروفايلك لسه 📚 ضف موادك من صفحة Onboarding وهنبدأ معاك على أساسها.";
  }
  return `موادك المسجلة📚:\n${subjects.map((s) => `• ${s}`).join("\n")}`;
}

function formatMemoryAnswer(
  memories: Array<{ kind: string; value: string }>,
  context: Awaited<ReturnType<typeof getDetailedAIContext>>,
): string {
  const lines: string[] = ["بص على اللي فاكراه عنك 🧠"];
  for (const m of memories.slice(0, 8)) lines.push(`• ${m.value}`);
  if (context.subjects.length > 0) lines.push(`• المواد: ${context.subjects.join("، ")}`);
  if (context.goals.length > 0) lines.push(`• هدفك: ${context.goals.join(" و")}`);
  if (lines.length === 1) {
    return "لسه ذاكرتي فاضية 🧠 احكِ لي هدفك أو المادة اللي بتذاكرها وأنا أحفظه وأستخدمها معك.";
  }
  return lines.join("\n");
}

export async function handleMagicDirectQuery(input: {
  prompt: string;
  supabase: SupabaseClient;
  userId: string;
}): Promise<MagicDirectResult | null> {
  const kind = detectMagicDirectQuery(input.prompt);
  if (!kind) return null;
  const { supabase, userId } = input;

  try {
    if (kind === "balance") {
      const [{ data: ledger }, usage] = await Promise.all([
        supabase.from("ai_credit_ledger").select("delta").eq("user_id", userId),
        getChatUsageStatus(supabase, userId).catch(() => null),
      ]);
      const balance = (ledger ?? []).reduce(
        (sum, row: { delta?: number | string | null }) => sum + Number(row.delta ?? 0),
        0,
      );
      const remaining = usage?.rolling?.remaining;
      return {
        ok: true,
        answer: formatBalanceAnswer(balance, typeof remaining === "number" ? remaining : undefined),
        direct: kind,
        metadata: { balance },
      };
    }

    if (kind === "subjects") {
      const context = await getDetailedAIContext(userId);
      return {
        ok: true,
        answer: formatSubjectsAnswer(context.subjects),
        direct: kind,
        metadata: { subjects: context.subjects },
      };
    }

    const [{ data: memories }, context] = await Promise.all([
      supabase
        .from("ai_memories")
        .select("kind, value, updated_at")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(20),
      getDetailedAIContext(userId),
    ]);
    const rows = ((memories ?? []) as Array<{ kind: string; value: string }>).filter(
      (row) =>
      typeof row.value === "string" &&
      row.value.trim().length > 0 &&
      !isSensitiveMemoryValue(row.value),
    );
    return {
      ok: true,
      answer: formatMemoryAnswer(rows, context),
      direct: kind,
      metadata: { memories: rows.length },
    };
  } catch (error) {
    console.warn("[magic-direct] failed:", error instanceof Error ? error.message : error);
    // fail-open: لو الداتابيز مش متاحة، نسيب الطلب يكمل المسار العادي.
    return null;
  }
}
