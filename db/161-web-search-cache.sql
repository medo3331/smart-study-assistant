-- ═══════════════════════════════════════════════════════════════════════════
-- db/161-web-search-cache.sql — Phase 6: كاش مشترك لنتائج بحث الويب (Tavily)
-- ═══════════════════════════════════════════════════════════════════════════
-- الهدف: نفس السؤال (normalized) ⇒ نفس النتائج من الكاش بدل نداء Tavily
-- مدفوع جديد — سقوف تكلفة Phase 6 (كاش مشترك بين كل الطلاب).
--
-- المفتاح: cache_key = sha256(`${depth}:${normalized_query}`)
--   (depth: "basic" | "deep" — التطبيع والمسح في lib/ai/web-research.ts:
--    normalizeQuery / buildCacheKey / scrubPii / toCacheRow).
-- مدة الصلاحية: 24 ساعة عادية، ساعة واحدة للاستعلامات ذات الحداثة
--   (is_recency — يوافق RECENCY_RE في البوابة).
--
-- ⚠️ الخصوصية: query_text قد يحوي نص الطالب الحرفي — يُمسح من أنماط PII
--   (بريد/أرقام) في الكود قبل التخزين (scrubPii)، والجدول نفسه محجوب
--   تمامًا عن العملاء (RLS deny-all أدناه) — الوصول service_role فقط.
--
-- ⚠️ لا يُكتب هنا أي شيء يُقرأ كحقيقة تعليمية — تغذية Knowledge Base
--   (مسودة verification بحالة pending) عبر knowledge_sources (Phase 5)
--   — انظر نقطة الدمج S8 في تقرير Phase 6. هذا الكاش نتائج بحث عامة فقط.
--
-- الملف additive + idempotent (if not exists) — لا يعدّل جداول قائمة.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.web_search_cache (
  cache_key   text primary key,
  query_text  text not null,
  payload     jsonb not null,
  is_recency  boolean not null default false,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);

create index if not exists web_search_cache_expires_idx
  on public.web_search_cache (expires_at);

-- ═══════════════════════════════════════════════════════════════════════════
-- RLS: deny-all للعملاء — الجدول مشترك بين الطلاب ولا يملك أي مستخدم صفًا.
-- تُفعَّل RLS بلا أي policy ⇒ anon/authenticated مرفوضون تمامًا (select/
-- insert/update/delete). خدمة السيرفر تصل عبر service_role الذي يتجاوز
-- RLS — نفس نمط بقية جداول الخدمة الداخلية.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.web_search_cache enable row level security;

-- حزام أمان إضافي فوق RLS: لا صلاحيات جدولية للعملاء أصلًا
-- (مثل درس db/160: RLS policies وحدها لا تكفي بدون GRANTs).
revoke all on public.web_search_cache from anon;
revoke all on public.web_search_cache from authenticated;

-- لا سياسات تُنشأ عمدًا — أي محاولة وصول من anon/authenticated ترفض.
-- (للمراجعة اليدوية: يجب ألا يُضاف لهذا الملف أي create policy pointing
--  إلى auth.uid() — لا توجد أعمدة ملكية إطلاقًا by design.)
