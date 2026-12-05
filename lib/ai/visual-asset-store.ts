// lib/ai/visual-asset-store.ts
//
// Phase 7 (V5) — طبقة تخزين أصول المرئيات وإعادة استخدامها بالـ hash.
//
// العقد (وثيقة Phase 7): «توليد الصور فقط عند الحاجة + تخزين الأصول وإعادة
// استخدامها — نفس السؤال ⇒ نفس الأصل من الـ storage».
//
// هذه الجولة: **الواجهة والعقد والاختبارات فقط** — لا رفع فعلي لـ Supabase
// Storage ولا كتابة على أي قاعدة حقيقية. الدوال التي تلامس Supabase مكتوبة
// ضد `SupabaseClient` العام وتُختبَر بموك، وتُفعَّل فعليًا عند الربط في
// المسارات (خطوة لاحقة داخل نطاق أصحاب المسارات).
//
// التطبيع (canonicalVisualKey) هو **مصدر الحقيقة الوحيد** للمفتاح — أي تغيير
// فيه يغيّر كل الـ hashes القائمة، فلا يُعدَّل إلا مع migration واعٍ بذلك.
// الجدول والسياسات: db/161-visual-assets.sql.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/* -------------------------------------------------------------------------- */
/* الأنواع                                                                     */
/* -------------------------------------------------------------------------- */

export type VisualAssetKind = "diagram_svg" | "generated_image";

/** مدخلات مفتاح إعادة الاستخدام — كل ما يغيّر ناتج التوليد يجب أن يدخل فيها. */
export interface VisualAssetKeyInput {
  /** موضوع الرسم (نص حر — يُطبَّع قبل الـ hash). */
  topic: string;
  /** نوع المخطط ("mindmap"...) أو "image" للصور المولدة. */
  type: string;
  /** مستوى التفصيل (simple/medium/detailed) — يغيّر الناتج فلا بد منه. */
  detail?: string | null;
  /** مجال التدريس (teaching-domains) — يوجّه نوع الرسم فلا بد منه. */
  domainId?: string | null;
  /** الموديل المولّد (LLM للمخطط أو مزود الصورة) — يغيّر الناتج. */
  model?: string | null;
  /** نوع الأصل — المخطط المرسوم والصورة المولدة أصلان مختلفان دائمًا. */
  kind: VisualAssetKind;
}

export interface VisualAssetRow {
  user_id: string;
  asset_hash: string;
  kind: VisualAssetKind;
  storage_path: string | null;
  diagram_code: string | null;
  topic: string;
  domain_id: string | null;
  source_ref: Record<string, unknown> | null;
  disclaimer_required: boolean;
  model: string | null;
}

/* -------------------------------------------------------------------------- */
/* التطبيع — محدد وموثق، لا تخمين                                             */
/* -------------------------------------------------------------------------- */

/** التطريفات العربية الشائعة: الحركات (tashkeel) والتطويل. */
const ARABIC_MARKS = /[\u064B-\u065F\u0670\u0640]/g;

/**
 * تطبيع نص واحد — محدد بالكامل (deterministic):
 * 1. NFC (توحيد ترميز الحروف المركبة).
 * 2. إزالة الحركات والتطويل العربي (الطلاب يكتبون بأشكال مختلفة لنفس الكلمة).
 * 3. توحيد الألف (أ/إ/آ → ا) والألف المقصورة (ى → ي).
 * 4. حروف صغيرة (لاتيني).
 * 5. طي كل الفراغات (أسطر/تبويب/متعدد) إلى مسافة واحدة، وإزالة الفراغين الطرفيين.
 */
