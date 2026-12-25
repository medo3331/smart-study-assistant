// lib/magic/mood.ts
//
// 🎭 مزاج ماجيك — شخصية المرشد المرحة اللي بتذاكر مع الطالب.
//
// مبسوط لما يخلّص مرحلة، متحمس وهو ماشي صح، وقلق (بلطف) لما يتأخر.
// الرسائل كلها من بيانات حقيقية — مفيش تشجيع فارغ ولا وعود درجات.
//
// Pure بدون AI ولا DB — صفر كريدت وقابل للاختبار مباشرة.

export type MagicMoodKind = "hyped" | "happy" | "worried" | "sad" | "exam_eve";

export interface MagicMood {
  kind: MagicMoodKind;
  emoji: string;
  /** رسالة ماجيك بصوته — جملة واحدة قصيرة. */
  message: string;
}

export interface MagicMoodInput {
  /** فاضل كام يوم على أقرب امتحان (0 = النهاردة). */
  daysLeft: number | null;
  /** إيه اللي الطالب عمل النهاردة — خلّص درس اليوم؟ */
  completedToday: number;
  /** كام يوم متأخر عن خطته (أيام فاتت وما اتعملتش). */
  overdueDays: number;
  /** دقايق المذاكرة الفعلية آخر ٧ أيام. */
  minutesThisWeek: number;
  /** نسبة إنجاز الرحلة الكلية 0..100. */
  progressPct: number;
}

/**
 * مزاج ماجيك الحالي — الأولوية:
 *   امتحان قريب جدًا ← خلّص النهاردة ← متأخر ← ساكت أسبوع ← ماشي صح.
 */
export function magicMood(input: MagicMoodInput): MagicMood {
  const { daysLeft, completedToday, overdueDays, minutesThisWeek, progressPct } = input;

  // 🌙 وضع ليلة الامتحان — ماجيك بيركّز معاه.
  if (daysLeft !== null && daysLeft <= 2) {
    if (completedToday > 0) {
      return {
        kind: "exam_eve",
        emoji: "🌙",
        message: "ياما أنا مبسوط! 🔥 خلّصت درس النهاردة وأنت في آخر تلات أيام — دي أصعب حاجة تحصل. زتونة ليلة الامتحان مستنيك، وادخل اللجنة وأنت واثق.",
      };
    }
    return {
      kind: "exam_eve",
      emoji: "🌙",
      message: "الامتحان بكره أو بعده 😳 — تعالى نعمل حاجة واحدة بس النهاردة: زتونة أهم محاضرة، أو محاكاة سريعة. حاجة واحدة أحسن من مفيش.",
    };
  }

  // 🎉 خلّص درس النهاردة — ماجيك بيفرح بجد.
  if (completedToday > 0) {
    return {
      kind: "hyped",
      emoji: "🎉",
      message: `براااافو! 🔥 خلّصت ${completedToday > 1 ? `${completedToday} دروس` : "درس"} النهاردة — أنا لسه بصرخ من الفرحة. الإنجاز ${progressPct}% ومانا واثق إنك بتلحق. كمّل كده!`,
    };
  }

  // 😟 متأخر عن الخطة — قلق بلطف مش لوم.
  if (overdueDays > 0) {
    return {
      kind: "worried",
      emoji: "😟",
      message: `يا صاحبي.. بقالنا ${overdueDays > 1 ? `${overdueDays} أيام` : "يوم"} على نفس الدرس وأنا مش مبسوط خالص 😔 — بس مفيش لوم، في تعويض: هنجيب مهمة النهاردة أخف ونكمل مع بعض. اضغط "ابدأ" وأنا معاك.`,
    };
  }

  // 🥺 أسبوع من غير مذاكرة — ماجيك حزين بجد.
  if (minutesThisWeek === 0) {
    return {
      kind: "sad",
      emoji: "🥺",
      message: "أسبوع كامل من غير مذاكرة وأنا زعلان عليك مش عليا 😔 — الدروس بتتراكم والوقت بيجري. نبدأ بحاجة صغيرة؟ ٣٠ دقيقة محاضرة واحدة النهاردة، وأعدك أفرح معاك.",
    };
  }

  // 😌 ماشي صح — تشجيع هادي.
  return {
    kind: "happy",
    emoji: "😄",
    message: `إحنا ماشين كويس! الإنجاز ${progressPct}% ومذاكرتك منتظمة — أنا مرتاح عليك. كمّل بنفس الإيقاع والامتحان هيلاقيك جاهز 💪`,
  };
}
