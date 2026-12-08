/**
 * 🖼️ اختبارات مسار صورة الصفحة — app/api/documents/[id]/pages/[page]/image
 *
 * يثبت:
 *   1) مستند بلا رابط تخزين (قديم/نصي/هجرة 169 غير مطبقة) ⇒ 404 IMAGE_UNAVAILABLE
 *      — بلا رندرة ولا تنزيل.
 *   2) مستند لطالب آخر ⇒ 404.
 *   3) رقم صفحة غير صالح ⇒ 400.
 *   4) صفحة خارج نطاق الـPDF الفعلي ⇒ 422.
 *   5) نجاح الرندرة ⇒ PNG بـContent-Type وCache-Control خاص.
 *   6) عمود storage_path غير موجود في القاعدة (خطأ select) ⇒ 404 رقيق (لا 500).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  docRow: null as { storage_path?: string | null } | null,
  selectThrows: false,
  downloadCalls: [] as string[],
  downloadBlob: null as Blob | null,
  renderCalls: [] as number[],
  renderFail: false,
  pdfPages: 2,
  sb: null as unknown,
}));

vi.mock("@/lib/api-guard", () => ({
  requireUser: async () => ({
    user: { id: "user-1" },
    supabase: mocks.sb,
    response: null,
  }),
  checkRateLimit: async () => null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createServiceClient: () => ({
    storage: {
      from: () => ({
        download: async (path: string) => {
          mocks.downloadCalls.push(path);
          return { data: mocks.downloadBlob, error: null };
        },
      }),
    },
  }),
}));

vi.mock("unpdf", () => ({
  getDocumentProxy: async () => ({ numPages: mocks.pdfPages }),
  renderPageAsImage: async (_pdf: unknown, page: number) => {
    if (mocks.renderFail) throw new Error("render exploded");
    mocks.renderCalls.push(page);
    return new Uint8Array([137, 80, 78, 71]).buffer;
  },
}));

vi.mock("@/lib/extract-text", () => ({
  renderCanvasImport: () => import("@napi-rs/canvas"),
}));

import { GET } from "@/app/api/documents/[id]/pages/[page]/image/route";

function makeSupabase() {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => {
              if (mocks.selectThrows) throw new Error("column not found");
              return { data: mocks.docRow, error: null };
            },
          }),
        }),
      }),
    }),
  } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

function routeCtx(page: string, id = "doc-1") {
  return { params: Promise.resolve({ id, page }) };
}

beforeEach(() => {
  mocks.docRow = { storage_path: "user-1/lecture.pdf" };
  mocks.selectThrows = false;
  mocks.downloadCalls.length = 0;
  mocks.downloadBlob = new Blob([new Uint8Array([1, 2, 3])]);
  mocks.renderCalls.length = 0;
  mocks.renderFail = false;
  mocks.pdfPages = 2;
  mocks.sb = makeSupabase();
});

describe("GET /api/documents/[id]/pages/[page]/image", () => {
  it("نجاح ⇒ PNG بالهيدرات الصحيحة والصفحة المطلوبة", async () => {
    const res = await GET(new Request("http://x"), routeCtx("2"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(mocks.downloadCalls).toEqual(["user-1/lecture.pdf"]);
    expect(mocks.renderCalls).toEqual([2]);
  });

  it("مستند بلا رابط تخزين ⇒ 404 IMAGE_UNAVAILABLE بلا تنزيل ولا رندرة", async () => {
    mocks.docRow = { storage_path: null };
    const res = await GET(new Request("http://x"), routeCtx("1"));
    expect(res.status).toBe(404);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("IMAGE_UNAVAILABLE");
    expect(mocks.downloadCalls).toHaveLength(0);
    expect(mocks.renderCalls).toHaveLength(0);
  });

  it("مستند لطالب آخر ⇒ 404 بلا أي وصول للتخزين", async () => {
    mocks.docRow = null;
    const res = await GET(new Request("http://x"), routeCtx("1", "doc-other"));
    expect(res.status).toBe(404);
    expect(mocks.downloadCalls).toHaveLength(0);
  });

  it("عمود storage_path غير موجود (هجرة 169 غير مطبقة) ⇒ 404 رقيق لا 500", async () => {
    mocks.selectThrows = true;
    const res = await GET(new Request("http://x"), routeCtx("1"));
    expect(res.status).toBe(404);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("IMAGE_UNAVAILABLE");
  });

  it("رقم صفحة غير صالح ⇒ 400", async () => {
    for (const bad of ["x", "0", "-3", "1.5"]) {
      const res = await GET(new Request("http://x"), routeCtx(bad));
      expect(res.status).toBe(400);
    }
  });

  it("صفحة خارج نطاق الـPDF ⇒ 422 PAGE_OUT_OF_RANGE بلا رندرة", async () => {
    const res = await GET(new Request("http://x"), routeCtx("9"));
    expect(res.status).toBe(422);
    const data = (await res.json()) as { error: { code: string } };
    expect(data.error.code).toBe("PAGE_OUT_OF_RANGE");
    expect(mocks.renderCalls).toHaveLength(0);
  });

  it("الملف مش موجود في التخزين ⇒ 404", async () => {
    mocks.downloadBlob = null;
    const res = await GET(new Request("http://x"), routeCtx("1"));
    expect(res.status).toBe(404);
  });

  it("فشل الرندرة ⇒ 502", async () => {
    mocks.renderFail = true;
    const res = await GET(new Request("http://x"), routeCtx("1"));
    expect(res.status).toBe(502);
  });
});
