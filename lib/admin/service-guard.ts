import "server-only";

/**
 * 🛡️ حارس داخلي لدوال `lib/admin/*` التي تبني عميل service-role.
 *
 * الخلفية (docs/phase1-service-role-audit.md §2/§6): الدوال المُصدَّرة في
 * purchase-requests/grants/user-ai-activity/user-profile-insights كانت
 * تنشئ `createServiceClient()` (يتجاوز RLS) بلا أي فحص داخلي — الحماية
 * الوحيدة كانت عند المستدعي، فأي مستدعٍ مستقبلي يرث التجاوز صامتًا.
 *
 * هذا الحارس يتحقق من الجلسة الخادمية الموثوقة (cookies → auth.getUser →
 * resolveActor من DB، نفس نمط action-guard/auth-check) قبل أي بناء لعميل
 * الخدمة. هوية الفاعل لا تأتي أبدًا من باراميترات المستدعي.
 *
 * ملاحظة نطاق: الحارس يفرض «أدمن/مالك» (role غير null) فقط؛ فرض
 * الصلاحية الدقيقة (مثل credits.manage) يبقى مسؤولية المستدعي الحالي
 * (requireAdminPermission/requireAdminActor) — لأن نفس الدالة تُستدعى
 * من صفحات بصلاحيات مختلفة (users.read وsubscriptions.manage وsite.owner).
 * الحارس الداخلي شبكة أمان ضد المستدعين المستقبليين بلا سياق أدمن أصلًا.
 */

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";

import { resolveActor, type ActorContext } from "@/lib/policy";
import { ActionAuthError } from "@/lib/admin/action-guard";

export interface SessionGuardedActor {
  actor: ActorContext;
  user: User;
}

function buildSupabase(cookieStore: Awaited<ReturnType<typeof cookies>>) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { get: (name: string) => cookieStore.get(name)?.value } }
  );
}

/**
 * يقرأ الجلسة من الكوكيز ويحلّ الدور من DB. يعيد null بدل الرمي عند غياب
 * جلسة/سياق طلب (cookies() خارج نطاق request) أو مستخدم زائر/مجهول.
 * للاستخدام في مسارات لا يجب أن تفشل عند غياب الجلسة (مثل audit-log-record).
 */
export async function getSessionActor(): Promise<SessionGuardedActor | null> {
  try {
    const cookieStore = await cookies();
    const supabase = buildSupabase(cookieStore);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user || user.is_anonymous) return null;
    const actor = await resolveActor(supabase, user.id, user.email ?? null);
    return { actor, user };
  } catch {
    return null;
  }
}

/**
 * فرض وجود سياق أدمن/مالك موثّق من الجلسة. يرمي ActionAuthError
 * (unauthenticated/forbidden) قبل بناء أي عميل service-role —
 * فشل مغلق عند غياب الجلسة أو عدم وجود دور إداري.
 */
export async function requireAdminSessionActor(): Promise<SessionGuardedActor> {
  let session: SessionGuardedActor | null;
  try {
    session = await getSessionActor();
  } catch {
    session = null;
  }
  if (!session) {
    throw new ActionAuthError("unauthenticated", "غير مصرح: لازم تسجيل دخول");
  }
  if (session.actor.role === null) {
    throw new ActionAuthError("forbidden", "غير مصرح: الحساب ده مش من فريق الإدارة");
  }
  return session;
}
