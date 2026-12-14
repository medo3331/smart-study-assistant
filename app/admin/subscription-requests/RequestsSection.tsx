import { requireAdminPermission } from "@/lib/admin/auth-check";
import {
  AdminCard,
  AdminNotice,
  AdminPageHeader,
  AdminStatCard,
} from "@/components/admin/ui";
import {
  getPurchaseRequestsOverview,
  listPurchaseRequests,
  type PurchaseRequestAdminView,
} from "@/lib/admin/purchase-requests";
import SubscriptionRequestsTable from "./SubscriptionRequestsTable";
import PurchaseRequestsTable from "@/app/admin/purchase-requests/PurchaseRequestsTable";

/**
 * قسم «الطلبات» داخل مركز المستخدمين (/admin/subscriptions?tab=requests):
 * طلبات دفع الاشتراكات + طلبات شراء الكريدت في مكان واحد.
 * الحارس بيفضل هنا كدفاع إضافي — المركز مش هيعرض التاب غير المصرّح به.
 */
export async function RequestsSection() {
  await requireAdminPermission("subscriptions.manage"); // دفاع إضافي

  let overview: Awaited<ReturnType<typeof getPurchaseRequestsOverview>> | null = null;
  let requests: PurchaseRequestAdminView[] = [];
  let errorMessage: string | null = null;

  try {
    [overview, requests] = await Promise.all([
      getPurchaseRequestsOverview(),
      listPurchaseRequests(200),
    ]);
  } catch (error) {
    errorMessage = error instanceof Error ? error.message : String(error);
  }

  const planRequests = requests.filter((r) => r.kind === "plan");
  const creditRequests = requests.filter((r) => r.kind !== "plan");
  const pendingReview = planRequests.filter((r) => r.status === "payment_submitted").length;
  const viaSupport = planRequests.filter((r) => r.ticket_id).length;

  return (
    <div className="space-y-8">
      {/* ── طلبات دفع الاشتراكات ── */}
      <section className="space-y-4">
        <AdminPageHeader
          title="طلبات دفع الاشتراكات"
          subtitle="بيانات المستخدم، إثبات الدفع، محادثة الدعم المرتبطة — عدّل الطلب إن لزم ثم اقبل أو ارفض."
          badge="subscriptions.manage"
          permissionKey="subscriptions.manage"
        />

        {errorMessage ? (
          <AdminNotice tone="rose">
            تعذّر قراءة <code>purchase_requests</code>: {errorMessage} — تأكد من تطبيق ترحيلي <code>purchase_requests_store</code> و<code>purchase_requests_support_link</code>.
          </AdminNotice>
        ) : null}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <AdminStatCard label="بانتظار المراجعة" value={pendingReview} hint="دفع مؤكد" tone={pendingReview > 0 ? "amber" : "default"} />
          <AdminStatCard label="عبر رسايل الدعم" value={viaSupport} hint="مرتبطة بمحادثة" tone="purple" />
          <AdminStatCard label="مقبولة" value={overview?.approved ?? 0} tone="emerald" />
          <AdminStatCard label="مرفوضة" value={overview?.rejected ?? 0} tone="rose" />
        </div>

        <AdminCard
          title="طلبات الاشتراكات"
          description="آخر 200 طلب اشتراك. زر «مراجعة» يفتح التعديل والمحادثة — القبول يفعّل الاشتراك فورًا ويشعر المستخدم في المحادثة وبالإشعار."
          tone={pendingReview > 0 ? "amber" : "default"}
        >
          <SubscriptionRequestsTable requests={planRequests} />
        </AdminCard>
      </section>

      {/* ── طلبات شراء الكريدت ── */}
      <section className="space-y-4 border-t border-slate-800 pt-6">
        <AdminPageHeader
          title="طلبات شراء الكريدت"
          subtitle="طلبات شراء الكريدت والاشتراكات بالدفع اليدوي — راجع إثبات الدفع، ثم اقبل أو ارفض."
          badge="subscriptions.manage"
          permissionKey="subscriptions.manage"
        />

        {overview && (
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <AdminStatCard label="بانتظار المراجعة" value={overview.payment_submitted} hint="دفع مؤكد" tone={overview.payment_submitted > 0 ? "amber" : "default"} />
            <AdminStatCard label="بانتظار الدفع" value={overview.awaiting_payment} hint="لم يؤكد بعد" tone="default" />
            <AdminStatCard label="مقبولة" value={overview.approved} tone="emerald" />
            <AdminStatCard label="مرفوضة" value={overview.rejected} tone="rose" />
            <AdminStatCard label="الإجمالي" value={overview.total_requests} hint={`ملغاة: ${overview.cancelled}`} tone="blue" />
          </div>
        )}

        <AdminCard
          title="طلبات الشراء"
          description="آخر 200 طلب. زر «مراجعة» يظهر فقط للطلبات ذات دفع مؤكد — القبول يمنح الكريدت أو يفعّل الاشتراك فورًا ويشعر المستخدم."
          tone={overview && overview.payment_submitted > 0 ? "amber" : "default"}
        >
          <PurchaseRequestsTable requests={creditRequests} />
        </AdminCard>
      </section>
    </div>
  );
}
