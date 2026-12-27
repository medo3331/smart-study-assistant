import { getStudentsDirectory, getStudentFullProfile } from "@/lib/owner/students";
import { getOwnerOverview } from "@/lib/owner/overview";
import { listPurchaseRequests, type PurchaseRequestAdminView } from "@/lib/admin/purchase-requests";
import { fetchUserAiActivity, ledgerReasonAr, statusAr } from "@/lib/admin/user-ai-activity";
import { isPgConfigured, pgQuery } from "@/lib/admin/pg";
import { ERROR_CATALOG } from "@/lib/errors/error-codes";

/**
 * 🤖 مساعد الأدمن الذكي — عقل المساعد لأي أدمن (users.read).
 *
 * نفس قواعد مساعد المالك: الموديل مش بيلمس الداتابيز — توجيه → أداة قراءة
 * ثابتة → صياغة. الفرق الجوهري: المساعد هنا **بيجهّز اقتراحات** (قبول طلب،
 * رد على طالب) والتنفيذ بيحصل بس لما الأدمن يضغط الزر — والزر بينادي
 * server actions موجودة بحرسها وتسجيلها في Audit Log. المساعد نفسه مفيش
 * أي أداة كتابة.
 *
 * ⚠️ الاقتراحات بتتبني في الكود من بيانات الأدوات — الموديل مأمر يولّد
 * requestId أو أي معرّف. الرد المسوّد نص مقترح بيعدّله الأدمن قبل الإرسال.
 */

export type AssistantIntent =
  | "student_search"
  | "student_profile"
  | "student_activity"
  | "pending_requests"
  | "prepare_request"
  | "draft_reply"
  | "daily_brief"
  | "top_consumers"
  | "general";

export interface AssistantRouterResult {
  intent: AssistantIntent;
  query: string | null;
}

const ROUTER_SYSTEM = [
  "أنت موجّه استعلامات داخلي لمساعد أدمن منصة Magicly الطلابية. مهمتك الوحيدة: تصنيف رسالة الأدمن إلى نية واحدة.",
  'رجّع JSON فقط من غير أي كلام تاني: {"intent":"...","query":"..."}',
  "النيات المتاحة:",
  '- "student_search": بحث عن طالب/طلاب بالاسم أو الإيميل أو كود MAG (query = نص البحث).',
  '- "student_profile": ملف كامل لطالب محدد (query = اسم الطالب أو الكود).',
  '- "student_activity": نشاط AI الطالب ومشاكله التقنية — استخدامه، رصيده، والأخطاء اللي وصلته (query = اسم الطالب أو الكود).',
  '- "pending_requests": طلبات الاشتراك/الشراء المعلقة اللي محتاجة مراجعة.',
  '- "prepare_request": تجهيز قبول/رفض طلب معين — الأدمن ذكر طالب أو طلب بالاسم (query = الاسم/الكود/الوصف).',
  '- "draft_reply": صياغة رد جاهز يتبعت لطالب بخصوص طلبه أو استفساره (query = وصف الموضوع + اسم الطالب لو ذُكر).',
  '- "daily_brief": ملخص اليوم — إيه اللي محتاج انتباه الأدمن وترتيب الأولويات.',
  '- "top_consumers": أعلى المستخدمين استهلاكاً للذكاء الاصطناعي (AI) أو رفع الملفات ومساحة التخزين.',
  '- "general": أي سؤال تاني.',
  "لو الأدمن قال «جهّز قبول طلب فلان» استخدم prepare_request، ولو قال «اكتب رد لفلان» استخدم draft_reply.",
].join("\n");

