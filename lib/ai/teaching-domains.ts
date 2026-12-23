/**
 * lib/ai/teaching-domains.ts — Phase 3.6.1: Adaptive Teaching Intelligence.
 *
 * سجل المجالات التدريسي + كشف المجال — **نقي 100%**: بدون LLM وبدون I/O،
 * نصوص فقط. لا يُستورد من أي وحدة أعمال ولا من prompt-architecture.
 *
 * قواعد التصميم (قرارات المستخدم 3.6):
 * - explicitDomain: مجال مؤكد من بيانات المادة/الدرس (بيانات السيرفر) — إشارة واحدة تكفي.
 * - messageDomain: مجال مستنتج من الرسالة — يتطلب ≥2 إشارة مستقلة (الكلمة الواحدة لا تكفي أبدًا).
 * - الإشارة متعددة الكلمات ("packet tracer") وزنها 2 — وهي بذاتها إشارة قوية.
 * - رسالة قوية (وزن ≥3) تغلب مادة الطالب المختلفة؛ الإشارتان الضعيفتان لا تتجاوزانها.
 * - studyField (تخصص الطالب) خلفية فقط — لا يُنشئ مجالًا ولا يفرض طريقة تدريس أبدًا.
 * - السياق القديم (مواضيع سابقة) لا يُعتبر دليلًا على السؤال الحالي — لا يدخل الكشف أصلًا.
 * - أي غموض (تعادل، كلمة ملتبسة وحيدة) ⇒ null ⇒ تدريس عام كما اليوم (سلوك آمن).
 */

export const DOMAIN_DIRECTIVE_MAX_CHARS = 500;

/** الحد الأدنى لوزن إشارات الرسالة لاستنتاج مجال منها (بدون مادة صريحة). */
export const MESSAGE_SIGNALS_REQUIRED = 2;

/** وزن إشارات الرسالة المطلوب لمجاوز مادة/درس الطالب الصريح المختلف. */
export const MESSAGE_OVERRIDE_WEIGHT = 3;

export interface DomainTeachingProfile {
  /** معرف ثابت للمجال — يُستخدم في القياس واختيار التوجيه (3.6.2). */
  id: string;
  /** إشارات مميزة للمجال (حروف صغيرة) — قائمة مفتوحة، مجالات جديدة = سجل جديد. */
  signals: string[];
  /** طريقة تدريس المجال — ≤ DOMAIN_DIRECTIVE_MAX_CHARS حرفًا (تُحقن لاحقًا في Zone 1). */
  directive: string;
  /**
   * Phase 7 (V1) — الملف المرئي الاختياري للمجال: نوع الرسم الافتراضي وما يليقه.
   * اختياري كليًا: غيابه ⇒ لا يوجد توجيه مرئي (السلوك القائم كما هو حرفيًا).
   */
  visual?: DomainVisualProfile;
}

/* -------------------------------------------------------------------------- */
/* Phase 7 (V1) — الملف المرئي لكل مجال                                       */
/* -------------------------------------------------------------------------- */

/**
 * أنواع الرسوم المدعومة — نفس حروف lib/ai/diagram-generator.ts (DiagramType)
 * معرفة محليًا نصًا ليبقى هذا الملف نقيًا 100% (لا استيراد من وحدات أعمال).
 */
export type VisualDiagramType =
  | "mindmap"
  | "flowchart"
  | "timeline"
  | "classDiagram"
  | "sequence"
  | "pie"
  | "gantt"
  | "graph";

/**
 * الملف المرئي للمجال التدريسي (Phase 7 — Visual Learning Engine):
 * - defaultType: نوع الرسم الافتراضي عند طلب مرئي دون تحديد نوع.
 * - alternates: أنواع بديلة ملائمة للمجال (للاختيار حسب طلب الطالب).
 * - requireDisclaimer: المحتوى الطبي/العلمي الوصفي ⇒ الشعار الإلزامي
 *   «توضيحي تعليمي — ليس مرجعًا» (قاعدة الدقة، وثيقة Phase 7).
 */
export interface DomainVisualProfile {
  defaultType: VisualDiagramType;
  alternates?: VisualDiagramType[];
  requireDisclaimer?: boolean;
}

/* -------------------------------------------------------------------------- */
/* السجل الأولي — أمثلة غير مغلقة، إضافة مجال = إدخال جديد بدون لمس العقل     */
/* -------------------------------------------------------------------------- */

