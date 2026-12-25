import { redirect } from "next/navigation";

/** الصفحة ادمجت في مركز الاتصالات (تاب «حملات البريد») — redirect يحافظ على الروابط القديمة. */
export const dynamic = "force-dynamic";

export default async function MergedRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const u = new URLSearchParams({ tab: "email-campaigns" });
  for (const [k, v] of Object.entries(sp)) {
    if (k !== "tab" && v !== undefined) u.set(k, v);
  }
  redirect(`/admin/communications?${u.toString()}`);
}
