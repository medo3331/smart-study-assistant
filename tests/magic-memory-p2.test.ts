// tests/magic-memory-p2.test.ts
//
// 🧠 المرحلة 3 — الذاكرة المتطورة: المستخرج الموثوق + الاسترجاع بالصلة
//    + السقف. الأجزاء النقية (parser/الترتيب/التطبيع) بدون شبكة، والحفظ
//    مع Supabase fake (نفس منهج lib/magic/__tests__/memory.test.ts).

import { describe, it, expect, vi } from "vitest";
import {
  DURABLE_MEMORY_CAP,
  MEMORY_EXTRACTION_SYSTEM,
  normalizeArabicTokens,
  parseMemoryExtraction,
  rankMemories,
  storeDurableMemories,
} from "@/lib/magic/memory";

describe("normalizeArabicTokens", () => {
  it("يطبّع الهمزات والتاء المربوطة والياء", () => {
    const a = normalizeArabicTokens("أحتاج إلى إيجاد أحمره");
    const b = normalizeArabicTokens("احتاج الى ايجاد احمره");
    expect(a).toEqual(b);
  });

  it("يشيل التشكيل والترقيم", () => {
    expect(normalizeArabicTokens("الرِّياضِيَّات!،")).toContain("الرياضيات");
  });
});

describe("parseMemoryExtraction", () => {
  it("يقرأ JSON خام صالح", () => {
    const out = parseMemoryExtraction('[{"kind":"goal","value":"عايز يجيب الدرجة النهائية في الرياضيات"}]');
    expect(out).toEqual([{ kind: "goal", value: "عايز يجيب الدرجة النهائية في الرياضيات" }]);
  });

  it("يقرأ JSON داخل سور كود", () => {
    const out = parseMemoryExtraction('تم:\n```json\n[{"kind":"schedule","value":"امتحان الأحياء يوم الخميس"}]\n```');
    expect(out).toEqual([{ kind: "schedule", value: "امتحان الأحياء يوم الخميس" }]);
  });

  it("يرفض أنواع غير مسموحة وقيم قصيرة جدًا", () => {
    const out = parseMemoryExtraction(
      '[{"kind":"hack","value":"x"},{"kind":"fact","value":"ا"}]'
    );
    expect(out).toEqual([]);
  });

  it("يسقف على 3 ويشيل المكرر", () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({ kind: "fact", value: `حقيقة رقم ${i} طويلة كفاية` }));
    rows.push({ kind: "fact", value: "حقيقة رقم 0 طويلة كفاية" });
    const out = parseMemoryExtraction(JSON.stringify(rows));
    expect(out.length).toBe(3);
  });

  it("يرد فاضي أو مش JSON ⇒ مفيش ذكريات", () => {
    expect(parseMemoryExtraction("")).toEqual([]);
    expect(parseMemoryExtraction("أنا مش فاهم السؤال")).toEqual([]);
  });

  it("النظام يمنع سياق الجلسة — أنواع recent مستبعدة من المستخرج", () => {
    expect(MEMORY_EXTRACTION_SYSTEM).toContain("بيحفظهم نظام آخر");
  });
});

describe("rankMemories", () => {
  const now = Date.now();
  const iso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();

  it("الأكثر صلة بالسؤال بيجي الأول حتى لو أقدم", () => {
    const ranked = rankMemories(
      [
        { kind: "fact", value: "بيذاكر في الكافيهات", updated_at: iso(1) },
        { kind: "weak_topic", value: "واقف عند المعادلات التفاضلية", updated_at: iso(20) },
      ],
      "ساعدني في المعادلات التفاضلية",
      2
    );
    expect(ranked[0].value).toContain("المعادلات");
  });

  it("وزن النوع: الهدف والضعف أثقل من الحقيقة العادية", () => {
    const ranked = rankMemories(
      [
        { kind: "fact", value: "بيحب الشاي", updated_at: iso(0) },
        { kind: "goal", value: "عايز ياخد النهائي في الكيميا", updated_at: iso(0) },
      ],
      "إيه رأيك أذاكر إيه النهارده؟",
      2
    );
    expect(ranked[0].kind).toBe("goal");
  });

  it("يرتب بالحدود المطلوبة", () => {
    const memories = Array.from({ length: 10 }, (_, i) => ({ kind: "fact", value: `حقيقة ${i}`, updated_at: iso(i) }));
    expect(rankMemories(memories, "حقيقة", 3).length).toBe(3);
  });
});

describe("storeDurableMemories — Supabase fake", () => {
  const makeFake = (count = 0) => {
    const calls: { table: string; op: string; payload?: unknown; filters?: unknown }[] = [];
    const fake = {
      from(table: string) {
        const builder: Record<string, unknown> = {};
        const chain = (op: string, payload?: unknown) => {
          calls.push({ table, op, payload });
          return Promise.resolve({ data: null, error: null });
        };
        builder.upsert = (payload: unknown) => chain("upsert", payload);
        builder.select = () => {
          calls.push({ table, op: "count" });
          const b: Record<string, unknown> = {
            eq: () => b,
            in: () => b,
            order: () => b,
            limit: () => b,
          };
          // count query بياخد count، وoldest query بياخد data — من نفس الرد.
          b.then = (res: (v: unknown) => unknown) =>
            Promise.resolve({ count, data: oldestRows, error: null }).then(res);
          return b;
        };
        builder.delete = () => {
          const b: Record<string, unknown> = {};
          b.eq = (col: string, val: unknown) => {
            const last = calls[calls.length - 1];
            if (last?.op === "delete_row") Object.assign(last.filters ??= {}, { [col]: val });
            else calls.push({ table, op: "delete_row", filters: { [col]: val } });
            return b;
          };
          b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(res);
          calls.push({ table, op: "delete_row", filters: {} });
          return b;
        };
        return builder;
      },
    };
    // الـ limit(excess) الحقيقي — الـ fake بيرجّع 3 صفوف أقدم فقط.
    const oldestRows = Array.from({ length: 3 }, (_, i) => ({ kind: "fact", value: `قديمة ${i}`, updated_at: "2020-01-01" }));
    return { fake, calls };
  };

  it("يعمل upsert بالصفوف الصالحة فقط (بدون أنواع الجلسة)", async () => {
    const { fake, calls } = makeFake();
    await storeDurableMemories(fake as never, "u1", [
      { kind: "goal", value: "هدف حقيقي" },
      { kind: "recent_subject", value: "مش من حق المستخرج" },
    ]);
    const upsert = calls.find((c) => c.op === "upsert");
    expect(upsert).toBeDefined();
    expect((upsert!.payload as { kind: string }[]).length).toBe(1);
    expect((upsert!.payload as { kind: string }[])[0].kind).toBe("goal");
  });

  it("مفيش مرشحين ⇒ صفر كتابة", async () => {
    const { fake, calls } = makeFake();
    await storeDurableMemories(fake as never, "u1", []);
    expect(calls.length).toBe(0);
  });

  it("فوق السقف بينفّذ حذف للأقدم", async () => {
    const consoleSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const excess = 3;
    const { fake, calls } = makeFake(DURABLE_MEMORY_CAP + excess);
    await storeDurableMemories(fake as never, "u1", [{ kind: "fact", value: "جديدة تمامًا" }]);
    const deletes = calls.filter((c) => c.op === "delete_row");
    expect(deletes.length).toBe(excess);
    consoleSpy.mockRestore();
  });
});