const ANSWER_SYSTEM = [
  "أنت Magicly Admin Assistant — مساعد الأدمن في لوحة تحكم منصة Magicly الطلابية.",
  "دي بيانات حقيقية جُلبت من قاعدة البيانات لحظة سؤالك:",
  "",
  "__DATA__",
  "",
  "قواعد صارمة:",
  "1) بالعربي البسيط، مختصر وعملي — نقاط واضحة.",
  "2) كل رقم أو اسم تقوله لازم يكون موجود في البيانات فوق حرفيًا. ممنوع تخترع أي رقم أو طلب أو طالب.",
  "3) لو البيانات مش فيها إجابة السؤال قول «البيانات دي غير متاحة حاليًا».",
  "4) الأزرار والاقتراحات التنفيذية بتظهر للأدمن تحت رسالتك تلقائيًا — انت بس اشرح الوصفة والترتيب المقترح.",
  "5) في الردود على الطلاب: اكتب ردًا مهذبًا ومختصرًا بياناته من السياق فقط، ووضّح إن الأدمن هيراجعه قبل الإرسال.",
].join("\n");

function messageCodeFromText(text: string): string | null {
  const m = text.toUpperCase().match(/MAG-[A-Z]{2,3}-\d{3}/);
  return m ? m[0] : null;
}

function extractJson(text: string): { intent?: string; query?: string } | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as { intent?: string; query?: string };
  } catch {
    return null;
  }
}

const VALID_INTENTS = new Set<AssistantIntent>([
  "student_search", "student_profile", "student_activity", "pending_requests",
  "prepare_request", "draft_reply", "daily_brief", "top_consumers", "general",
]);

/** مرحلة ١ — توجيه. فشل التوجيه = general (آمن). */
export async function routeAssistant(
  message: string,
  chat: (system: string, user: string, maxTokens: number) => Promise<{ content: string; provider: string }>
): Promise<AssistantRouterResult> {
  try {
    const res = await chat(ROUTER_SYSTEM, message.slice(0, 1000), 200);
    const parsed = extractJson(res.content);
    const intent = parsed?.intent && VALID_INTENTS.has(parsed.intent as AssistantIntent)
      ? (parsed.intent as AssistantIntent)
      : "general";
    return { intent, query: typeof parsed?.query === "string" && parsed.query.trim() ? parsed.query.trim() : null };
  } catch {
    return { intent: "general", query: null };
  }
}

// ─────────────────────────── الاقتراحات ───────────────────────────

export type AssistantProposal =
  | { kind: "approve_request"; requestId: string; label: string; details: string[] }
  | { kind: "reject_request"; requestId: string; label: string; details: string[] }
  | { kind: "reply_request"; requestId: string; hasTicket: boolean; label: string; message: string };

export interface AssistantToolResult {
  title: string;
  dataText: string;
  students: { id: string; name: string; code: string | null }[];
  proposals: AssistantProposal[];
}

function requestLabel(r: PurchaseRequestAdminView): string {
  const what = r.kind === "plan"
    ? `اشتراك ${r.plan_key ?? "?"} ${r.plan_duration_days ?? "?"} يوم`
    : r.kind === "credits"
      ? `${r.credits ?? "?"} كريدت`
      : r.kind === "coins"
        ? `${r.coins ?? "?"} عملة`
        : "باقة";
  return `${what} — ${r.amount ?? "?"} ${r.currency}`;
}

function requestDetails(r: PurchaseRequestAdminView): string[] {
  return [
    `الطالب: ${r.user_name || "بدون اسم"}${r.user_code ? ` (${r.user_code})` : ""}`,
    `الإيميل: ${r.user_email || "—"}`,
    `المطلوب: ${requestLabel(r)}`,
    `طريقة الدفع: ${r.payment_method || "—"}${r.payment_reference ? ` — مرجع: ${r.payment_reference}` : ""}`,
    `ملاحظة الطالب: ${r.user_note || "—"}`,
    `تاريخ الطلب: ${r.created_at ? new Date(r.created_at).toLocaleString("ar-EG") : "—"}`,
  ];
}

