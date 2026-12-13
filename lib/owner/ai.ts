import { getStudentsDirectory, getStudentFullProfile, type StudentDirectoryRow } from "@/lib/owner/students";
import { getOwnerOverview } from "@/lib/owner/overview";
import { getOwnerAnalytics, getStudentJourney } from "@/lib/owner/analytics";

/**
 * 🤖 Magicly Admin AI — عقل المساعد (Owner-only).
 *
 * القاعدة المعتمدة من الـPhase 0 Audit:
 *   **الموديل مش بيلمس الداتابيز.** كل سؤال بيتمر على 3 مراحل:
 *     1) Router: تصنيف السؤال لنية محددة + استخراج باراميترات (JSON صارم).
 *     2) Tool: تنفيذ استعلام قراءة فقط بكود ثابت (نفس دوال /owner المجرّبة).
 *     3) Answer: صياغة الجواب من البيانات المُرجعة حرفيًا — الرقم اللي مش
 *        في السياق ممنوع ظهوره، والموديل مأمر يقول "غير متاح".
 *
 * مفيش أي أداة كتابة هنا — الإجراءات الإدارية من واجهة /owner فقط.
 */

export type AdminAiIntent =
  | "student_search"
  | "student_profile"
  | "platform_stats"
  | "inactive_users"
  | "unused_signups"
  | "returned_users"
  | "feature_usage"
  | "daily_series"
  | "general";

export interface AdminAiRouterResult {
  intent: AdminAiIntent;
  query: string | null;
  days: number | null;
  provider: string | null;
}

const ROUTER_SYSTEM = [
  "أنت موجّه استعلامات داخلي للوحة مالك منصة Magicly. مهمتك الوحيدة: تصنيف سؤال المالك إلى نية واحدة.",
  "رجّع JSON فقط بالشكل ده من غير أي كلام تاني: {\"intent\":\"...\",\"query\":\"...\",\"days\":ن}",
  "النيات المتاحة:",
  '- "student_search": بحث عن طالب أو طلاب بالاسم/الإيميل/الكود (query = نص البحث).',
  '- "student_profile": ملف كامل لطالب محدد بالاسم (query = اسم الطالب).',
  '- "platform_stats": أرقام عامة عن المنصة (إجمالي، مشتركين، نشاط، نمو).',
  '- "inactive_users": مين الطلاب الغايبين/مبيدخلوش (غائب 7-45 يوم).',
  '- "unused_signups": اللي سجلوا ومستخدموش أي حاجة.',
  '- "returned_users": اللي رجعوا بعد غياب.',
  '- "feature_usage": أكثر الخصائص استخدامًا وأقلها.',
  '- "daily_series": النشاط اليومي عبر الأيام.',
  '- "general": أي سؤال تاني.',
  "days = عدد الأيام لو السؤال محدد فترة (مثلاً 14) وإلا null.",
  "لو السؤال عن طالب معين بسؤال تفصيلي (سجل إمتى/بقاله كام يوم) استخدم student_profile.",
].join("\n");

const ANSWER_SYSTEM = [
  "أنت Magicly Admin AI — المساعد الشخصي للمالك في لوحة تحكم منصة Magicly الطلابية.",
  "دي بيانات حقيقية جُلبت من قاعدة البيانات لحظة سؤالك:",
  "",
  "__DATA__",
  "",
  "قواعد صارمة:",
  "1) بالعربي البسيط، مختصر وعملي — نقاط واضحة.",
  "2) كل رقم تقوله لازم يكون موجود في البيانات فوق حرفيًا. ممنوع تخترع أو تقدّر أي رقم.",
  "3) لو البيانات مش فيها إجابة السؤال (مثلاً مفيش login history قديم أو عمود ناقص) قول «البيانات دي غير متاحة حاليًا» واشرح إيه المتاح.",
  "4) أسماء الطلاب اذكرها زي ما هي في البيانات، ولو في أكواد MAG اذكرها.",
  "5) تقدر تقترح إجراءات (حملة رجوع، منح كريدت، متابعة) لكن وضّح إن التنفيذ بيتم من المالك بنفسه من واجهة Command Center — أنت مش بتنفذ حاجة.",
  "6) لو السؤال تحليلي (المنصة بتحسن؟) قارن بالأرقام المتاحة وكن صريح بالحدود.",
].join("\n");

