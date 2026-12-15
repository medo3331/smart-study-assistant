import { AdminNotice, AdminPageHeader } from "@/components/admin/ui";
import { AdminAiChat } from "./AdminAiChat";

/**
 * 🤖 Magicly Admin AI — المساعد الشخصي للمالك (Phase 3).
 * كل سؤال بيتسجل في Audit Log، والجواب مبني على بيانات حقيقية فقط.
 */
export default function OwnerAiPage() {
  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Magicly Admin AI"
        subtitle="مساعدك الشخصي — بيجاوب من بيانات المنصة الحقيقية لحظة السؤال. بيقدر يقترح إجراءات، والتنفيذ دايمًا من إيدك في الـCommand Center."
        badge="Owner only"
      />
      <AdminNotice tone="amber" title="إزاي بيشتغل؟">
        السؤال بيتوجّه لأداة قراءة محددة (بحث طالب، إحصائيات، قوائم غياب...)، البيانات بتتجلب بكود ثابت من قاعدة البيانات،
        والمساعد بيركّب الجواب من البيانات دي بس — مفيش وصول مباشر للداتابيز ومفيش أرقام مُختلقة. كل سؤال مسجّل في سجل العمليات.
      </AdminNotice>
      <AdminAiChat />
    </div>
  );
}
