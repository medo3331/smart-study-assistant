// tests/agent-pipeline-stream-contract.test.ts
//
// عقد حلقة تنفيذ الأدوات (Agent Loop) + البث الحقيقي — على مستوى المصدر
// (نفس نمط tests/chat-routes-identity.test.ts): بدون تشغيل route كامل.

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const route = fs.readFileSync(path.resolve(process.cwd(), "app/api/unified-ai/route.ts"), "utf8");
const client = fs.readFileSync(path.resolve(process.cwd(), "components/unified-ai/UnifiedChat.tsx"), "utf8");
const unifiedAi = fs.readFileSync(path.resolve(process.cwd(), "lib/unified-ai/unified-ai.ts"), "utf8");

describe("Agent Loop — حلقة تنفيذ الأدوات في route", () => {
  it("route يعرّف runAgentPipeline (استخراج + تنفيذ + grounding)", () => {
    expect(route).toContain("const runAgentPipeline");
    expect(route).toContain("extractAgentActions");
    expect(route).toContain("runAgentActions");
    expect(route).toContain("sanitizeArtifactsForPrompt");
  });

  it("الـ grounding جولة ثانية بنتائج الأدوات وبدون usage (idempotency)", () => {
    // جولة grounding: unifiedAI تانية بعد تنفيذ الأدوات — بلا usage.
    const pipeline = route.slice(route.indexOf("const runAgentPipeline"), route.indexOf("---- حفظ المحادثة"));
    expect(pipeline).toContain("informative");
    expect(pipeline).toContain("usage"); // التعليق يشرح الـ undefined
    // العمق الأقصى 2: جولة grounding واحدة — مفيش grounding داخل grounding.
    expect(route.match(/runAgentPipeline\(/g)?.length).toBeLessThanOrEqual(2);
  });

  it("المسار non-stream بيستخدم الـ pipeline بدل الكتلة القديمة", () => {
    expect(route).toContain("await runAgentPipeline(result)");
  });
});

describe("Streaming حقيقي — NDJSON", () => {
  it("unified-ai بيدعم onDelta وstream من المزوّد", () => {
    expect(unifiedAi).toContain("onDelta");
    expect(unifiedAi).toContain("stream_options");
    expect(unifiedAi).toContain("[DONE]");
  });

  it("route يرجّع NDJSON بأحداث delta/reset/done", () => {
    expect(route).toContain("application/x-ndjson");
    expect(route).toContain('{ type: "delta", text: visible }');
    expect(route).toContain('send({ type: "reset" })');
    expect(route).toContain('type: "done"');
    // البرانش شرطه: stream فقط للـ chat النصي بدون مرفقات/تكملة/امتحان.
    // الامتحان بيرجع JSON بعد تنفيذ الأداة عشان الإجابات الخام متتبثش.
    expect(route).toContain("wantsStream && !examRequestActive && continuationPart === 0 && !imageInput && !fileInput");
  });

  it("العميل يطلب stream ويستهلك الأحداث ويطلب stream في continuation؟ لا — continuation JSON", () => {
    expect(client).toContain('formData.append("stream", "1")');
    expect(client).toContain('resContentType.includes("ndjson")');
    expect(client).toContain("setStreamText");
    expect(client).toContain("applySuccess");
    // runContinuation يبني FormData جديد بدون stream — السيرفر مش بيعمل stream له
    const cont = client.slice(client.indexOf("runContinuation"), client.indexOf("const send"));
    expect(cont).not.toContain('formData.append("stream"');
    expect(cont).not.toContain('form.append("stream"');
  });
});