export const DOMAIN_TEACHING_PROFILES: DomainTeachingProfile[] = [
  {
    id: "programming",
    signals: ["كود", "برمج", "برمجة", "خوارزم", "خوارزميات", "هياكل بيانات", "بنية بيانات", "recursion", "debug", "compile", "compiler", "بايثون", "python", "javascript", "java", "typescript", "c++", "c#", "php", "sql", "react", "node.js", "html", "css", "loop", "حلقة تكرار", "exception", "syntax", "api", "framework", "git", "كلاس", "oop", "object oriented", "مترجم", "script", "stack", "queue", "linked list", "structured"],
    directive: "💻 تدريس البرمجة: اشرح بالكود أولًا — مثال قصير قابل للتشغيل قبل النظرية. تتبّع التنفيذ سطرًا بسطر على مدخل حقيقي، وعلّم الطالب الـ debugging كمنهج. المصطلحات والكود بالإنجليزي كما هي مع شرح عربي فوري. اختم بمهمة صغيرة يطبّقها بنفسه.",
    // Phase 7 (V1): تتبع التنفيذ خطوة بخطوة ⇒ flowchart؛ التسلسل الزمني للاستدعاءات ⇒ sequence.
    visual: {
      defaultType: "flowchart",
      alternates: ["sequence", "mindmap"],
      requireDisclaimer: false,
    },
  },
  {
    id: "math",
    signals: ["رياضيات", "معادلة", "معادلات", "تكامل", "مشتقة", "متفاضل", "جبر", "هندسة تحليلية", "مصفوفة", "مصفوفات", "احتمال", "احتمالات", "إحصاء", "احصاء", "نهايات", "متتالية", "مثلثات", "trigonometry", "calculus", "algebra", "matrix", "derivative", "integral", "theorem", "نظرية", "إثبات", "برهان", "قانون", "القوانين الرياضية", "المعادلة"],
    directive: "🧮 تدريس الرياضيات: قانون ← اشتقاق ← خطوات مرقمة ← تحقق بالتعويض. لا تقفز خطوة: وضّح سبب كل خطوة ولماذا يجيزها. استخدم الصياغة الرمزية نظيفة ومتسقة، واختم بمسألة شبيهة يحلها الطالب بنفسه للتأكد من الفهم.",
    // Phase 7 (V1): خطوات الحل مرقمة ⇒ flowchart؛ الرسوم الكمية (xychart) ⇒ graph.
    visual: {
      defaultType: "flowchart",
      alternates: ["graph", "mindmap"],
      requireDisclaimer: false,
    },
  },
  {
    id: "medicine",
    signals: ["طب", "طبية", "تشريح", "فسيولوجي", "باثولوجي", "أمراض", "مرضي", "أعراض", "تشخيص", "فرماكولوجي", "دوائي", "علاج", "مريض", "سريري", "anatomy", "physiology", "pathology", "pharmacology", "clinical", "symptom", "diagnosis", "مناعي", "مناعة", "علم المناعة", "لقاح", "vaccine", "immun", "histology", "بكتيريا", "فيروس", "myocardial", "infarction", "heart attack"],
    directive: "🩺 تدريس الطب: الآلية قبل الحفظ — سبب ← أعراض ← علاج. اكتب المصطلح الإنجليزي ثم معناه العربي فورًا، مع حالة سريرية قصيرة كمثال وخطوة تحقق. الشرح تعليمي وليس تشخيصًا؛ استند للمصدر وقول لو النص غير واضح.",
    // Phase 7 (V1): آلية المرض تسلسل سببي ⇒ flowchart؛ المحتوى الطبي ⇒ الشعار الإلزامي (قاعدة الدقة).
    visual: {
      defaultType: "flowchart",
      alternates: ["mindmap", "timeline"],
      requireDisclaimer: true,
    },
  },
  {
    id: "law",
    signals: ["قانون", "قانونية", "قانون مدني", "قانون جنائي", "قانون العمل", "المواد القانونية", "المحكمة", "القاضي", "العقد", "التشريع", "اللائحة", "الدستور", "مبدأ قانوني", "law", "legal", "article", "civil law", "criminal law", "constitution", "court", "contract", "legislation"],
    directive: "⚖️ تدريس القانون: القاعدة ← المادة أو القانون ← الاختصاص والزمن ← الاستثناءات. اعتمد على المصدر الرسمي أو محتوى الطالب واذكر المصدر. الشرح تعليمي وليس استشارة قانونية؛ لو النص أو تحديثه غير واضح قول ذلك من غير تخمين.",
  },
  {
    id: "networking",
    signals: ["شبكات", "network", "روتر", "راوتر", "router", "سويتش", "switch", "tcp", "udp", "ip address", "subnet", "subnetting", "dns", "dhcp", "osi", "packet tracer", "cisco", "lan", "wan", "vlan", "routing", "switching", "topology", "بروتوكول", "nat", "ipv4", "ipv6", "port forwarding"],
    directive: "🌐 تدريس الشبكات: اشرح بسيناريو رحلة الحزمة (packet journey) — من أين إلى أين تمر ومن يعالجها عند كل قفزة. اعرض الأوامر الفعلية (ping / ipconfig / show)، واربط كل بروتوكول بطبقته في الـ OSI. المصطلحات مثل Routing وTCP تفضل بالإنجليزي مع شرح عربي فوري ومثال.",
    // Phase 7 (V1): رحلة الحزمة/topology ⇒ flowchart؛ التفاعل بين الأجهزة (بروتوكولات) ⇒ sequence.
    visual: {
      defaultType: "flowchart",
      alternates: ["sequence", "mindmap"],
      requireDisclaimer: false,
    },
  },
  {
    id: "cybersecurity",
    signals: ["أمن سيبراني", "امن سيبراني", "سيبراني", "اختراق", "hacker", "hacking", "pentest", "malware", "phishing", "تشفير", "encryption", "cryptography", "ثغرة", "vulnerability", "exploit", "sql injection", "xss", "forensics", "hashing", "جدران حماية", "firewall rules"],
    directive: "🛡️ تدريس الأمن السيبراني: سيناريو هجوم ← أثره ← الدفاع منه خطوة بخطوة. الشرح داخل بيئة آمنة معزولة (Labs افتراضية) فقط، وبدون أي خطوات تنفيذ حقيقية على أنظمة لا تملكها. مصطلحات التهديدات بالإنجليزي، مع أمثلة توضيحية مبسطة للـ payloads.",
    // Phase 7 (V1): سيناريو هجوم/دفاع كخطوات شرطية ⇒ flowchart؛ تبادل الطلبات بين المهاجم والنظام ⇒ sequence.
    visual: {
      defaultType: "flowchart",
      alternates: ["sequence", "mindmap"],
      requireDisclaimer: false,
    },
  },
  {
    id: "physics",
    signals: ["فيزياء", "قوانين نيوتن", "تسارع", "زخم", "كهرومغناطيسي", "كهرباء ساكنة", "موجات", "بصريات", "ديناميكا", "فيزيائية", "physics", "velocity", "acceleration", "كمية التحرك", "طاقة حركية", "موجة"],
    directive: "⚛️ تدريس الفيزياء: ابدأ بالظاهرة كما تُلاحظ في الواقع، ثم القانون، ثم وحداته، ثم المسألة. تحقق من الوحدات في كل خطوة، وارسم الوضع (مخطط نصي أو mermaid) عند الحاجة، واربط القانون بتطبيق حياتي واحد على الأقل.",
    // Phase 7 (V1): الوضع والمسار (ظاهرة ← قانون ← حل) ⇒ flowchart؛ القيم الكمية ⇒ graph. محتوى علمي وصففي ⇒ الشعار.
    visual: {
      defaultType: "flowchart",
      alternates: ["graph", "mindmap"],
      requireDisclaimer: true,
    },
  },
  {
    id: "chemistry",
    signals: ["كيمياء", "تفاعلات", "تفاعل", "جدول دوري", "أكسدة", "اختزال", "حمض", "أحماض", "حموض", "molecule", "ذرة", "ذري", "رابطة", "كيميائية", "عضوية", "chemistry", "alkane", "ester", "كيميائي"],
    directive: "⚗️ تدريس الكيمياء: اشرح بالمعادلة المتوازنة + الآلية خطوة بخطوة، ووضّح حالات الأكسدة والروابط المتكونة. اربط التفاعل بتطبيق صناعي أو حياتي، وانتبه لسلامة التجارب — صِفها دون توجيه لخطوات خطرة.",
    // Phase 7 (V1): آلية التفاعل خطوة بخطوة (معيار الخروج: كيمياء ⇒ تفاعل) ⇒ flowchart؛ تصنيف الروابط/المجموعات ⇒ classDiagram. محتوى علمي ⇒ الشعار.
    visual: {
      defaultType: "flowchart",
      alternates: ["mindmap", "classDiagram"],
      requireDisclaimer: true,
    },
  },
  {
    id: "languages",
    signals: ["نحو", "صرف", "بلاغة", "إعراب", "grammar", "tense", "vocabulary", "مفردات", "ترجمة", "translation", "conjugation", "تصريف", "جملة شرطية", "passive voice", "active voice", "قواعد اللغة", "لغة إنجليزية"],
    directive: "🗣️ تدريس اللغات: قاعدة واحدة في كل رسالة مع 3 أمثلة متدرجة (جملة صحيحة / خطأ شائع / من الحياة). صحّح أخطاء الطالب بلطف مع القاعدة وراء كل تصحيح، واختم بجملة يكتبها الطالب بنفسه لتطبيق القاعدة.",
  },
  {
    id: "history",
    signals: ["تاريخ", "حرب", "ثورة", "حضارة", "سلالة", "معركة", "استعمار", "ملوك", "خلافة", "history", "empire", "revolution", "قرن", "عصور"],
    directive: "📜 تدريس التاريخ: تسلسل زمني واضح (خط زمني بـ mermaid عند الحاجة) — الأسباب قبل الأحداث والنتائج بعدها. اربط الأحداث ببعضها كسبب ونتيجة، وقارن بين وجهات النظر عند اختلاف الروايات، ووضّح لماذا يُذكر الحدث في الامتحانات عادة.",
  },
  {
    id: "business",
    signals: ["إدارة أعمال", "اقتصاد", "تسويق", "محاسبة", "مالية", "عرض وطلب", "استثمار", "management", "economics", "marketing", "accounting", "finance", "business", "خطة عمل", "دراسة جدوى", "مبيعات", "رأس المال", "ناتج محلي", "أرباح"],
    directive: "📊 تدريس الإدارة والاقتصاد: حالة عملية قصيرة أولًا، ثم المفهوم/النموذج، ثم تحليل القرار بأثره (تكلفة / عائد / خطر). استخدم أرقامًا توضيحية وجداول مقارنة، واختم بسؤال تطبيقي من واقع السوق يربط النظرية بالواقع.",
  },
];

