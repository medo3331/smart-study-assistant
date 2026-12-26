import { runAiTask } from "./tasks/runner";
import type { AiTaskInput, AiTaskResult } from "./tasks/types";

/**
 * مراجعة التفريغ بعد ASR عبر الراوتر المركزي.
 *
 * المهمة الخاصة `transcript_review` بتجرّب Nemotron أولًا، ثم beam وglyph
 * عند الأعطال المؤقتة. لو فشلت المهمة كاملة، بنرجع للراوتر الحالي `chat`.
 * الراوت هو اللي بيقرر آخر fallback: النص الأصلي عند فشل الاتنين.
 */
export async function runTranscriptReviewTask(input: AiTaskInput): Promise<AiTaskResult> {
  try {
    return await runAiTask("transcript_review", input);
  } catch (error) {
    console.warn(
      "transcript-review: dedicated task failed; falling back to chat router",
      error instanceof Error ? error.message : error,
    );
    return runAiTask("chat", input);
  }
}
