// Phase 6 S5 + Phase 5 + Phase 7 — حارس ثابت على توصيلات unified-ai route
// (نمط phase4-untrusted-isolation: مراجعة مصدر الراوث بلا تشغيله).
//
// يثبت:
//  1) لا نسخ مكررة لصيغ بوابة البحث — التصدير من web-research.ts وحده.
//  2) البحث عبر runWebResearchGated قبل التجميع، وبلا أي معرّف من العميل.
//  3) كتلة المعرفة المعتمدة (KB) تدخل dataBlocks فقط ومع مجال محسوم — ولا
//     تظهر أبدًا خارج مسار untrustedEnvelope (نمط phase4-untrusted-isolation).
//  4) ctx.credits موصول للمسجّلين فقط (بوابة صور Phase 7).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const route = readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");
const webResearch = readFileSync(path.resolve(process.cwd(), "lib/ai/web-research.ts"), "utf8");

const assemblyIndex = route.indexOf("input.system = buildMagiclySystemPrompt");

describe("S5 — بوابة البحث والصيغ من مصدر واحد", () => {
  it("الراوث يستورد الصيغ من web-research.ts — لا تعريف محلي مكرر", () => {
    expect(route).toContain('import { EXPLICIT_WEB_RE, shouldWebSearch } from "@/lib/ai/web-research"');
    expect(route).not.toMatch(/const EXPLICIT_WEB_RE\s*=/);
    expect(route).not.toMatch(/const RECENCY_RE\s*=/);
    // التصدير موجود فعلًا في web-research.ts (التعليق يوثق اكتمال S5)
    expect(webResearch).toContain("export const EXPLICIT_WEB_RE");
    expect(webResearch).toContain("export const RECENCY_RE");
  });

  it("التنفيذ عبر runWebResearchGated — قبل التجميع وبلا معرّف من العميل", () => {
    const wiring = route.indexOf("runWebResearchGated(");
    expect(wiring).toBeGreaterThan(-1);
    expect(wiring).toBeLessThan(assemblyIndex);
    // نقطة أمنية من مراجعة التكامل: context.agentId القادم من العميل لا يدخل
    // في توصيل البحث — السقف سيرفر فقط بمعرّف داخلي ثابت.
    const callBlock = route.slice(wiring, wiring + 500);
    expect(callBlock).not.toContain("agentId");
    expect(callBlock).not.toContain("requestedAgentId");
    // البوابة تسبق النداء — مغلقة ⇒ لا عميل خدمة ولا نداء
    expect(route).toContain(
      'shouldWebSearch(userPromptForMemory, { explicitWeb, intent: intentResult.intent, kbHit: null })',
    );
    // المسار القديم المباشر زال
    expect(route).not.toContain("formatWebSearchBlock");
  });

  it("webBlock يدخل dataBlocks بنفس المسار والتسمية القديمة + WEB_CITATION_DIRECTIVE", () => {
    expect(route).toContain('label: "نتائج بحث الويب — مصدر خارجي"');
    expect(route).toContain("WEB_CITATION_DIRECTIVE");
  });
});

describe("Phase 5 — كتلة المعرفة المعتمدة: مع المجال فقط وداخل Zone 2 حصرًا", () => {
  it("كل استدعاء للاسترجاع مسبوق بفحص مجال محسوم سيرفريًا (لا مجال ⇒ لا استدعاء)", () => {
    const sites = [...route.matchAll(/retrieveApprovedKnowledgeBlock\(/g)].map((m) => m.index ?? -1);
    expect(sites.length).toBe(2); // المسجّل + الزائر — لا استدعاء ثالث
    for (const idx of sites) {
      const before = route.slice(Math.max(0, idx - 400), idx);
      expect(
        before.includes("adaptive.domain") || before.includes("guestDomainRes.domain"),
        `الاستدعاء عند ${idx} غير مسبوق بفحص مجال`,
      ).toBe(true);
    }
  });

  it("يمرر نص السؤال في مساري المسجّل والزائر لتفعيل Semantic Retrieval", () => {
    const calls = [...route.matchAll(/retrieveApprovedKnowledgeBlock\(/g)];
    expect(calls).toHaveLength(2);
    for (const match of calls) {
      const start = match.index ?? 0;
      expect(route.slice(start, start + 220)).toContain("query: prompt");
    }
  });

  it("الكتلة تدخل dataBlocks فقط — لا لصق بعد التجميع ولا حقن نصي خارج الغلاف", () => {
    // مسار المسجّل: push داخل dataBlocks قبل التجميع
    const kbPush = route.indexOf("if (kbBlock) dataBlocks.push(kbBlock);");
    expect(kbPush).toBeGreaterThan(-1);
    expect(kbPush).toBeLessThan(assemblyIndex);
    // مسار الزائر: دمج داخل dataBlocks الخاصة بالتجميع
    expect(route).toContain("...(guestKbBlock ? [guestKbBlock] : [])");
    // التسمية الرسمية تأتي من kb-types عبر buildKnowledgePromptBlock — لا نص
    // حرفي للكتلة في الراوث ⇒ لا يمكن لصقها في أي مسار آخر (حارس phase4).
    expect(route).not.toContain("معرفة معتمدة من قاعدة معرفة Magicly");
    // لا حقن نصي للكتلة في أي قالب input.system (نمط اللصق المُزال في 4.1) —
    // الكتلة بيانات Zone 2: مسارها الوحيد dataBlocks داخل untrustedEnvelope.
    expect(route).not.toMatch(/input\.system\s*=\s*`[^\n]*kbBlock/);
    expect(route).not.toMatch(/untrustedEnvelope\([^)]*kbBlock/);
  });
});

describe("Phase 7 — منفذ الكريدت لأداة الصورة", () => {
  it("ctx.credits موصول لكل من له userId (بما فيهم anonymous) ويعيد undefined لغيرهم", () => {
    // P0-2: الزوار المجهولون أصبحوا يدخلون البوابة (checkGuestRateLimit ثم
    // reserve ⇒ 429) بدلًا من استثناء كامل يسمح بتوليد مدفوع بلا حماية.
    expect(route).toContain(
      "credits: userId && supabase ? { supabase, userId, isAnonymous } : undefined",
    );
  });
});