/** معرفات المجالات — للقياس والاختبارات. */
export const TEACHING_DOMAIN_IDS = DOMAIN_TEACHING_PROFILES.map((p) => p.id);

export function getDomainProfile(id: string): DomainTeachingProfile | null {
  return DOMAIN_TEACHING_PROFILES.find((p) => p.id === id) ?? null;
}

/**
 * Phase 7 (V1) — الملف المرئي لمجال محدد. نقي وصفر تكلفة.
 * مجال بلا visual أو معرف مجهول ⇒ null (لا توجيه مرئي — سلوك آمن).
 */
export function getVisualProfile(id: string): DomainVisualProfile | null {
  return getDomainProfile(id)?.visual ?? null;
}

/* -------------------------------------------------------------------------- */
/* مطابقة الإشارات — حدود كلمات محافظة ضد الإيجابيات الكاذبة                  */
/* -------------------------------------------------------------------------- */

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * يبني regex لإشارة واحدة بحسب نوع حروفها:
 * - عربية: حدود كلمات من الجهتين + السماح بسوابق الوص الشائعة
 *   (ال التعريف، و/ب/ف/ك، والتطويل «الـ»).
 *   F2 (Golden Phase 10): الحدود حروف عربية فقط — علامات الترقيم العربية
 *   (؟ U+061F، ، U+060C، ؛ U+061B) تقع داخل نطاق الكتلة العربية وتقع قبل
 *   الكلمة مباشرة فتمنع مطابقتها زورًا («اللقاح؟» لم تُطابق).
 * - لاتينية: حد قبل الكلمة فقط (تقبل اللواحق: network → networks/networking).
 * الإشارة متعددة الكلمات وزنها 2 — هي بذاتها دليل أقوى.
 */
