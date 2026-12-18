import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-guard";
import { estimateMediaOperation, type MediaOperation } from "@/lib/usage-estimate";

/**
 * /api/ai/estimate — تقييم تكلفة أي عملية BEFORE ما تتعمل (من غير حجز كريدت).
 * أي راوت/واجهة تقدر تسأل هنا وتعرض التكلفة على الطالب وتطلب تأكيده.
 *
 * Body: { operation: "stt"|"tts"|"ocr"|"chat", bytes?, chars?, seconds? }
 */
export async function POST(req: Request) {
  const { response: authError } = await requireUser("message");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as {
    operation?: unknown;
    bytes?: unknown;
    chars?: unknown;
    seconds?: unknown;
  } | null;
  const operation = body?.operation as MediaOperation | undefined;
  if (!operation || !["stt", "tts", "ocr", "chat"].includes(operation)) {
    return NextResponse.json({ error: { message: "عملية غير معروفة." } }, { status: 400 });
  }

  const estimate = estimateMediaOperation({
    operation,
    bytes: typeof body?.bytes === "number" ? body.bytes : undefined,
    chars: typeof body?.chars === "number" ? body.chars : undefined,
    seconds: typeof body?.seconds === "number" ? body.seconds : undefined,
  });

  return NextResponse.json(estimate, { headers: { "Cache-Control": "no-store" } });
}
