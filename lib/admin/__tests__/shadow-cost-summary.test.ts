import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchShadowCostSummary, type ShadowCostRow } from "../ai-usage";

/**
 * Phase A.3 — تجميع التكلفة الفعلية (cost_usd_actual) منفصلًا عن Estimated.
 *
 * التحقق هنا على مستوى الدالة (SQL + mapping + totals): كل فئة تكلفة
 * (Actual / Estimated / Unknown / No-evidence) مستقلة تمامًا — المجهول
 * لا يُحوَّل صفرًا، والفعلي لا يُخلط بالتقدير.
 * الإثبات على PostgreSQL فعلي: scripts/db/test-shadow-cost-actual-embedded.cjs
 */

const pgQueryMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/admin/pg", () => ({
  isPgConfigured: () => true,
  pgQuery: pgQueryMock,
}));

/** صف SQL خام كما يرجعه PostgreSQL. */
type RawRow = {
  feature: string | null;
  provider: string | null;
  events: number;
  completed: number;
  failed: number;
  units: number;
  cost_estimated: number;
  cost_unknown: number;
  cost_no_evidence: number;
  cost_known: number;
  cost_actual: number;
};

const rawRow = (over: Partial<RawRow> = {}): RawRow => ({
  feature: "image_gen",
  provider: "openrouter",
  events: 1,
  completed: 1,
  failed: 0,
  units: 1,
  cost_estimated: 0,
  cost_unknown: 0,
  cost_no_evidence: 0,
  cost_known: 0,
  cost_actual: 0,
  ...over,
});

beforeEach(() => {
  pgQueryMock.mockReset();
  // أول استعلام: to_regclass — الجدول موجود.
  pgQueryMock.mockResolvedValueOnce([{ reg: "public.ai_usage_events" }]);
});

