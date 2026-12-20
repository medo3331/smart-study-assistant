import { describe, expect, it } from 'vitest';
import { filterUniversities, normalizeUniversitySearch, resolveUniversitySelection } from '../university-search';

const universities = [
  { id: '1', name: 'جامعة الإسكندرية', code: 'ALEX' },
  { id: '2', name: 'جامعة أسيوط', code: 'ASSIUT' },
  { id: '3', name: 'الجامعة الأمريكية بالقاهرة', code: 'AUC' },
];

describe('filterUniversities', () => {
  it('returns the full list for an empty query', () => {
    expect(filterUniversities(universities, '')).toHaveLength(3);
  });

  it('matches Arabic spelling variants', () => {
    expect(filterUniversities(universities, 'الاسكندريه').map((u) => u.id)).toEqual(['1']);
    expect(filterUniversities(universities, 'اسيوط').map((u) => u.id)).toEqual(['2']);
  });

  it('matches university codes and every search word', () => {
    expect(filterUniversities(universities, 'auc').map((u) => u.id)).toEqual(['3']);
    expect(filterUniversities(universities, 'امريكية القاهرة').map((u) => u.id)).toEqual(['3']);
  });

  it('normalizes diacritics and tatweel', () => {
    expect(normalizeUniversitySearch('جامعةُ الـإسكندرية')).toBe('جامعه الاسكندريه');
  });
});

describe('resolveUniversitySelection', () => {
  it('keeps a saved university that exists in the loaded taxonomy', () => {
    expect(resolveUniversitySelection(universities, '2')).toBe('2');
  });

  it('clears a stale pending ID instead of showing an empty faculty list', () => {
    expect(resolveUniversitySelection(universities, 'deleted-university')).toBeNull();
    expect(resolveUniversitySelection(universities, null)).toBeNull();
  });
});
