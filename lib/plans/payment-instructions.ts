/**
 * بيانات التحويل اليدوي (إنستا باي / فودافون كاش) — الأنواع والبناء النقي.
 * القراءة من القاعدة في `payment-instructions-server.ts` (server-only).
 *
 * الملف ده **بلا server-only** عن قصد: مكوّنات الكلاينت (TransferDetails)
 * بتستورد منه النوع بس، وserver-only في ملف بيتستورد من الكلاينت بيكسر
 * البيلد.
 *
 * ⚠️ **مفيش رقم واحد مكتوب في المستودع.** الريبو عام، وأرقام المحفظة
 * الشخصية فيه هدف سحب مباشر. القيم بتتقرأ بالترتيب:
 *   1) جدول `app_settings` (يعدّلها المالك من لوحة التحكم بدون نشر)
 *   2) متغيّرات البيئة `BILLING_*` (لو حبّ يحطها في Vercel)
 *   3) فاضي — والواجهة بتقول «هتظهر هنا بعد ما الإدارة تضيفها» بدل ما
 *      تخترع رقمًا أو تعرض مكان فاضي بلا تفسير.
 *
 * أسماء المفاتيح في `PAYMENT_SETTING_KEYS` / `PAYMENT_ENV_KEYS`، ونفس
 * الأسماء موجودة في `.env.example` عشان ما تتنسيش.
 *
 * ⚠️ القيمة اللي بتتقرأ من `app_settings` عامة (السياسة `app_settings_read_all`
 * في db/app-settings-billing.sql) — وده مقصود: رقم التحويل لازم المشتري
 * يشوفه عشان يحوّل. اللي ممنوع إنه يبقى مكتوب في الكود.
 */

export type TransferMethodId = "instapay" | "vodafone_cash";

export type TransferMethod = {
  id: TransferMethodId;
  label: string;
  /** الرقم/المعرّف اللي بيتبعت عليه الفلوس — null معناها «لسه مش متظبط». */
  value: string | null;
};

export type PaymentInstructions = {
  methods: TransferMethod[];
  /** تعليمات حرة (اسم صاحب المحفظة، ملاحظة التحويل…) — null لو مفيش. */
  note: string | null;
  /** true لو فيه طريقة واحدة على الأقل عندها وجهة فعلية. */
  hasDestination: boolean;
};

/** مفاتيح `app_settings` — دي اللي المالك بيعدّلها من غير نشر. */
export const PAYMENT_SETTING_KEYS = {
  instapay: "billing_instapay_handle",
  vodafoneCash: "billing_vodafone_cash_number",
  note: "billing_transfer_note",
  /** مفتاح قديم بنص حر — بيتقرأ كملاحظة لو المفاتيح المنفصلة فاضية. */
  legacy: "billing_payment_instructions",
} as const;

/** متغيّرات بيئة بديلة (server-only — مفيش NEXT_PUBLIC هنا عن قصد). */
export const PAYMENT_ENV_KEYS = {
  instapay: "BILLING_INSTAPAY_HANDLE",
  vodafoneCash: "BILLING_VODAFONE_CASH_NUMBER",
  note: "BILLING_TRANSFER_NOTE",
} as const;

const MAX_VALUE_LEN = 120;
const MAX_NOTE_LEN = 400;

/** تنظيف: شيل محارف التحكم والمسافات الزايدة، وحد أقصى للطول. */
function clean(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const stripped = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return null;
  return stripped.slice(0, maxLength);
}

/**
 * بناء التعليمات من قيم جاهزة — نقي وقابل للاختبار.
 * الأولوية: إعدادات القاعدة، وبعدها البيئة، وبعدها فاضي.
 */
export function buildPaymentInstructions(input: {
  settings?: Record<string, string | undefined> | null;
  env?: Record<string, string | undefined> | null;
}): PaymentInstructions {
  const settings = input.settings ?? {};
  const env = input.env ?? {};

  const pick = (settingKey: string, envKey: string): string | null =>
    clean(settings[settingKey], MAX_VALUE_LEN) ?? clean(env[envKey], MAX_VALUE_LEN);

  const methods: TransferMethod[] = [
    { id: "instapay", label: "إنستا باي", value: pick(PAYMENT_SETTING_KEYS.instapay, PAYMENT_ENV_KEYS.instapay) },
    {
      id: "vodafone_cash",
      label: "فودافون كاش",
      value: pick(PAYMENT_SETTING_KEYS.vodafoneCash, PAYMENT_ENV_KEYS.vodafoneCash),
    },
  ];

  const note =
    clean(settings[PAYMENT_SETTING_KEYS.note], MAX_NOTE_LEN) ??
    clean(env[PAYMENT_ENV_KEYS.note], MAX_NOTE_LEN) ??
    clean(settings[PAYMENT_SETTING_KEYS.legacy], MAX_NOTE_LEN);

  return { methods, note, hasDestination: methods.some((m) => m.value !== null) };
}