describe("fetchShadowCostSummary — Actual cost aggregation (A.3)", () => {
  it("Actual فقط: يُجمع costUsdActual دون أي costUsdKnown", async () => {
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ cost_estimated: 0, cost_known: 0, cost_actual: 0.063 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.available).toBe(true);
    expect(r.rows[0].costUsdActual).toBeCloseTo(0.063, 6);
    expect(r.rows[0].costUsdKnown).toBe(0);
    expect(r.totals.costUsdActual).toBeCloseTo(0.063, 6);
    expect(r.totals.costUsdKnown).toBe(0);
  });

  it("Estimated فقط: costUsdActual يبقى صفرًا دون التأثير على costUsdKnown", async () => {
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ cost_estimated: 2, cost_known: 0.05, cost_actual: 0 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.rows[0].costUsdKnown).toBeCloseTo(0.05, 6);
    expect(r.rows[0].costUsdActual).toBe(0);
    expect(r.totals.costUsdKnown).toBeCloseTo(0.05, 6);
    expect(r.totals.costUsdActual).toBe(0);
  });

  it("Actual + Estimated في نفس الفترة: قيمتان مستقلتان تمامًا", async () => {
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ events: 3, cost_estimated: 2, cost_known: 0.05, cost_actual: 0.0315 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.rows[0].costUsdKnown).toBeCloseTo(0.05, 6);
    expect(r.rows[0].costUsdActual).toBeCloseTo(0.0315, 6);
    // الإجمالي = مجموع مستقل لكل فئة، لا يجمعهما أبدًا.
    expect(r.totals.costUsdKnown).toBeCloseTo(0.05, 6);
    expect(r.totals.costUsdActual).toBeCloseTo(0.0315, 6);
  });

  it("Unknown وNo-evidence: عدادات أحداث فقط، بلا أي مبلغ تكلفة", async () => {
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ events: 4, completed: 2, failed: 2, cost_estimated: 1, cost_unknown: 2, cost_no_evidence: 1, cost_known: 0, cost_actual: 0 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.rows[0].costUnknown).toBe(2);
    expect(r.rows[0].costNoEvidence).toBe(1);
    expect(r.totals.costUnknown).toBe(2);
    expect(r.totals.costNoEvidence).toBe(1);
    // المجهول/بلا دليل لا يظهران كمبالغ — فقط كعدادات.
    expect(r.totals.costUsdKnown).toBe(0);
    expect(r.totals.costUsdActual).toBe(0);
  });

  it("قيم 0 وnull في metadata: تُمرَّر كما هي — الصفر الفعلي مسموح، الغياب ليس صفرًا", async () => {
    // مزوّد أعاد usage.cost = 0 (صفر فعلي مؤكد) + حدث بلا مفتاح إطلاقًا.
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ events: 2, cost_actual: 0 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.rows[0].costUsdActual).toBe(0);
    // الحد الفاصل بين "صفر مؤكد" و"لا دليل" محفوظ على مستوى الحدث
    // (metadata key موجود/غائب) — التقرير لا يحوّل الغياب إلى صفر
    // لأن التجميع FILTER (WHERE ... IS NOT NULL) يُثبت في اختبار PostgreSQL الفعلي.
  });

  it("تكرار الحدث (صفان مستقلان): يُجمعان مرة كل منهما — لا خصم ولا إخفاء", async () => {
    // الـidempotency تمنع التكرار عند الإدراج؛ لو ظهر صفان (زائر NULL)،
    // التقرير يجمعهما كما هما — شفافية كاملة بلا تصحيح صامت.
    pgQueryMock.mockResolvedValueOnce([
      rawRow({ events: 2, cost_actual: 0.063 }),
    ]);
    const r = await fetchShadowCostSummary();
    expect(r.rows[0].events).toBe(2);
    expect(r.totals.costUsdActual).toBeCloseTo(0.063, 6);
  });

  it("SQL: يفصل Actual عن Estimated ويرشّح الأحداث بلا دليل فعلي", async () => {
    pgQueryMock.mockResolvedValueOnce([]);
    await fetchShadowCostSummary();
    const sql = pgQueryMock.mock.calls[1][0] as string;
    // عمود Actual مستقل بفلتر الوجود — لا يخلط مع estimated.
    expect(sql).toContain("metadata->>'cost_usd_actual'");
    expect(sql).toMatch(/FILTER \(WHERE metadata->>'cost_usd_actual' IS NOT NULL\)/);
    // Estimated يبقى محصورًا في cost_status = 'estimated'.
    expect(sql).toMatch(/FILTER \(WHERE .* = 'estimated'\)/);
  });

  it("الجدول المفقود: unavailable ولا يخترع أرقامًا", async () => {
    pgQueryMock.mockReset();
    pgQueryMock.mockResolvedValueOnce([{ reg: null }]);
    const r = await fetchShadowCostSummary();
    expect(r.available).toBe(false);
    expect(r.reason).toBe("schema_missing");
    expect(r.totals.costUsdActual).toBe(0);
  });

  it("صفوف متعددة: الإجماليات مجموع مستقل لكل فئة عبر الصفوف", async () => {
    const rows: RawRow[] = [
      rawRow({ feature: "image_gen", provider: "openrouter", cost_known: 0.05, cost_actual: 0.0315 }),
      rawRow({ feature: "tts", provider: "elevenlabs", cost_known: 0.01, cost_actual: 0.008 }),
      rawRow({ feature: "ocr", provider: "ocr.space", cost_unknown: 3, cost_known: 0, cost_actual: 0 }),
    ];
    pgQueryMock.mockResolvedValueOnce(rows);
    const r = await fetchShadowCostSummary();
    expect(r.totals.costUsdKnown).toBeCloseTo(0.06, 6);
    expect(r.totals.costUsdActual).toBeCloseTo(0.0395, 6);
    expect(r.totals.costUnknown).toBe(3);
  });

  it("شكل الصف: costUsdActual حقل إجباري في كل صف", async () => {
    pgQueryMock.mockResolvedValueOnce([rawRow()]);
    const r = await fetchShadowCostSummary();
    const row = r.rows[0] as ShadowCostRow;
    expect("costUsdActual" in row).toBe(true);
    expect(Number.isFinite(row.costUsdActual)).toBe(true);
  });
});
