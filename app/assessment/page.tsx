import { redirect } from "next/navigation";

/**
 * /assessment اتدمجت في رحلة الأونبوردنج الموحدة (خطوة ٣).
 * أي وصول هنا بيتحوّل لنفس الصفحة مباشرة عند خطوة تحديد المستوى.
 */
export default function AssessmentRedirect() {
  redirect("/onboarding?step=assess");
}