function extractJson(text: string): { intent?: string; query?: string; days?: number } | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as { intent?: string; query?: string; days?: number };
  } catch {
    return null;
  }
}

const VALID_INTENTS = new Set<AdminAiIntent>([
  "student_search", "student_profile", "platform_stats", "inactive_users",
  "unused_signups", "returned_users", "feature_usage", "daily_series", "general",
]);

/** مرحلة ١ — توجيه السؤال. فشل التوجيه = general (آمن). */
export async function routeQuestion(
  message: string,
  chat: (system: string, user: string, maxTokens: number) => Promise<{ content: string; provider: string }>
): Promise<AdminAiRouterResult> {
  try {
    const res = await chat(ROUTER_SYSTEM, message.slice(0, 1000), 200);
    const parsed = extractJson(res.content);
    const intent = parsed?.intent && VALID_INTENTS.has(parsed.intent as AdminAiIntent)
      ? (parsed.intent as AdminAiIntent)
      : "general";
    return {
      intent,
      query: typeof parsed?.query === "string" && parsed.query.trim() ? parsed.query.trim() : null,
      days: typeof parsed?.days === "number" && parsed.days > 0 && parsed.days <= 365 ? Math.floor(parsed.days) : null,
      provider: res.provider,
    };
  } catch {
    return { intent: "general", query: null, days: null, provider: null };
  }
}

export interface AdminAiToolResult {
  title: string;
  dataText: string;
  /** طلاب ظهروا في النتيجة — للـUI عشان يعرض لينكات ملفاتهم */
  students: { id: string; name: string; code: string | null }[];
}

function dirRowText(s: StudentDirectoryRow): string {
  const lastAi = s.last_ai_at
    ? `آخر نشاط AI: ${Math.floor((Date.now() - new Date(s.last_ai_at).getTime()) / 86_400_000)} يوم`
    : "مفيش نشاط AI مسجّل";
  return `- ${s.display_name || "بدون اسم"}${s.mag_code ? ` [${s.mag_code}]` : ""} | ${s.email || "بدون إيميل"} | خطة: ${s.plan_value ?? "Free"} | رصيد: ${s.credit_balance ?? "غير متاح"} | ${lastAi}${s.is_banned ? " | ⛔ محظور" : ""}`;
}