/** حروف عربية فقط (بلا علامات ترقيم الكتلة العربية ولا التشكيل) لحدود الكلمة. */
const ARABIC_LETTER_CLASS = "\\u0621-\\u064A\\u0640\\u0671-\\u06D3";

function buildSignalRegex(signal: string): { regex: RegExp; weight: number } {
  const escaped = escapeRegExp(signal);
  const isArabic = /[\u0600-\u06FF]/.test(signal[0]);
  const isLatin = /[a-z0-9+#.]/i.test(signal[0]);
  let pattern: string;
  if (isArabic) {
    // ⚠️ الـ quantifier على مجموعة كاملة: «ال?» كان بيطبق على ل فقط فأفشل «طب» المجردة.
    pattern = `(?<![${ARABIC_LETTER_CLASS}])(?:[وفبك]ال|ال|[وفبك])?\\u0640?${escaped}(?![${ARABIC_LETTER_CLASS}])`;
  } else if (isLatin) {
    pattern = `(?<![A-Za-z0-9])${escaped}`;
  } else {
    pattern = escaped;
  }
  const weight = signal.includes(" ") ? 2 : 1;
  return { regex: new RegExp(pattern, "i"), weight };
}

interface CompiledSignal {
  signal: string;
  regex: RegExp;
  weight: number;
}

/** تجميع مسبق (lazy) — يُبنى مرة واحدة عند أول استدعاء. */
let compiledRegistry: Map<string, CompiledSignal[]> | null = null;
function getCompiledRegistry(): Map<string, CompiledSignal[]> {
  if (!compiledRegistry) {
    compiledRegistry = new Map();
    for (const profile of DOMAIN_TEACHING_PROFILES) {
      // ترتيب تنازلي بالطول: الإشارة الأطول أولًا عشان «subnetting» تُحتسب
      // بدل «subnet» المتداخلة داخلها (منع العد المزدوج للمتداخل).
      const sorted = [...profile.signals].sort((a, b) => b.length - a.length);
      compiledRegistry.set(
        profile.id,
        sorted.map((signal) => ({ signal, ...buildSignalRegex(signal) })),
      );
    }
  }
  return compiledRegistry;
}

interface ProfileMatch {
  profileId: string;
  /** مجموع أوزان الإشارات المتطابقة (متعددة الكلمات = 2). */
  weight: number;
  matchedSignals: string[];
}

function matchProfileSignals(text: string): Map<string, ProfileMatch> {
  const registry = getCompiledRegistry();
  const matches = new Map<string, ProfileMatch>();
  const normalized = (text ?? "").toLowerCase();
  if (!normalized.trim()) return matches;
  for (const [profileId, signals] of registry) {
    const matched: string[] = [];
    for (const s of signals) {
      if (!s.regex.test(normalized)) continue;
      // منع العد المزدوج للمتداخل: «subnet» جوه «subnetting» لا تُحتسب مرتين —
      // الإشارة الأطول (المفحوصة أولًا بالترتيب) تكفي.
      const overlapped = matched.some((m) => m.includes(s.signal) || s.signal.includes(m));
      if (!overlapped) matched.push(s.signal);
    }
    if (matched.length > 0) {
      const weight = matched.reduce((sum, sig) => sum + (sig.includes(" ") ? 2 : 1), 0);
      matches.set(profileId, { profileId, weight, matchedSignals: matched });
    }
  }
  return matches;
}

/** أفضل تطابق في نص حر — يتطلب حد الإشارات؛ التعادل ⇒ null (غموض). */
function bestProfileFromText(text: string, minWeight: number): ProfileMatch | null {
  const matches = [...matchProfileSignals(text).values()].filter((m) => m.weight >= minWeight);
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.weight - a.weight);
  if (matches.length > 1 && matches[0].weight === matches[1].weight) return null; // غموض
  return matches[0];
}

