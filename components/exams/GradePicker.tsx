"use client";

/* ============================================================================
   🎯 GradePicker — تحديد الدرجة المستهدفة بشكل جذاب وسهل
   ----------------------------------------------------------------------------
   بدل حقول نصية: كارت كبير بيعرض الدرجة الحالية + سلايدر ٠–١٠٠ +
   اختصارات سريعة. الطالب بيسحب أو يدوس — والدرجة بتتحفظ فورًا.
   ========================================================================== */

const QUICK_CHOICES = ["70%+", "85%+", "95%+", "مادام أنا ناجح 🙏"] as const;

export function GradePicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const numeric = Math.min(
    100,
    Math.max(0, Number.parseInt(value.replace(/[^0-9]/g, ""), 10) || 0)
  );

  return (
    <div className="space-y-4">
      {/* الكارت الكبير — الدرجة الحالية قدام الطالب دايمًا */}
      <div className="rounded-3xl border border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 to-teal-500/5 p-5 text-center">
        <p className="text-xs font-semibold opacity-60">درجتك المستهدفة</p>
        <p className="mt-1 text-5xl font-black tracking-tight text-emerald-600 dark:text-emerald-400">
          {value || "—"}
        </p>
        <p className="mt-1 text-[11px] opacity-60">اسحب السلايدر أو اختار سريع — تقدر تعدّله في أي وقت</p>
      </div>

      {/* السلايدر */}
      <div className="px-1">
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={numeric}
          onChange={(e) => onChange(`${e.target.value}%`)}
          aria-label="سلايدر الدرجة المستهدفة"
          className="h-2 w-full cursor-pointer appearance-none rounded-full bg-emerald-500/20 accent-emerald-500"
        />
        <div className="mt-1 flex justify-between text-[10px] font-semibold opacity-50">
          <span>٠</span>
          <span>٥٠</span>
          <span>١٠٠</span>
        </div>
      </div>

      {/* اختصارات سريعة */}
      <div className="flex flex-wrap justify-center gap-2">
        {QUICK_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            onClick={() => onChange(choice)}
            className={`rounded-full border px-4 py-2 text-sm font-bold transition ${
              value === choice
                ? "border-emerald-500 bg-emerald-500/15 text-emerald-700 shadow-sm dark:text-emerald-300"
                : "opacity-80 hover:border-emerald-500/50 hover:bg-black/5 dark:hover:bg-white/10"
            }`}
          >
            {choice}
          </button>
        ))}
      </div>
    </div>
  );
}