/** مرحلة ٢ — تنفيذ النية بكود ثابت (قراءة فقط). */
export async function executeIntent(
  intent: AdminAiIntent,
  query: string | null,
  days: number | null
): Promise<AdminAiToolResult> {
  switch (intent) {
    case "student_search": {
      const dir = await getStudentsDirectory({ q: query ?? "", perPage: 10 });
      if (dir.error) return { title: "بحث الطلاب", dataText: `النتيجة غير متاحة: ${dir.error}`, students: [] };
      return {
        title: `نتائج البحث عن «${query ?? ""}» (${dir.rows.length})`,
        dataText: dir.rows.length
          ? dir.rows.map(dirRowText).join("\n")
          : "مفيش نتائج مطابقة للبحث.",
        students: dir.rows.map((s) => ({ id: s.id, name: s.display_name || s.email || s.id.slice(0, 8), code: s.mag_code })),
      };
    }

    case "student_profile": {
      const q = query ?? "";
      const dir = await getStudentsDirectory({ q, perPage: 5 });
      if (dir.error) return { title: "ملف الطالب", dataText: `النتيجة غير متاحة: ${dir.error}`, students: [] };
      if (dir.rows.length === 0) {
        return { title: "ملف الطالب", dataText: `مفيش طالب مطابق لـ«${q}» في قاعدة البيانات.`, students: [] };
      }
      const s = dir.rows[0];
      const [profile, journey] = await Promise.all([
        getStudentFullProfile(s.id).catch(() => null),
        getStudentJourney(s.id).catch(() => null),
      ]);
      const lines: string[] = [];
      lines.push(`الاسم: ${s.display_name || "بدون اسم"}${s.mag_code ? ` | كود MAG: ${s.mag_code}` : ""}`);
      lines.push(`الإيميل: ${s.email || "غير متاح"} | التسجيل: ${s.created_at ? new Date(s.created_at).toLocaleDateString("ar-EG") : "غير متاح"}`);
      lines.push(`الخطة: ${s.plan_value ?? "Free"}${s.plan_expires_at ? ` (حتى ${new Date(s.plan_expires_at).toLocaleDateString("ar-EG")})` : ""} | الحالة: ${s.is_banned ? "محظور" : "سليم"}`);
      lines.push(`رصيد الكريدت: ${s.credit_balance ?? "غير متاح"}`);
      if (profile) {
        lines.push(`عمليات AI: إجمالي ${profile.ai_ops_total ?? "غير متاح"} (فاشلة ${profile.ai_ops_failed ?? "غير متاح"}) — آخر 30 يوم: ${profile.ai_ops_30d ?? "غير متاح"}`);
        if (profile.featureUsage.length) {
          lines.push(`أكثر الخصائص استخدامًا: ${profile.featureUsage.slice(0, 5).map((f) => `${f.feature} (${f.ops})`).join(", ")}`);
        }
        if (profile.subscriptionHistory.length) {
          lines.push(`سجل الاشتراكات: ${profile.subscriptionHistory.map((h) => `${h.plan_key} ${h.revoked_at ? "(ملغي)" : "(نشط)"}`).join(", ")}`);
        }
        lines.push(`آخر نشاط AI: ${s.last_ai_at ? new Date(s.last_ai_at).toLocaleString("ar-EG") : "مفيش سجل"}`);
      }
      if (journey && !journey.error) {
        lines.push(`رحلة الطالب: أول استخدام ${journey.first_activity ? new Date(journey.first_activity).toLocaleDateString("ar-EG") : "مفيش"} | أيام نشطة آخر 30 يوم: ${journey.active_days_30 ?? "غير متاح"} | إجمالي الأيام النشطة: ${journey.active_days_total ?? "غير متاح"}${journey.signup_to_first_use_days !== null ? ` | من التسجيل لأول استخدام: ${journey.signup_to_first_use_days} يوم` : ""}`);
      }
      return {
        title: `ملف: ${s.display_name || s.email || s.id.slice(0, 8)}`,
        dataText: lines.join("\n"),
        students: [{ id: s.id, name: s.display_name || s.email || s.id.slice(0, 8), code: s.mag_code }],
      };
    }

    case "platform_stats": {
      const [ov, an] = await Promise.all([getOwnerOverview(), getOwnerAnalytics(days ?? 30)]);
      const p = ov.platform;
      const lines = [
        `إجمالي الحسابات: ${p?.totalUsers ?? "غير متاح"} | محظورة: ${ov.bannedUsers ?? "غير متاح"}`,
        `مشتركو Pro/Ultra: ${p ? p.activationsByPlan.reduce((a, b) => a + b.users, 0) : "غير متاح"} | تجارب نشطة: ${p?.trials ?? "غير متاح"}`,
        `تسجيلات آخر 7 أيام: ${ov.signups7d ?? "غير متاح"} | آخر 30 يوم: ${ov.signups30d ?? "غير متاح"}`,
        `DAU (اليوم): ${an.dau ?? "غير متاح"} | WAU: ${an.wau ?? "غير متاح"} | MAU: ${an.mau ?? "غير متاح"} | الالتصاق: ${an.stickiness !== null ? an.stickiness + "%" : "غير متاح"}`,
        `كريدت في التداول: ${ov.creditsCirculation ?? "غير متاح"}`,
        `عمليات AI آخر 7 أيام: ${ov.aiOps7d ?? "غير متاح"} (فاشلة ${ov.aiFailed7d ?? "غير متاح"})`,
      ];
      return { title: "حالة المنصة", dataText: lines.join("\n"), students: [] };
    }

    case "inactive_users":
    case "unused_signups":
    case "returned_users": {
      const an = await getOwnerAnalytics(days ?? 30);
      const r = an.retention;
      const fmtList = (list: { id: string; display_name: string | null; email: string | null }[], extra?: (u: never) => string) =>
        list.map((u) => `- ${u.display_name || u.email || u.id.slice(0, 8)}${extra ? extra(u as never) : ""}`).join("\n") || "مفيش حد في القائمة دي حاليًا.";
      if (intent === "inactive_users") {
        return {
          title: `الغايبين (${r.goneTotal ?? 0})`,
          dataText: `العدد الإجمالي: ${r.goneTotal ?? "غير متاح"} — أول 15:\n${fmtList(r.gone, (u: { days_inactive: number }) => ` | غائب ${u.days_inactive} يوم`)}`,
          students: r.gone.map((u) => ({ id: u.id, name: u.display_name || u.email || u.id.slice(0, 8), code: null })),
        };
      }
      if (intent === "unused_signups") {
        return {
          title: `سجلوا ومستخدموش (${r.registeredUnusedTotal ?? 0})`,
          dataText: `العدد الإجمالي: ${r.registeredUnusedTotal ?? "غير متاح"} — أول 15:\n${fmtList(r.registeredUnused, (u: { days_since_signup: number }) => ` | سجل قبل ${u.days_since_signup} يوم`)}`,
          students: r.registeredUnused.map((u) => ({ id: u.id, name: u.display_name || u.email || u.id.slice(0, 8), code: null })),
        };
      }
      return {
        title: `رجعوا بعد غياب (${r.returnedTotal ?? 0})`,
        dataText: `العدد الإجمالي: ${r.returnedTotal ?? "غير متاح"}\n${fmtList(r.returned)}`,
        students: r.returned.map((u) => ({ id: u.id, name: u.display_name || u.email || u.id.slice(0, 8), code: null })),
      };
    }

    case "feature_usage": {
      const ov = await getOwnerOverview();
      if (ov.topFeatures.length === 0) {
        return { title: "استخدام الخصائص", dataText: "غير متاح — مفيش أحداث استخدام في آخر 30 يوم.", students: [] };
      }
      const lines = ov.topFeatures.map((f, i) => `${i + 1}. ${f.feature}: ${f.ops} عملية، ${f.users} مستخدم، فاشلة ${f.failed}`);
      return { title: "أكثر الخصائص استخدامًا — 30 يوم", dataText: lines.join("\n"), students: [] };
    }

    case "daily_series": {
      const an = await getOwnerAnalytics(days ?? 30);
      const lines = an.dailyActive.map((d) => `${d.day}: ${d.users} مستخدم نشط`);
      return {
        title: `النشاط اليومي — ${days ?? 30} يوم`,
        dataText: lines.length ? lines.join("\n") : "مفيش بيانات نشاط في الفترة.",
        students: [],
      };
    }

    default: {
      // general: أرقام سريعة كحد أدنى — والموديل مأمر يقول لو مش كفاية
      const [ov, an] = await Promise.all([getOwnerOverview(), getOwnerAnalytics(30)]);
      const p = ov.platform;
      const lines = [
        `إجمالي الحسابات: ${p?.totalUsers ?? "غير متاح"} | DAU: ${an.dau ?? "غير متاح"} | WAU: ${an.wau ?? "غير متاح"} | MAU: ${an.mau ?? "غير متاح"}`,
        `مشتركو Pro/Ultra: ${p ? p.activationsByPlan.reduce((a, b) => a + b.users, 0) : "غير متاح"} | كريدت في التداول: ${ov.creditsCirculation ?? "غير متاح"}`,
      ];
      return {
        title: "سياق عام",
        dataText: lines.join("\n") + "\n(دي الأرقام العامة المتاحة — لو السؤال يحتاج تفاصيل أخرى اسأل بصيغة أدق: طالب معين، الغايبين، الخصائص...)",
        students: [],
      };
    }
  }
}

/** بناء برومبت الجواب مع البيانات الحقيقية. */
export function buildAnswerSystem(tool: AdminAiToolResult, intent: AdminAiIntent): string {
  return ANSWER_SYSTEM.replace("__DATA__", `[${tool.title} — النية: ${intent}]\n${tool.dataText}`);
}
