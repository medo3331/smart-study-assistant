import { redirect } from "next/navigation";

/**
 * الصفحة ادمجت في مركز المستخدمين (تاب «تحليلات المستخدمين») — redirect يحافظ على الروابط
 * القديمة. البراميترز بيتمرر زي ما هو.
 */
export const dynamic = "force-dynamic";

export default async function MergedRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const u = new URLSearchParams({ tab: "analytics" });
  for (const [k, v] of Object.entries(sp)) {
    if (k !== "tab" && v !== undefined) u.set(k, v);
  }
  redirect(`/admin/subscriptions?${u.toString()}`);
}