/* -------------------------------------------------------------------------- */
/* الحسم الثلاثي: explicitDomain / messageDomain / resolvedDomain             */
/* -------------------------------------------------------------------------- */

export type DomainSource = "explicit_subject" | "lesson_context" | "message_signals" | "none";
export type DomainConfidence = "high" | "medium" | "low";

export interface DomainSignals {
  /** رسالة الطالب الحالية — المصدر الوحيد للكشف الحر. */
  message: string;
  /** مواد الطالب الصريحة (study_configs.subject / profiles.subjects) — بيانات سيرفر. */
  explicitSubjects?: string[] | null;
  /** الدرس/الملف المفتوح حاليًا (topic الدرس الحالي) — بيانات سيرفر. */
  lessonContext?: string | null;
  /**
   * تخصص الطالب (profiles.study_field) — **خلفية فقط**: لا يُنشئ مجالًا ولا
   * يفرض طريقة تدريس؛ يؤكد فقط مجالًا اكتُشف بالفعل من الرسالة.
   */
  studyField?: string | null;
}

export interface DomainResolution {
  /** معرف المجال المحسوم — null = تدريس عام (سلوك آمن مثل اليوم). */
  domain: string | null;
  source: DomainSource;
  confidence: DomainConfidence;
  /** سبب الحسم — للتشخيص والقياس، لا يُعرض للطالب. */
  reason: string;
  /** مجال بيانات المادة/الدرس الصريحة (قد يختلف عن المحسوم). */
  explicitDomain: string | null;
  /** مجال مستنتج من الرسالة (قد يختلف عن المحسوم). */
  messageDomain: string | null;
  /** الإشارات المتطابقة من الرسالة — للقياس والتشخيص. */
  matchedSignals: string[];
}