function pendingToText(rows: PurchaseRequestAdminView[], limit = 8): string {
  if (rows.length === 0) return "مفيش طلبات معلّقة بانتظار المراجعة.";
  return rows.slice(0, limit).map((r, i) =>
    `${i + 1}. ${requestLabel(r)} | الطالب: ${r.user_name || "بدون اسم"}${r.user_code ? ` [${r.user_code}]` : ""} | الإيميل: ${r.user_email || "—"} | إثبات الدفع: ${r.payment_method || "—"} ${r.payment_reference ? `(${r.payment_reference})` : ""} | ${r.ticket_id ? "مرتبط بمحادثة دعم" : "بدون محادثة"} | بتاريخ ${r.created_at ? new Date(r.created_at).toLocaleString("ar-EG") : "?"}`
  ).join("\n");
}

function findRequests(rows: PurchaseRequestAdminView[], query: string): PurchaseRequestAdminView[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) =>
    (r.user_name || "").toLowerCase().includes(q) ||
    (r.user_email || "").toLowerCase().includes(q) ||
    (r.user_code || "").toLowerCase().includes(q) ||
    r.id.toLowerCase() === q ||
    (r.plan_key || "").toLowerCase() === q
  );
}

/** مرحلة ٢ — أدوات قراءة ثابتة + بناء الاقتراحات في الكود. */
export async function executeAssistantIntent(
  intent: AssistantIntent,
  query: string | null
): Promise<AssistantToolResult> {
  const empty: AssistantToolResult = { title: "", dataText: "", students: [], proposals: [] };

  if (intent === "student_search") {
    const dir = await getStudentsDirectory({ q: query ?? "", status: "all", plan: "all", page: 1, perPage: 8 });
    const students = dir.rows.map((s) => ({ id: s.id, name: s.display_name || "بدون اسم", code: s.mag_code }));
    const text = dir.rows.length === 0
      ? `مفيش نتائج للبحث «${query}».`
      : dir.rows.map((s) => {
        const lastAi = s.last_ai_at ? `آخر نشاط AI: ${Math.floor((Date.now() - new Date(s.last_ai_at).getTime()) / 86_400_000)} يوم` : "مفيش نشاط AI مسجّل";
        return `- ${s.display_name || "بدون اسم"}${s.mag_code ? ` [${s.mag_code}]` : ""} | ${s.email || "بدون إيميل"} | خطة: ${s.plan_value ?? "Free"} | رصيد: ${s.credit_balance ?? "غير متاح"} | ${lastAi}${s.is_banned ? " | ⛔ محظور" : ""}`;
      }).join("\n");
    return { title: `نتائج البحث (${dir.rows.length})`, dataText: text, students, proposals: [] };
  }

  if (intent === "student_profile") {
    const dir = await getStudentsDirectory({ q: query ?? "", status: "all", plan: "all", page: 1, perPage: 1 });
    if (dir.rows.length === 0) {
      return { ...empty, title: "الملف الشخصي", dataText: `مفيش طالب مطابق لـ«${query}».` };
    }
    const s = dir.rows[0];
    const p = await getStudentFullProfile(s.id);
    if (!p) return { ...empty, title: "الملف الشخصي", dataText: "DATABASE_URL غير متاح — الملف غير قابل للعرض من هنا." };
    const lines: string[] = [
      `الاسم: ${p?.display_name || "بدون اسم"}${p?.mag_code ? ` [${p?.mag_code}]` : ""}`,
      `الإيميل: ${p?.email || "—"}`,
      `الحالة: ${p?.is_banned ? "⛔ محظور" : "سليم"}`,
      `الخطة: ${p?.plan_value ?? "Free"}${p?.plan_expires_at ? ` — تنتهي ${new Date(p?.plan_expires_at).toLocaleDateString("ar-EG")}` : ""}`,
      `رصيد الكريدت: ${p?.credit_balance ?? "غير متاح"}`,
      `التسجيل: ${p?.created_at ? new Date(p?.created_at).toLocaleDateString("ar-EG") : "—"}`,
      `عمليات AI: ${p?.ai_ops_total ?? "غير متاح"} (فاشلة: ${p?.ai_ops_failed ?? "غير متاح"})`,
      p?.last_ai_at ? `آخر نشاط AI: ${Math.floor((Date.now() - new Date(p?.last_ai_at).getTime()) / 86_400_000)} يوم` : "مفيش نشاط AI مسجّل",
    ];
    // 🆕 سطر نشاط AI المختصر — تفاصيل أكتر في نية student_activity.
    const activity = await fetchUserAiActivity(s.id).catch(() => null);
    if (activity) {
      const t = activity.totals30d;
      lines.push(
        `نشاط AI آخر 30 يوم: ${t.attempts} عملية — نجح ${t.completed} وفشل ${t.failed} — رصيد مستهلك ${t.creditsSpent} — الرصيد الحالي ${activity.balance}`,
      );
      const recentErrors = activity.errors.slice(0, 3);
      if (recentErrors.length > 0) {
        lines.push("أحدث مشاكلته التقنية:");
        for (const e of recentErrors) {
          lines.push(`- ${new Date(e.createdAt).toLocaleString("ar-EG")} | ${e.route} | ${e.category}${e.message ? ` | ${e.message.slice(0, 80)}` : ""}`);
        }
      } else {
        lines.push("مفيش أخطاء مسجّلة باسمه.");
      }
    }
    const pending = (await listPurchaseRequests(200)).filter(
      (r) => r.user_id === s.id && r.status === "payment_submitted"
    );
    const proposals: AssistantProposal[] = pending.slice(0, 3).map((r) => ({
      kind: "approve_request" as const,
      requestId: r.id,
      label: requestLabel(r),
      details: requestDetails(r),
    }));
    return {
      title: `ملف ${p?.display_name || "الطالب"}`,
      dataText: lines.join("\n") + (pending.length > 0 ? `\n\nعنده ${pending.length} طلب معلّق بانتظار المراجعة.` : ""),
      students: [{ id: s.id, name: p?.display_name || "بدون اسم", code: p?.mag_code }],
      proposals,
    };
  }

  // 🆕 نشاط الطالب الكامل: استخدام AI + حركة الرصيد + الأخطاء (2026-12-18).
  // بيجاوب على «إيه اللي حصل لفلان؟ ليه فشل؟ بيستخدم إيه؟» — قراءة فقط.
  if (intent === "student_activity") {
    const dir = await getStudentsDirectory({ q: query ?? "", status: "all", plan: "all", page: 1, perPage: 1 });
    if (dir.rows.length === 0) {
      return { ...empty, title: "نشاط الطالب", dataText: `مفيش طالب مطابق لـ«${query}».` };
    }
    const s = dir.rows[0];
    const activity = await fetchUserAiActivity(s.id).catch(() => null);
    if (!activity) {
      return { ...empty, title: "نشاط الطالب", dataText: "تعذّرت قراءة سجلات النشاط حاليًا." };
    }
    const t = activity.totals30d;
    const lines: string[] = [
      `الطالب: ${s.display_name || "بدون اسم"}${s.mag_code ? ` [${s.mag_code}]` : ""} | ${s.email || "بدون إيميل"}`,
      `الرصيد الحالي: ${activity.balance} كريدت`,
      `آخر 30 يوم: ${t.attempts} عملية AI — نجح ${t.completed} — فشل ${t.failed} — توكنز إدخال ${t.promptTokens} وإخراج ${t.completionTokens} — استهلاك ${t.creditsSpent} كريدت`,
      "",
      "آخر المحاولات (الجديدة الأول):",
      ...(activity.attempts.slice(0, 10).map((a) => {
        const tokens = a.promptTokens === null && a.completionTokens === null ? "" : ` | توكنز ${a.promptTokens ?? "?"}→${a.completionTokens ?? "?"}`;
        const err = a.error ? ` | سبب: ${a.error}` : "";
        return `- ${new Date(a.createdAt).toLocaleString("ar-EG")} | ${a.feature} | ${a.provider ?? "—"}${a.model ? `/${a.model}` : ""} | ${statusAr(a.status)}${tokens}${err}`;
      })),
      "",
      "آخر حركة الرصيد:",
      ...(activity.ledger.slice(0, 6).map((l) =>
        `- ${new Date(l.createdAt).toLocaleString("ar-EG")} | ${ledgerReasonAr(l.reason)} (${l.reason}) | ${l.delta > 0 ? "+" : ""}${l.delta}`,
      )),
      "",
      activity.errors.length === 0
        ? "المشاكل: مفيش أخطاء مسجّلة باسمه."
        : `المشاكل المسجّلة (${activity.errors.length}):`,
      ...activity.errors.slice(0, 5).map((e) =>
        `- ${new Date(e.createdAt).toLocaleString("ar-EG")} | ${e.route} | ${e.category}${e.message ? ` | ${e.message.slice(0, 100)}` : ""}`,
      ),
    ];
    // لو عنده طلب شراء معلّق نجهز اقتراح رد عليه فورًا.
    const pending = (await listPurchaseRequests(200)).filter(
      (r) => r.user_id === s.id && r.status === "payment_submitted",
    );
    const proposals: AssistantProposal[] = pending.slice(0, 1).map((r) => ({
      kind: "reply_request" as const,
      requestId: r.id,
      hasTicket: Boolean(r.ticket_id),
      label: `رد على ${s.display_name || "الطالب"} — ${requestLabel(r)}`,
      message: "",
    }));
    return {
      title: `نشاط ${s.display_name || "الطالب"}`,
      dataText: lines.join("\n") + (pending.length > 0 ? `\n\nعنده ${pending.length} طلب معلّق — زر الرد جاهز تحت.` : ""),
      students: [{ id: s.id, name: s.display_name || "بدون اسم", code: s.mag_code }],
      proposals,
    };
  }

  if (intent === "pending_requests" || intent === "prepare_request" || intent === "draft_reply") {
    const all = await listPurchaseRequests(200);
    const pending = all.filter((r) => r.status === "payment_submitted");

    if (intent === "pending_requests") {
      const sorted = [...pending].sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime());
      return {
        title: `طلبات معلّقة (${pending.length})`,
        dataText: pendingToText(sorted),
        students: [],
        proposals: sorted.slice(0, 5).map((r) => ({
          kind: "approve_request" as const,
          requestId: r.id,
          label: requestLabel(r),
          details: requestDetails(r),
        })),
      };
    }

    // prepare_request / draft_reply — نحديد الطلب من الـquery
    const matched = query ? findRequests(pending, query) : pending;
    if (matched.length === 0) {
      return {
        ...empty,
        title: "الطلبات",
        dataText: pending.length === 0
          ? "مفيش طلبات معلّقة حاليًا — كل حاجة متراجعة."
          : `مفيش طلب معلّق مطابق لـ«${query}». الطلبات المعلّقة الحالية:\n${pendingToText(pending)}`,
      };
    }
    const r = matched[0];

    if (intent === "prepare_request") {
      return {
        title: `تجهيز مراجعة طلب ${r.user_name || ""}`.trim(),
        dataText: [
          `الطلب المحدد: ${requestLabel(r)}`,
          ...requestDetails(r),
          "",
          `الطلبات المعلّقة الأخرى (${pending.length - 1}):`,
          pendingToText(pending.filter((x) => x.id !== r.id)),
        ].join("\n"),
        students: [{ id: r.user_id, name: r.user_name || "بدون اسم", code: r.user_code }],
        proposals: [
          { kind: "approve_request", requestId: r.id, label: requestLabel(r), details: requestDetails(r) },
          { kind: "reject_request", requestId: r.id, label: requestLabel(r), details: requestDetails(r) },
        ],
      };
    }

    // draft_reply — الموديل بيكتب النص في مرحلة الصياغة (نص مقترح، مش بيانات)
    return {
      title: `تجهيز رد لـ${r.user_name || "الطالب"}`,
      dataText: [
        `الطلب: ${requestLabel(r)}`,
        ...requestDetails(r),
        `حالة المحادثة: ${r.ticket_id ? (r.ticket_status || "مفتوحة") : "الطلب مش مرتبط بمحادثة دعم — الرد هيتابع من الإشعارات أو يدويًا."}`,
      ].join("\n"),
      students: [{ id: r.user_id, name: r.user_name || "بدون اسم", code: r.user_code }],
      proposals: [
        {
          kind: "reply_request",
          requestId: r.id,
          hasTicket: Boolean(r.ticket_id),
          label: `رد على ${r.user_name || "الطالب"} — ${requestLabel(r)}`,
          message: "", // تتعبى من مرحلة الصياغة
        },
      ],
      // المرسل للـAPI بياخد draftReply عشان يعبّي الاقتراح
    };
  }

  if (intent === "daily_brief") {
    const [requests, ov] = await Promise.all([
      listPurchaseRequests(200),
      getOwnerOverview(),
    ]);
    const pending = requests.filter((r) => r.status === "payment_submitted");
    const lines = [
      `طلبات معلّقة بانتظار المراجعة: ${pending.length}`,
      pendingToText([...pending].sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime()), 5),
      "",
      `تسجيلات آخر 24 ساعة/7 أيام: ${ov.signups7d ?? "غير متاح"} (آخر 7 أيام)`,
      `عمليات AI آخر 24 ساعة: ${ov.aiOps24h ?? "غير متاح"} — فاشلة آخر 7 أيام: ${ov.aiFailed7d ?? "غير متاح"}`,
      `حسابات محظورة: ${ov.bannedUsers ?? "غير متاح"}`,
    ];
    return {
      title: "ملخص اليوم",
      dataText: lines.join("\n"),
      students: [],
      proposals: [...pending]
        .sort((a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime())
        .slice(0, 5)
        .map((r) => ({ kind: "approve_request" as const, requestId: r.id, label: requestLabel(r), details: requestDetails(r) })),
    };
  }

  if (intent === "top_consumers") {
    if (!isPgConfigured()) {
      return {
        ...empty,
        title: "أعلى المستخدمين استهلاكاً",
        dataText: "DATABASE_URL غير متاح حالياً لقراءة ترتيب الاستهلاك.",
      };
    }
    const fmtBytes = (b: number) => {
      if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
      if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
      if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
      return `${b} B`;
    };
    const [topAi, topStorage] = await Promise.all([
      pgQuery<{ id: string; name: string | null; code: string | null; total: string; fail: string }>(`
        SELECT p.id::text AS id, p.display_name AS name, p.public_user_code AS code,
               count(*)::text AS total,
               count(*) FILTER (WHERE a.status IS DISTINCT FROM 'completed')::text AS fail
        FROM public.ai_operations a
        JOIN public.profiles p ON p.id = a.user_id
        GROUP BY p.id, p.display_name, p.public_user_code
        ORDER BY count(*) DESC
        LIMIT 10
      `).catch(() => []),
      pgQuery<{ id: string; name: string | null; code: string | null; files_count: string; bytes: string }>(`
        SELECT p.id::text AS id, p.display_name AS name, p.public_user_code AS code,
               count(*)::text AS files_count,
               coalesce(sum(f.file_size), 0)::text AS bytes
        FROM public.files f
        JOIN public.profiles p ON p.id = f.profile_id
        GROUP BY p.id, p.display_name, p.public_user_code
        ORDER BY coalesce(sum(f.file_size), 0) DESC
        LIMIT 10
      `).catch(() => []),
    ]);

    const lines: string[] = [
      "أعلى مستخدمين في استهلاك AI:",
      ...(topAi.length === 0
        ? ["- لا توجد عمليات AI مسجلة."]
        : topAi.map((u, i) => `${i + 1}. ${u.name || "بدون اسم"}${u.code ? ` [${u.code}]` : ""} — ${u.total} عملية (فشل: ${u.fail})`)),
      "",
      "أعلى مستخدمين في مساحة تخزين الملفات:",
      ...(topStorage.length === 0
        ? ["- لا توجد ملفات مسجلة."]
        : topStorage.map((u, i) => `${i + 1}. ${u.name || "بدون اسم"}${u.code ? ` [${u.code}]` : ""} — ${fmtBytes(Number(u.bytes || 0))} (${u.files_count} ملف)`)),
    ];
    return {
      title: "أعلى المستخدمين استهلاكاً (AI والتخزين)",
      dataText: lines.join("\n"),
      students: topAi.slice(0, 5).map((u) => ({ id: u.id, name: u.name || "بدون اسم", code: u.code })),
      proposals: [],
    };
  }

  // general — include error catalog reference so admin can ask about any MAG-* code
  const codeMatch = messageCodeFromText(query ?? "");
  if (codeMatch && ERROR_CATALOG[codeMatch]) {
    const def = ERROR_CATALOG[codeMatch];
    return {
      title: `تشخيص كود العطل ${def.code}`,
      dataText: [
        `الكود: ${def.code}`,
        `العنوان: ${def.titleAr}`,
        `رسالة المستخدم: ${def.userMessageAr}`,
        `تشخيص الدعم الفني: ${def.supportHintAr}`,
        `يحتاج تصعيد: ${def.escalate ? "نعم" : "لا"}`,
      ].join("\n"),
      students: [],
      proposals: [],
    };
  }

  const ov = await getOwnerOverview();
  return {
    title: "حالة المنصة",
    dataText: [
      `إجمالي الحسابات: ${ov.platform?.totalUsers ?? "غير متاح"}`,
      `تسجيلات آخر 7 أيام: ${ov.signups7d ?? "غير متاح"}`,
      `عمليات AI آخر 24 ساعة: ${ov.aiOps24h ?? "غير متاح"}`,
      `حسابات محظورة: ${ov.bannedUsers ?? "غير متاح"}`,
    ].join("\n"),
    students: [],
    proposals: [],
  };
}

