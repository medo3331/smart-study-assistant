// Server-only audit writer. This helper intentionally lives outside app/actions
// so callers cannot invoke it as an unauthenticated Server Action.
import "server-only";

import { createServiceClient } from "@/lib/supabase/admin";
import { getSessionActor } from "@/lib/admin/service-guard";
import type { AdminPermissionKey } from "@/lib/auth-roles";

export interface AuditLogEntry {
  /**
   * @deprecated لم تعد مصدر هوية الفاعل — تُشتق الهوية من الجلسة الخادمية
   * الموثوقة داخل `recordAuditLog` وتُتجاهل القيم القادمة من المستدعي
   * (توافق رجعي للتوقيع فقط؛ المستدعون الحاليون يمررونها من جلساتهم أصلًا).
   */
  actor: string | null;
  /** @deprecated انظر `actor` — البريد يُشتق من الجلسة لا من المستدعي. */
  actor_email: string | null;
  action: AdminPermissionKey | string;
  resource_type: string;
  resource_id: string | null;
  details?: Record<string, unknown>;
  result: "PASS" | "FAIL" | "BLOCKED";
}

/**
 * Record a sensitive operation in admin_audit_log using the service client.
 *
 * هوية الفاعل (actor/actor_email) تُشتق من الجلسة الخادمية (cookies →
 * auth.getUser) حصريًا — حقول المستدعي لا تُوثق أبدًا، فلا يمكن تزوير
 * سجل تدقيق باسم أدمن آخر بخطأ مستدعٍ. عند غياب الجلسة:
 *  - إن ادّعى المستدعي فاعلًا (actor/actor_email غير فارغ) → رفض الكتابة
 *    (لا يمكن التحقق من الهوية المدّعاة).
 *  - إن لم يدّعِ فاعلًا (null/null) → تُكتب باسم null؛ يغطي سجلات BLOCKED
 *    لمحاولات بلا جلسة (مثل notifications-manage) دون أي ادعاء هوية.
 * لا يُشترط دور إداري هنا: المستدعي مسؤول عن فحص الصلاحية قبل العملية،
 * ووظيفة هذا الحارس ضمان صدق نسبة الفاعل لا تفويض العملية نفسها.
 */
export async function recordAuditLog(
  entry: AuditLogEntry
): Promise<{ id: string | null; error: string | null }> {
  try {
    const session = await getSessionActor();
    let actor: string | null;
    let actorEmail: string | null;
    if (session) {
      actor = session.user.id;
      actorEmail = session.user.email ?? null;
    } else if (entry.actor || entry.actor_email) {
      const message = "audit refused: claimed actor without a verifiable session";
      console.error("[audit-log-record] Silent fail — audit not recorded:", message);
      return { id: null, error: message };
    } else {
      actor = null;
      actorEmail = null;
    }

    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("admin_audit_log")
      .insert({
        actor,
        actor_email: actorEmail,
        action: entry.action,
        resource_type: entry.resource_type,
        resource_id: entry.resource_id,
        details: entry.details ?? {},
        created_at: new Date().toISOString(),
        result: entry.result,
      })
      .select("id")
      .single();

    if (error) return { id: null, error: error.message || error.toString() };
    return { id: data?.id || null, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[audit-log-record] Silent fail — audit not recorded:", message);
    return { id: null, error: message };
  }
}