export function normalizeVisualText(text: string): string {
  return (text ?? "")
    .normalize("NFC")
    .replace(ARABIC_MARKS, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** الفاصل غير القابل للظهور في نص المستخدم — يمنع التصادمات بين الحقول. */
const KEY_SEPARATOR = "\u001f";

/**
 * المفتاح المطبع — تسلسل حقول المدخلات بعد تطبيع كل حقل، بفاصل تحكم.
 * ترتيب الحقول ثابت وموثق: kind → topic → type → detail → domainId → model.
 */
export function canonicalVisualKey(input: VisualAssetKeyInput): string {
  return [
    input.kind,
    normalizeVisualText(input.topic),
    normalizeVisualText(input.type),
    normalizeVisualText(input.detail ?? ""),
    normalizeVisualText(input.domainId ?? ""),
    normalizeVisualText(input.model ?? ""),
  ].join(KEY_SEPARATOR);
}

/** sha256 hex للمفتاح المطبع — معرف إعادة الاستخدام (فهرس فريد في القاعدة). */
export function hashVisualAsset(input: VisualAssetKeyInput): string {
  return createHash("sha256").update(canonicalVisualKey(input), "utf8").digest("hex");
}

/** امتداد التخزين لكل نوع أصل. */
function extensionFor(kind: VisualAssetKind): string {
  return kind === "diagram_svg" ? "svg" : "png";
}

/** مسار التخزين المقترح — بلا رفع فعلي في هذه الجولة (عقد فقط). */
export function buildVisualAssetPath(userId: string, hash: string, kind: VisualAssetKind): string {
  const safeUser = (userId || "anonymous").replace(/[^a-zA-Z0-9_-]/g, "");
  return `visual-assets/${safeUser}/${hash}.${extensionFor(kind)}`;
}

/* -------------------------------------------------------------------------- */
/* بناء صف القاعدة — عقد مطابق لـ db/161-visual-assets.sql                    */
/* -------------------------------------------------------------------------- */

export interface BuildVisualAssetRowInput extends VisualAssetKeyInput {
  userId: string;
  /** كود Mermaid الخام (diagram_svg) — يخزَّن نصًا لإعادة الرسم بلا LLM. */
  diagramCode?: string | null;
  /** إشارة مصدر اختيارية — تُجهَّز للربط بـ KB (Phase 5) عند وجودها. */
  sourceRef?: Record<string, unknown> | null;
  /** قاعدة الدقة: المرئي الطبي/العلمي الوصفي ⇒ true ⇒ الشعار إلزامي. */
  disclaimerRequired?: boolean;
}

export function buildVisualAssetRow(input: BuildVisualAssetRowInput): VisualAssetRow {
  const hash = hashVisualAsset(input);
  return {
    user_id: input.userId,
    asset_hash: hash,
    kind: input.kind,
    storage_path: buildVisualAssetPath(input.userId, hash, input.kind),
    diagram_code: input.diagramCode?.trim() || null,
    topic: normalizeVisualText(input.topic),
    domain_id: input.domainId?.trim() || null,
    source_ref: input.sourceRef ?? null,
    disclaimer_required: input.disclaimerRequired === true,
    model: input.model?.trim() || null,
  };
}

/* -------------------------------------------------------------------------- */
/* القراءة/الكتابة — ضد SupabaseClient عام (تُختبَر بموك؛ لا قاعدة حقيقية)    */
/* -------------------------------------------------------------------------- */

/**
 * إعادة استخدام: البحث بالـ hash فقط — لا توليد لو الأصل موجود.
 * RLS (visual_assets_select_own) تقصر النتيجة على مالك الصف تلقائيًا.
 */
export async function findVisualAssetByHash(
  supabase: SupabaseClient,
  hash: string,
): Promise<VisualAssetRow | null> {
  const { data, error } = await supabase
    .from("visual_assets")
    .select("*")
    .eq("asset_hash", hash)
    .maybeSingle();
  if (error) throw new Error(`visual-asset lookup failed: ${error.message}`);
  return (data as VisualAssetRow | null) ?? null;
}

/**
 * حفظ الأصل — idempotent بالفهرس الفريد: إدخال مكرر (نفس hash) يُتجاهل
 * ولا يُخطئ، ثم يُعاد الصف الموجود (نفس الأصل للجميع بلا تكرار تخزين).
 */
export async function saveVisualAsset(
  supabase: SupabaseClient,
  row: VisualAssetRow,
): Promise<VisualAssetRow> {
  const { error } = await supabase
    .from("visual_assets")
    .upsert(row, { onConflict: "asset_hash", ignoreDuplicates: true });
  if (error) throw new Error(`visual-asset save failed: ${error.message}`);
  const existing = await findVisualAssetByHash(supabase, row.asset_hash);
  if (!existing) throw new Error("visual-asset save failed: row missing after upsert");
  return existing;
}