/** مرحلة ٣ — صياغة الجواب + نص الرد المقترح (لو draft_reply). */
export async function composeAssistantAnswer(
  message: string,
  tool: AssistantToolResult,
  chat: (system: string, user: string, maxTokens: number, history?: { role: "user" | "assistant"; content: string }[]) => Promise<{ content: string; provider: string }>,
  history: { role: "user" | "assistant"; content: string }[] = []
): Promise<{ answer: string; draftReply: string | null; provider: string }> {
  const system = ANSWER_SYSTEM.replace("__DATA__", `【${tool.title}】\n${tool.dataText}`);
  const extra = tool.proposals.some((p) => p.kind === "reply_request")
    ? "\n\nالمطلوب كمان: اكتب نص الرد المقترح للطالب في نهاية ردك بعد سطر «---نص الرد---» بالظبط."
    : "";
  try {
    const res = await chat(system, message.slice(0, 1000) + extra, 900, history);
    let answer = res.content ?? "";
    let draftReply: string | null = null;
    const marker = "---نص الرد---";
    if (answer.includes(marker)) {
      const [a, d] = answer.split(marker);
      answer = a.trim();
      draftReply = d.trim();
    }
    return { answer, draftReply, provider: res.provider };
  } catch {
    return { answer: "تعذّرت صياغة الجواب — البيانات متاحة فوق في السجل.", draftReply: null, provider: "error" };
  }
}
