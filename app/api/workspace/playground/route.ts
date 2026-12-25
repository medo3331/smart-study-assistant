import { NextResponse, type NextRequest } from "next/server";

import { requireUser, checkRateLimit } from "@/lib/api-guard";
import { insertMaterial } from "@/lib/pages-data";
import { fetchMaterials } from "@/lib/pages-data";

/* ==========================================================================
   🧪 /api/workspace/playground — مصدر تجريبي لأول 60 ثانية (المرحلة 4)
   ==========================================================================
   POST — الطالب الجديد اللي مكتبته فاضية بيزرع له مصدر نموذجي حقيقي
   يجرب عليه كل ميزات مساحة العمل (الملخص التلقائي، الأسئلة المفتاحية،
   اسأل الملف، مساحة الدرس) — بلا رفع، بلا كريدت، بلا مخاطرة.

   الحماية:
   - تسجيل دخول إلزامي (requireUser).
   - حد معدل: 3 طلبات/دقيقة.
   - **idempotent بالتصميم**: يزرع فقط لو الطالب مافيش عنده أي مواد —
     الطالب القديم لو ضغط الزرار بالغلط مايتلوثش ملفه بشيء.
   ========================================================================== */

const PLAYGROUND_MATERIAL = {
  title: "🧪 تجربة: مقدمة في علم النفس — الذاكرة والتعلّم",
  fileType: "text/plain",
  fileSize: null as number | null,
  content: `الذاكرة مش صندوق بنحفظ فيه الأشياء، دي عملية نشطة بتعيد بناء المعلومة كل مرة نفتكرها. علماء النفس بيقسموا الذاكرة لتلات مراحل: الذاكرة الحسية اللي بتاخد المعلومة من حواسك لأجزاء من الثانية، وذاكرة قصيرة المدى (أو ذاكرة العمل) اللي بتشيل حوالي ٤-٧ معلومات في نفس الوقت لمدة ٢٠-٣٠ ثانية، وذاكرة طويلة المدى اللي ممكن تشيل معلومات لعقود.

التعلّم الفعّال بيتحرك من التفكير السطحي للتفكير العميق. المذاكرة بالتكرار السلبي (قراية الملخص ٥ مرات) بتدي إحساس بالفهم بس الأدلة التجريبية بتقول إن استرجاع المعلومة بنفسك (Active Recall) أقوى بكتير: قفل الكتاب وسأل نفسك. وده بالظبط اللي بتعمله كروت المراجعة.

المنحنى السيني للنسيان (Ebbinghaus forgetting curve) بيقول إنك بتنسى نص المعلومة الجديدة في أول ٢٤ ساعة لو ماعديتش عليها. الحل مش المذاكرة الأطول، لكن المذاكرة الموزعة (Spaced Repetition): مراجعة قصيرة النهاردة، وبعدين بعد ٣ أيام، وبعدين بعد أسبوع. المسافات دي بتقلّص المنحنى وبتثبت المعلومة.

وأخيرًا: النوم مش رفاهية — دي وقت تثبيت الذاكرة. أثناء النوم العميق الدماغ بيعيد تشغيل معلومات اليوم وينقلها من ذاكرة قصيرة لطويلة. سهرتك قبل الامتحان ممكن تضيع مجهود أسبوع كامل من المذاكرة. النوم ٧-٨ ساعات بعد يوم مذاكرة هو آخر خطوة في خطة المذاكرة مش أول خطوة بعد فوات الأوان.`,
};

export async function POST(_request: NextRequest) {
  const { user, supabase, response: authError } = await requireUser("message");
  if (authError) return authError;

  const limited = await checkRateLimit(`playground:${user.id}`, 3, 60_000, "message");
  if (limited) return limited;

  // 🛡️ Idempotent: يزرع فقط لو المكتبة فاضية فعلاً — مفيش تلويث لملفات موجودة.
  const existing = await fetchMaterials(supabase, user.id);
  if (!existing.error && existing.data.length > 0) {
    return NextResponse.json({ ok: true, seeded: false, reason: "has_materials" });
  }

  const created = await insertMaterial(supabase, user.id, PLAYGROUND_MATERIAL);
  if (created.error || !created.data) {
    return NextResponse.json(
      { ok: false, error: { message: "ماقدرناش نجهز المصدر التجريبي. حاول تاني." } },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, seeded: true, materialId: created.data.id, title: created.data.title });}
