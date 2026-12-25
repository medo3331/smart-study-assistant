/* ==========================================================================
   🧮 Embeddings — طبقة اختيارية للبحث الدلالي (cost-gated)
   ==========================================================================
   ⚠️ **التكلفة أولًا** (قرار المالك: Magicly يبقى اقتصاديًا):
     - مفعّلة فقط مع `MAGICLY_EMBEDDINGS=1` + `OPENROUTER_API_KEY`.
     - `text-embedding-3-small` (1536 بعدًا — مطابق لـ VECTOR(1536) في
       knowledge_base، ونفس الاختيار المُثبت في embed-chunks.py).
     - batching + سقف صارم على عدد الوحدات لكل مستند.
   ⟸ غير مهيّأة؟ الدوال ترجّع `null` والمستدعي يكمل بالبحث الكلمي —
     الاسترجاع لا يعتمد عليها أبدًا (hybrid = keyword أولًا + semantic تحسين).
   ========================================================================== */

import type { SupabaseClient } from "@supabase/supabase-js";

const OPENROUTER_EMBED_URL = "https://openrouter.ai/api/v1/embeddings";
const EMBED_MODEL = "openai/text-embedding-3-small";
/** يجب أن يطابق VECTOR(1536) في db/knowledge-base.sql — لا تغيّره منفردًا. */
export const EMBED_DIMS = 1536;

/** سقف الوحدات المُضمَّرة لكل مستند — حماية من تكلفة غير محدودة. */
export const MAX_EMBED_UNITS_PER_DOCUMENT = 200;
/** حجم الدفعة الواحدة للنداء. */
export const EMBED_BATCH_SIZE = 32;

export function embeddingsEnabled(): boolean {
  return (
    process.env.MAGICLY_EMBEDDINGS === "1" &&
    Boolean(process.env.OPENROUTER_API_KEY?.trim())
  );
}

/** تضمير نصوص — يرجّع null لو غير مُهيّأ (لا يرمي: التحسين اختياري). */
export async function embedTexts(
  texts: string[],
): Promise<{ vectors: number[][]; model: string } | null> {
  if (!embeddingsEnabled() || texts.length === 0) return null;
  const apiKey = process.env.OPENROUTER_API_KEY!.trim();

  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBED_BATCH_SIZE).map((t) => t.slice(0, 8000));
    let response: Response;
    try {
      response = await fetch(OPENROUTER_EMBED_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model: EMBED_MODEL, input: batch }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      console.error("embeddings: request failed:", err);
      return vectors.length > 0 ? { vectors, model: EMBED_MODEL } : null;
    }
    if (!response.ok) {
      console.error("embeddings: HTTP", response.status);
      return vectors.length > 0 ? { vectors, model: EMBED_MODEL } : null;
    }
    const payload = (await response.json().catch(() => null)) as {
      data?: Array<{ embedding?: unknown; index?: number }>;
    } | null;
    const batchVectors = (payload?.data ?? [])
      .slice()
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((item) => item.embedding)
      .filter((v): v is number[] => Array.isArray(v) && v.length === EMBED_DIMS);
    if (batchVectors.length !== batch.length) {
      console.error("embeddings: dimension/count mismatch — تخطّي الدفعة");
      continue;
    }
    vectors.push(...batchVectors);
  }
  return vectors.length > 0 ? { vectors, model: EMBED_MODEL } : null;
}

/**
 * تضمير صفحات مستند مُفهرس حديثًا وكتابتها في knowledge_base
 * (best-effort، غير قاتل). `rows`: ids + نصوص الوحدات كما أُدرجت.
 */
export async function embedIndexedRows(
  supabase: SupabaseClient,
  rows: Array<{ id: string; content: string }>,
): Promise<{ embedded: number } | null> {
  if (!embeddingsEnabled() || rows.length === 0) return null;
  const capped = rows.slice(0, MAX_EMBED_UNITS_PER_DOCUMENT);
  const result = await embedTexts(capped.map((r) => r.content));
  if (!result) return null;

  let embedded = 0;
  for (let i = 0; i < capped.length && i < result.vectors.length; i++) {
    const { error } = await supabase
      .from("knowledge_base")
      .update({ embedding: result.vectors[i] })
      .eq("id", capped[i].id);
    if (!error) embedded++;
  }
  return { embedded };
}
