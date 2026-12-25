// tests/magic-greeting-variants.test.ts
//
// 🎭 محرك تنويع الترحيب — الطباع × الجنس × الحالة × البذرة.
// المطلوب: كل يوم جمل مختلفة، الجملة ثابتة طول اليوم، والجنس بيظبط الصيغ.

import { describe, it, expect } from "vitest";
import {
  buildGreetingLines,
  g,
  hashSeed,
  pick,
  periodFromHour,
  stateLine,
} from "@/lib/magic/greeting-variants";

const base = {
  styleId: "magic" as const,
  gender: null,
  seed: "user1|2026-07-20",
  hour: 8,
  displayName: "أحمد",
  state: { daysLeft: null, subject: null, missedDays: null, streak: 0, tasksCount: 0 },
};

describe("hashSeed / pick — التحديد بالبذرة", () => {
  it("نفس البذرة = نفس النتيجة دايمًا", () => {
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(pick(["أ", "ب", "ج"], "x")).toBe(pick(["أ", "ب", "ج"], "x"));
  });

  it("بذور مختلفة بتوزّع على أكتر من جملة (التنويع حقيقي)", () => {
    const pool = ["واحد", "اتنين", "تلاتة", "أربعة"];
    const hits = new Set(Array.from({ length: 40 }, (_, i) => pick(pool, `seed-${i}`)));
    expect(hits.size).toBeGreaterThanOrEqual(3);
  });

  it("pick على مجموعة فاضية = خطأ واضح", () => {
    expect(() => pick([], "x")).toThrow();
  });
});

describe("g — قوالب الجنس", () => {
  it("مذكر → الصيغة الأولى، مؤنث → التانية", () => {
    expect(g("{نورت|نورتي} يا {name}", "male").replaceAll("{name}", "أحمد")).toBe("نورت يا أحمد");
    expect(g("{نورت|نورتي} يا {name}", "female").replaceAll("{name}", "سارة")).toBe("نورتي يا سارة");
  });

  it("جنس غير محدد = الصيغة المذكرة (المحايدة)", () => {
    expect(g("{جاهز|جاهزة}؟", null)).toBe("جاهز؟");
  });

  it("قالب من غير علامات يرجع زي ما هو", () => {
    expect(g("صباح الخير يا {name}", "female").replaceAll("{name}", "سارة")).toBe("صباح الخير يا سارة");
  });
});

describe("periodFromHour", () => {
  it("صبح/ضهر/بالليل", () => {
    expect(periodFromHour(8)).toBe("morning");
    expect(periodFromHour(13)).toBe("afternoon");
    expect(periodFromHour(21)).toBe("evening");
    expect(periodFromHour(3)).toBe("evening");
    expect(periodFromHour(99)).toBe("evening");
  });
});

describe("buildGreetingLines — التنويع حسب الطباع واليوم", () => {
  it("الطباعات المختلفة بنبر مختلفة (الكابتن طاقة، الأستاذ هدوء، لولو حنان)", () => {
    const seed = "user1|2026-07-20";
    const cap = buildGreetingLines({ ...base, styleId: "captain", seed });
    const prof = buildGreetingLines({ ...base, styleId: "prof", seed });
    const buddy = buildGreetingLines({ ...base, styleId: "buddy", seed });
    // مش لازم نفس الجملة من كل شخصية
    expect(new Set([cap.greeting, prof.greeting, buddy.greeting]).size).toBeGreaterThanOrEqual(2);
  });

  it("بذرة يوم مختلف = جمل مختلفة غالبًا (متكررش نفس الكلمتين كل يوم)", () => {
    const greetings = new Set(
      Array.from({ length: 14 }, (_, i) =>
        buildGreetingLines({ ...base, seed: `user1|2026-07-${String(1 + i).padStart(2, "0")}` }).greeting,
      ),
    );
    expect(greetings.size).toBeGreaterThanOrEqual(3);
  });

  it("نفس البذرة = نفس الجملة طول اليوم (ثبات)", () => {
    const a = buildGreetingLines(base);
    const b = buildGreetingLines(base);
    expect(a.greeting).toBe(b.greeting);
  });

  it("الاسم بيتحط مكانه — وبدون اسم مفيش «يا» سايبة", () => {
    const withName = buildGreetingLines(base);
    expect(withName.greeting).toContain("أحمد");
    const noName = buildGreetingLines({ ...base, displayName: null });
    expect(noName.greeting).not.toContain("يا");
    expect(noName.greeting).not.toContain("{name}");
  });
});

describe("stateLine — الترحيب على حسب حالة الطالب", () => {
  it("امتحان قريب ← عدّاد الأيام أولًا", () => {
    const line = stateLine({ ...base.state, daysLeft: 2, subject: "الشبكات" }, null, base.seed);
    expect(line).toContain("2");
    expect(line).toContain("الشبكات");
  });

  it("غياب ← رجوع بدون لوم", () => {
    const line = stateLine({ ...base.state, missedDays: 5 }, null, base.seed);
    expect(line).toContain("5");
    expect(line).toMatch(/مفيش مشكلة|عادي|يلا نرجع/);
  });

  it("سلسلة حية ← احتفال بالنار", () => {
    const line = stateLine({ ...base.state, streak: 7 }, null, base.seed);
    expect(line).toContain("7");
    expect(line).toContain("🔥");
  });

  it("مهام مفتوحة ← توجيه للمهام", () => {
    const line = stateLine({ ...base.state, tasksCount: 4 }, null, base.seed);
    expect(line).toMatch(/مهام|مهمة/);
  });

  it("يوم هادي ← سؤال مفتوح", () => {
    const line = stateLine(base.state, null, base.seed);
    expect(line).toBeTruthy();
  });
});