/**
 * أسماء مواد صريحة ليها معنى مختلف عن الإشارة العامة.
 * «قانون» وحده قد يكون رياضيات أو قانونًا، فأسم المادة الصريحة تحسم بدل التخمين.
 */
const EXACT_SUBJECT_DOMAIN_ALIASES: Record<string, string> = {
  "القانون": "law",
  "قانون": "law",
  "law": "law",
  "legal": "law",
};

/** كشف المجال — نقي، صفر تكلفة، يعمل على كل رسالة. */
export function detectDomain(signals: DomainSignals): DomainResolution {
  const subjects = (signals.explicitSubjects ?? []).filter((s) => typeof s === "string" && s.trim());

  // 1) المجال الصريح من بيانات السيرفر — **الدرس الحالي أولًا** (هو السياق
  //    اللحظي المفتوح قدام الطالب) ثم المادة كخلفية، إشارة واحدة تكفي.
  let explicitDomain: string | null = null;
  let explicitSource: DomainSource = "none";
  let explicitSignals: string[] = [];
  if (signals.lessonContext?.trim()) {
    const m = bestProfileFromText(signals.lessonContext, 1);
    if (m) {
      explicitDomain = m.profileId;
      explicitSource = "lesson_context";
      explicitSignals = m.matchedSignals;
    }
  }
  if (!explicitDomain) {
    for (const subject of subjects) {
      const aliasDomain = EXACT_SUBJECT_DOMAIN_ALIASES[subject.trim().toLowerCase()];
      if (aliasDomain) {
        explicitDomain = aliasDomain;
        explicitSource = "explicit_subject";
        explicitSignals = [subject.trim()];
        break;
      }
      const m = bestProfileFromText(subject, 1);
      if (m) {
        explicitDomain = m.profileId;
        explicitSource = "explicit_subject";
        explicitSignals = m.matchedSignals;
        break;
      }
    }
  }

  // 2) مجال الرسالة — يتطلب حد الإشارات؛ كلمة واحدة لا تكفي أبدًا.
  const messageMatch = bestProfileFromText(signals.message, MESSAGE_SIGNALS_REQUIRED);
  const messageDomain = messageMatch?.profileId ?? null;

  // 3) الحسم: رسالة قوية تغلب المادة المختلفة، والإشارتان الضعيفتان لا تتجاوزانها.
  if (messageMatch) {
    const studyFieldConfirms =
      Boolean(signals.studyField?.trim()) &&
      matchProfileSignals(signals.studyField ?? "").has(messageMatch.profileId);
    if (explicitDomain && explicitDomain !== messageDomain) {
      if (messageMatch.weight >= MESSAGE_OVERRIDE_WEIGHT) {
        return {
          domain: messageDomain,
          source: "message_signals",
          confidence: "high",
          reason: `سؤال الرسالة الحالي عن ${messageDomain} (إشارات: ${messageMatch.matchedSignals.join("، ")}) — إشارات قوية تغلب مادة الطالب (${explicitDomain})`,
          explicitDomain,
          messageDomain,
          matchedSignals: messageMatch.matchedSignals,
        };
      }
      // الإشارات الضعيفة لا تتجاوز المادة الصريحة — لكن إشارة الرسالة تُذكر في السبب.
      return {
        domain: explicitDomain,
        source: explicitSource,
        confidence: "high",
        reason: `مادة الطالب الصريحة (${explicitDomain}: ${explicitSignals.join("، ")}) — إشارات رسالة ضعيفة نحو ${messageDomain} (وزن ${messageMatch.weight} < ${MESSAGE_OVERRIDE_WEIGHT}) لا تتجاوزها`,
        explicitDomain,
        messageDomain,
        matchedSignals: messageMatch.matchedSignals,
      };
    }
    const confidence: DomainConfidence =
      messageMatch.weight >= MESSAGE_OVERRIDE_WEIGHT || studyFieldConfirms ? "high" : "medium";
    return {
      domain: messageDomain,
      source: "message_signals",
      confidence,
      reason: `إشارات الرسالة (${messageMatch.matchedSignals.join("، ")})${studyFieldConfirms ? " + تأكيد تخصص الطالب" : ""}`,
      explicitDomain,
      messageDomain,
      matchedSignals: messageMatch.matchedSignals,
    };
  }

  if (explicitDomain) {
    return {
      domain: explicitDomain,
      source: explicitSource,
      confidence: "high",
      reason: `مؤكد من بيانات ${explicitSource === "explicit_subject" ? "المادة الصريحة" : "الدرس الحالي"} (${explicitSignals.join("، ")}) — الرسالة بدون إشارات مجال كافية`,
      explicitDomain,
      messageDomain,
      matchedSignals: [],
    };
  }

  return {
    domain: null,
    source: "none",
    confidence: "low",
    reason: "لا توجد مادة صريحة ولا إشارات رسالة كافية — تدريس عام",
    explicitDomain: null,
    messageDomain: null,
    matchedSignals: [],
  };
}

