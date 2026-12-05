import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { PARTS_DONE_KEY_PREFIX, readPartsDone, setPartDone } from "@/lib/lesson/parts-done";

const DAY_ID = "day-test-1";

// بيئة الاختبار node — نحاكي localStorage + window بنفس العقد (get/set/remove/clear).
const store = new Map<string, string>();
beforeAll(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
      clear: () => void store.clear(),
    },
  });
  // الدوال بتتحقق من typeof window (SSR-safe) — نوفّره في بيئة الاختبار.
  Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
});

afterEach(() => {
  localStorage.clear();
});

describe("parts-done (فهمت الجزء — أقسام الشرح)", () => {
  it("قراءة فاضية بدون تخزين", () => {
    expect(readPartsDone(DAY_ID)).toEqual([]);
  });

  it("تعليم قسم ثم قراءته", () => {
    setPartDone(DAY_ID, "sec-0-المقدمة", true);
    expect(readPartsDone(DAY_ID)).toEqual(["sec-0-المقدمة"]);
  });

  it("إلغاء التعليم يشيل القسم", () => {
    setPartDone(DAY_ID, "sec-1-x", true);
    setPartDone(DAY_ID, "sec-2-y", true);
    setPartDone(DAY_ID, "sec-1-x", false);
    expect(readPartsDone(DAY_ID)).toEqual(["sec-2-y"]);
  });

  it("معرّفات تالفة/فاضية تترفض", () => {
    setPartDone(DAY_ID, "", true);
    expect(readPartsDone(DAY_ID)).toEqual([]);
  });

  it("JSON تالف ⇒ []‎ بدون كسر", () => {
    localStorage.setItem(`${PARTS_DONE_KEY_PREFIX}${DAY_ID}`, "{تالف");
    expect(readPartsDone(DAY_ID)).toEqual([]);
  });
});
