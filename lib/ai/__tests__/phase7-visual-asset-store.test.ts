// Phase 7 (V5) — اختبارات طبقة أصول المرئيات (بلا قاعدة حقيقية — موك فقط).
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildVisualAssetPath,
  buildVisualAssetRow,
  canonicalVisualKey,
  findVisualAssetByHash,
  hashVisualAsset,
  normalizeVisualText,
  saveVisualAsset,
} from "@/lib/ai/visual-asset-store";

/** موك SupabaseClient مصغّر يكفي عقد from/select/eq/maybeSingle/upsert — يرجع الصف المحفوظ بعد الـ upsert. */
function makeMockSupabase(existing: Record<string, unknown> | null = null) {
  let lastSaved: Record<string, unknown> | null = existing;
  const upsert = vi.fn().mockImplementation(async (row: Record<string, unknown>) => {
    lastSaved = row;
    return { error: null };
  });
  const maybeSingle = vi.fn().mockImplementation(async () => ({ data: lastSaved, error: null }));
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select, upsert });
  return { supabase: { from } as never, upsert, maybeSingle, eq, select, from };
}

describe("V5 — normalizeVisualText (تطبيع محدد)", () => {
  it("يزيل الحركات والتطويل", () => {
    expect(normalizeVisualText("الجَهَازُ الهَضْمِيّ")).toBe(normalizeVisualText("الجهاز الهضمي"));
  });

  it("يوحّد الألف والمقصورة", () => {
    expect(normalizeVisualText("أحمد إبراهيم آمال")).toBe(normalizeVisualText("احمد ابراهيم امال"));
    expect(normalizeVisualText("موضوعى")).toBe(normalizeVisualText("موضوعي"));
  });

  it("يطوي الفراغات المتعددة والأسطر ويقص الأطراف ويحول للصغير", () => {
    expect(normalizeVisualText("  Loop   \n Diagram  ")).toBe("loop diagram");
  });
});

describe("V5 — hash ثابت على المفتاح المطبع", () => {
  const base = { topic: "الجهاز الهضمي", type: "mindmap", detail: "medium", domainId: "medicine", model: "test-model", kind: "diagram_svg" as const };

  it("نفس الطلب مرتين ⇒ نفس الـ hash (إعادة الاستخدام)", () => {
    expect(hashVisualAsset(base)).toBe(hashVisualAsset({ ...base }));
  });

  it("اختلافات سطحية (حركات/فراغات/حالة حروف) ⇒ نفس الـ hash", () => {
    expect(hashVisualAsset(base)).toBe(
      hashVisualAsset({ ...base, topic: "  الجَهَازُ  الهضمي " }),
    );
  });

  it("اختلاف جوهري (detail/kind/type) ⇒ hash مختلف", () => {
    expect(hashVisualAsset(base)).not.toBe(hashVisualAsset({ ...base, detail: "detailed" }));
    expect(hashVisualAsset(base)).not.toBe(hashVisualAsset({ ...base, kind: "generated_image" }));
    expect(hashVisualAsset(base)).not.toBe(hashVisualAsset({ ...base, type: "flowchart" }));
  });

  it("المفتاح المطبع ثابت الترتيب ويمنع التصادم بين الحقول", () => {
    const a = canonicalVisualKey({ topic: "x", type: "y", kind: "diagram_svg" });
    const b = canonicalVisualKey({ topic: "x\ty", type: "", kind: "diagram_svg" });
    expect(a).not.toBe(b); // الفاصل يفصل الحقول — لا انصهار بين topic وtype
    expect(canonicalVisualKey(base)).toBe(canonicalVisualKey({ ...base }));
  });

  it("sha256 hex بطول 64", () => {
    expect(hashVisualAsset(base)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("V5 — بناء المسار والصف (عقد db/161)", () => {
  it("المسار داخل مجلد المالك وبامتداد النوع", () => {
    expect(buildVisualAssetPath("user-1", "abc", "diagram_svg")).toBe("visual-assets/user-1/abc.svg");
    expect(buildVisualAssetPath("user-1", "abc", "generated_image")).toBe("visual-assets/user-1/abc.png");
  });

  it("بناء الصف: disclaimer افتراضي false وdiagram_code الفارغ ⇒ null", () => {
    const row = buildVisualAssetRow({
      userId: "u1",
      topic: "الجهاز الهضمي",
      type: "mindmap",
      kind: "diagram_svg",
    });
    expect(row.disclaimer_required).toBe(false);
    expect(row.diagram_code).toBeNull();
    expect(row.user_id).toBe("u1");
    expect(row.asset_hash).toBe(hashVisualAsset({ topic: "الجهاز الهضمي", type: "mindmap", kind: "diagram_svg" }));
    expect(row.storage_path).toContain(row.asset_hash);
  });

  it("قاعدة الدقة: disclaimerRequired=true ⇒ الصف يحمل الشعار إلزاميًا", () => {
    const row = buildVisualAssetRow({
      userId: "u1",
      topic: "دورة الدم",
      type: "flowchart",
      kind: "diagram_svg",
      domainId: "medicine",
      disclaimerRequired: true,
    });
    expect(row.disclaimer_required).toBe(true);
    expect(row.domain_id).toBe("medicine");
  });
});

describe("V5 — إعادة الاستخدام عبر Supabase موك (بلا قاعدة حقيقية)", () => {
  let store: ReturnType<typeof makeMockSupabase>;
  beforeEach(() => {
    store = makeMockSupabase();
  });

  it("أول حفظ ⇒ upsert مرة واحدة ثم قراءة بالـ hash", async () => {
    const row = buildVisualAssetRow({ userId: "u1", topic: "الخلية", type: "mindmap", kind: "diagram_svg" });
    const saved = await saveVisualAsset(store.supabase, row);
    expect(store.upsert).toHaveBeenCalledTimes(1);
    expect(store.upsert).toHaveBeenCalledWith(row, { onConflict: "asset_hash", ignoreDuplicates: true });
    expect(saved.asset_hash).toBe(row.asset_hash);
  });

  it("نفس الطلب مرتين بنفس الـ hash ⇒ إعادة استخدام الأصل الأول (لا صف ثانٍ)", async () => {
    const row = buildVisualAssetRow({ userId: "u1", topic: "رحلة الحزمة", type: "flowchart", kind: "diagram_svg" });
    const first = await saveVisualAsset(store.supabase, row);
    const second = await saveVisualAsset(store.supabase, row);
    expect(first.asset_hash).toBe(second.asset_hash);
    // ignoreDuplicates ⇒ الصف المكرر لا يُكتب مرتين على مستوى القاعدة.
    expect(store.upsert).toHaveBeenLastCalledWith(row, { onConflict: "asset_hash", ignoreDuplicates: true });
  });

  it("القراءة بالـ hash فقط — يعود الأصل أو null", async () => {
    const row = buildVisualAssetRow({ userId: "u1", topic: "t", type: "pie", kind: "diagram_svg" });
    const found = await findVisualAssetByHash(store.supabase, row.asset_hash);
    expect(store.eq).toHaveBeenCalledWith("asset_hash", row.asset_hash);
    expect(found).toBeNull(); // الموك يرجع null (لا صف موجود)
  });

  it("خطأ القاعدة ⇒ استثناء برسالة واضحة", async () => {
    const failing = makeMockSupabase();
    failing.upsert.mockResolvedValue({ error: { message: "rls violation" } });
    const row = buildVisualAssetRow({ userId: "u1", topic: "t", type: "pie", kind: "diagram_svg" });
    await expect(saveVisualAsset(failing.supabase, row)).rejects.toThrow("visual-asset save failed");
  });
});