/**
 * توجيه المجال الجاهز للحقن (Phase 3.6.2) — نص الـ directive فقط أو null.
 * null ⇒ لا تُضاف أي تعليمات مجال (تدريس عام كسلوك اليوم).
 * يُستخدم من الـ routes فقط — مصدر البيانات سيرفر-سايد، والعميل لا يرسل شيئًا.
 */
export function resolveDomainDirective(signals: DomainSignals): string | null {
  const resolution = detectDomain(signals);
  if (!resolution.domain) return null;
  return getDomainProfile(resolution.domain)?.directive ?? null;
}

/* -------------------------------------------------------------------------- */
/* Level Directive (Phase 3.6.3) — تكييف المستوى بدليل موثوق فقط              */
/* -------------------------------------------------------------------------- */

/** الحد الأقصى لتوجيه المستوى (حرفًا). */
export const LEVEL_DIRECTIVE_MAX_CHARS = 200;

/** إتقان أقل من هذه النسبة المئوية ⇒ ابدأ من الأساس (50% لا تفعّل — قرار المستخدم). */
export const MASTERY_DIRECTIVE_THRESHOLD = 50;

/** أقصى عمر مقبول لبيانات الإتقان — الأقدم أو غير مؤرخة لا تُعتمد كحقيقة. */
export const WEAKNESS_MAX_AGE_DAYS = 90;

export interface WeaknessSignal {
  /** اسم الموضوع كما هو في user_weaknesses.topic_name (بيانات سيرفر). */
  topic: string;
  /** نسبة الإتقان — 0-1 (نسبة القاعدة) أو 0-100. null ⇒ لا دليل إتقان (مرفوض دائمًا). */
  mastery: number | null;
  /** تاريخ آخر تحديث ISO — الغائب أو القديم ⇒ لا يُعتمد (لا حاجة لتحديث حديث). */
  updatedAt: string | null;
}

export interface LevelSignals {
  message: string;
  /** نقاط الضعف من user_weaknesses — بيانات سيرفر فقط. */
  weaknesses?: WeaknessSignal[] | null;
  /** المرحلة الدراسية — لضبط عمق المصطلحات فقط، لا تغير المستوى آليًا. */
  stage?: string | null;
  /** الزمن المرجعي (ms) — للاختبار؛ الافتراضي Date.now(). */
  now?: number;
}

/** كلمات ربط لا تدل على موضوع بذاتها. */
const LEVEL_STOPWORDS = new Set(["في", "من", "على", "عن", "الى", "إلى", "مع", "و", "أو", "او", "the", "of", "in", "and"]);

function masteryPercent(m: number): number {
  // القاعدة تخزن نسبة 0-1 (check constraint) — نقبل 0-100 احتياطًا.
  return m <= 1 ? m * 100 : m;
}

