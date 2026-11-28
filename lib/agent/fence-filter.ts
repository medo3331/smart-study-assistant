// lib/agent/fence-filter.ts
//
// ⚡ فلتر إخفاء الأسوار أثناء البث (streaming) — pure stateful.
//
// لما Magic بيبعت رده كدلتا لحظة بلحظة، كتل ```magic-action و```mermaid
// لازم ما تظهرش كنص خام للطالب أثناء وصولها. الفلتر ده بيستقبل كل دلتا
// ويرجّع الجزء اللي يعرض بس — كل حاجة من أول ``` لحد إغلاقه بتتخفى.
//
// 🔑 **tail صغير (3 حروف):** السور ممكن ينقسم بين chunkين («``» + «`»)،
//    فبنمسك آخر 3 حروف في البافر بدل ما نبعتهم فورًا — لو طلعوا بداية
//    سور بنخفيهم، ولو مش سور بيتبعتوا مع الدفعة الجاية. النص النهائي
//    الكامل بيجي في حدث done فمافيش خطر فقدان آخر 3 حروف في العرض.

const FENCE = "```";
/** طول الذيل الممسوك — أطول من نص الفينس نفسه (` `` `) بواحد. */
const TAIL = FENCE.length - 1;

/**
 * يرجّع دالة تراكمية: كل دلتا تدخل، يرجّع الجزء المرئي منها فقط.
 * الحالة الداخلية (السور المفتوح + الذيل الممسوك) عايزة واحدة لكل بث.
 */
export function createStreamFenceFilter(): (delta: string) => string {
  let buffer = "";
  let insideFence = false;

  return (delta: string): string => {
    buffer += delta;
    let visible = "";

    while (buffer.length > 0) {
      if (insideFence) {
        const end = buffer.indexOf(FENCE);
        if (end === -1) {
          // لسه جوه السور — نمسك الذيل احتياطًا وكل اللي قبله مخفي.
          if (buffer.length > TAIL) buffer = buffer.slice(buffer.length - TAIL);
          return visible;
        }
        buffer = buffer.slice(end + FENCE.length);
        insideFence = false;
      } else {
        const start = buffer.indexOf(FENCE);
        if (start === -1) {
          if (buffer.length > TAIL) {
            visible += buffer.slice(0, buffer.length - TAIL);
            buffer = buffer.slice(buffer.length - TAIL);
          }
          return visible;
        }
        visible += buffer.slice(0, start);
        buffer = buffer.slice(start + FENCE.length);
        insideFence = true;
      }
    }
    return visible;
  };
}
