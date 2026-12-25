export interface UniversitySearchItem {
  id: string;
  name: string;
  code?: string | null;
}

/**
 * Normalize Arabic spelling variants so students can find a university even
 * when they type alef/ya/ta-marbuta differently from the official name.
 */
export function normalizeUniversitySearch(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ـ/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function filterUniversities<T extends UniversitySearchItem>(
  universities: readonly T[],
  query: string,
): T[] {
  const normalized = normalizeUniversitySearch(query);
  if (!normalized) return [...universities];
  return universities.filter((university) => {
    const haystack = normalizeUniversitySearch(`${university.name} ${university.code ?? ''}`);
    return normalized.split(' ').every((part) => haystack.includes(part));
  });
}

/**
 * يعيد اختيار الجامعة فقط لو ID موجود فعلًا في الاستجابة الحالية.
 * بيمنع pendingUniversityId القديم من فتح قائمة كليات فاضية.
 */
export function resolveUniversitySelection<T extends { id: string }>(
  universities: readonly T[],
  candidate: string | null | undefined,
): string | null {
  return candidate && universities.some((university) => university.id === candidate)
    ? candidate
    : null;
}