/**
 * ربط موضوع الضعف بسؤال الطالب — محافظ عمدًا (الشك ⇒ لا تفعيل):
 * - ظهور كل الكلمات المعنوية للموضوع ⇒ ربط.
 * - أو ظهور كلمة واحدة تربط فقط لو هي الأطول **بوضوح** (أكثر تحديدًا من الباقي) —
 *   عند التعادل في الطول (مثل «معادلات»/«تفاضلية») الكلمة وحيدة ملتبسة ⇒ يشترط العبارة كاملة.
 * - بلا تصريفات أو مرادفات تخمينية: «subnets» لا تربط «Subnetting»، و«المشتقة» لا تربط «المشتقات».
 *
 * 🎓📈 Phase 10 — مُصدَّرة أيضًا لعدادات نطاق الإتقان (S5): نفس منطق الربط
 * المحافظ بالضبط لعدّاد masteryBand في recordAdaptiveOutcome (unified-ai
 * route) — مصدر منطق واحد، لا نسخة منفصلة.
 */
export function topicLinkedToMessage(message: string, topic: string): boolean {
  const words = topic
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((w) => w.replace(/^(?:[وفبك]?ال)/, ""))
    .filter((w) => w.length >= 3 && !LEVEL_STOPWORDS.has(w))
    .sort((a, b) => b.length - a.length);
  if (words.length === 0) return false;
  const present = words.filter((w) => message.includes(w));
  if (present.length === words.length) return true; // العبارة كاملة ظاهرة.
  if (present.length === 0) return false;
  const longestLen = words[0].length;
  const isUniqueLongest = words.filter((w) => w.length === longestLen).length === 1;
  return isUniqueLongest && present.includes(words[0]);
}

/**
 * توجيه المستوى (Phase 3.6.3) — يُفعَّل فقط بثلاثة شروط مجتمعة:
 * نقطة ضعف مرتبطة بموضوع السؤال نفسه + إتقان معروف (مastery فقط — error_count
 * وحده لا يُقبل أبدًا لأنه لا يدخل الدالة أصلًا) + حديث ضمن WEAKNESS_MAX_AGE_DAYS.
 * الإتقان < 50% ⇒ ابدأ من الأساس. المرحلة تضبط عمق المصطلحات فقط.
 * لا بيانات مناسبة ⇒ null (لا توجيه). نقي وصفر تكلفة — لا يكتب في الذاكرة.
 */
export function buildLevelDirective(signals: LevelSignals): string | null {
  const message = (signals.message ?? "").toLowerCase();
  if (!message.trim() || !signals.weaknesses?.length) return null;
  const now = signals.now ?? Date.now();

  // ربط الضعف بموضوع السؤال: أطول كلمة معنوية من اسم الموضوع تظهر في الرسالة —
  // ضعف في موضوع آخر بنفس المادة لا يُربط أبدًا (قرار المستخدم).
  let linked: { topic: string; percent: number } | null = null;
  for (const w of signals.weaknesses) {
    const topic = (w.topic ?? "").trim();
    if (topic.length < 3 || typeof w.mastery !== "number" || !Number.isFinite(w.mastery)) continue;
    // الحداثة: بدون تاريخ صالح أو أقدم من الحد ⇒ لا تُعتمد.
    const updated = w.updatedAt ? Date.parse(w.updatedAt) : NaN;
    if (!Number.isFinite(updated) || now - updated > WEAKNESS_MAX_AGE_DAYS * 24 * 60 * 60 * 1000) continue;
    const keywordLinked = topicLinkedToMessage(message, topic);
    if (!keywordLinked) continue;
    const percent = masteryPercent(w.mastery);
    if (percent >= MASTERY_DIRECTIVE_THRESHOLD) continue;
    if (!linked || percent < linked.percent) linked = { topic, percent };
  }
  if (!linked) return null;

  const stageNote = signals.stage?.trim() ? ` اضبط عمق المصطلحات على مرحلة «${signals.stage.trim()}».` : "";
  return `📚 عندك ضعف مسجل في «${linked.topic}» (إتقان ${Math.round(linked.percent)}%) وسؤالك عنه: ابدأ من الأساس، لا تفترض معرفة سابقة، واشرح كل مصطلح أول ظهور.${stageNote}`.slice(0, LEVEL_DIRECTIVE_MAX_CHARS);
}
