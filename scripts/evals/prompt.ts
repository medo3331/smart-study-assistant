import { assemblePromptV2 } from "../../lib/ai/prompt-architecture";
import { resolveDomainDirective } from "../../lib/ai/teaching-domains";
import type { EvalCase } from "./cases";

const EVAL_DATA_BLOCKS = [
  {
    label: "سياق المنصة (بيانات حساب الطالب)",
    content: [
      "- المادة: مادة غير محددة",
      "- الدرس: درس غير محدد",
      "- التقدم: 0/0 دروس مكتملة",
      "- أسلوب التعلّم: practical",
    ].join("\n"),
  },
  {
    label: "الذاكرة الدائمة عن الطالب",
    content: "لا توجد ذكريات مفيدة محفوظة بعد.",
  },
];

const CASUAL_EVAL_DIRECTIVE =
  "⚡ رسالة دردشة خفيفة (تحية/شكر/تأكيد) — رد قصير جدًا (سطر أو اتنين) باللهجة المصرية الدافئة، بدون أي قسم ملخصات وبدون أدوات وبدون بحث، ولو مناسب اسأله سؤال واحد محدد يساعده يبدأ.";

function latestMessage(tc: EvalCase): string {
  return tc.turns[tc.turns.length - 1] ?? "";
}

/**
 * نبني الـ system prompt بنفس تجميع السيرفر، من غير استيراد أي module
 * server-only حتى يشتغل سكربت Eval standalone عبر tsx:
 * - الدردشة الخفيفة: tools=none مثل مسار casualChat.
 * - بقية الحالات: tools=full عشان تعليمات save_memory والخصوصية والأدوات
 *   تكون موجودة فعلًا، مع نفس Zone 2 للذاكرة وسياق المنصة.
 */
export function buildEvalSystemPrompt(tc: EvalCase): string {
  const message = latestMessage(tc);

  if (tc.category === "casual") {
    return assemblePromptV2(
      {
        persona: {},
        tools: "none",
        extraInstructions: [CASUAL_EVAL_DIRECTIVE],
        dataBlocks: [],
        segmentationDirective: null,
        domainDirective: null,
      },
      { fallback: "direct_answer" },
    );
  }

  return assemblePromptV2(
    {
      persona: { subject: "مادة غير محددة", lesson: "درس غير محدد", mode: "explain" },
      tools: "full",
      diagram: true,
      dataBlocks: EVAL_DATA_BLOCKS,
      domainDirective: resolveDomainDirective({ message }),
    },
    { fallback: "teaching" },
  );
}
