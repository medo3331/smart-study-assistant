'use client';

import { useMemo, useState } from 'react';
import { filterUniversities, type UniversitySearchItem } from '@/lib/education/university-search';

interface UniversitySelectProps {
  id: string;
  label: string;
  options: readonly UniversitySearchItem[];
  value: string | null;
  onChange: (id: string | null) => void;
  loading?: boolean;
  placeholder?: string;
}

/** Searchable university combobox shared by all education onboarding entry points. */
export default function UniversitySelect({
  id,
  label,
  options,
  value,
  onChange,
  loading = false,
  placeholder = 'ابحث عن جامعتك…',
}: UniversitySelectProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const selected = options.find((university) => university.id === value) ?? null;
  const filtered = useMemo(() => filterUniversities(options, query), [options, query]);
  const listId = `${id}-listbox`;

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <label className="field-label" htmlFor={id}>{label}</label>
      <div style={{ position: 'relative' }}>
        <input
          id={id}
          className="field"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-required="true"
          autoComplete="off"
          disabled={loading}
          value={open ? query : (selected?.name ?? query)}
          placeholder={loading ? 'جارٍ تحميل الجامعات…' : placeholder}
          onFocus={() => { setOpen(true); setQuery(''); }}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setOpen(false); setQuery(''); }
          }}
          style={{ width: '100%', minHeight: 44 }}
        />
        {open && !loading && (
          <div
            id={listId}
            role="listbox"
            aria-label={label}
            style={{
              position: 'absolute',
              zIndex: 30,
              insetInline: 0,
              top: 'calc(100% + 6px)',
              maxHeight: 260,
              overflowY: 'auto',
              padding: 6,
              border: '1.5px solid var(--rule-strong)',
              borderRadius: 'var(--r-sm)',
              background: 'var(--paper)',
              boxShadow: '0 12px 30px rgba(0, 0, 0, .18)',
            }}
          >
            {filtered.map((university) => {
              const isSelected = university.id === value;
              return (
                <button
                  key={university.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => { onChange(university.id); setOpen(false); setQuery(''); }}
                  style={{
                    display: 'flex',
                    width: '100%',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '10px 12px',
                    border: 0,
                    borderRadius: 8,
                    background: isSelected ? 'var(--ink)' : 'transparent',
                    color: isSelected ? 'var(--paper-2)' : 'var(--ink)',
                    cursor: 'pointer',
                    font: 'inherit',
                    textAlign: 'start',
                  }}
                >
                  <span>{university.name}</span>
                  {university.code && <span className="mono small" aria-hidden="true">{university.code}</span>}
                </button>
              );
            })}
            {filtered.length === 0 && (
              <p className="small muted" style={{ margin: 0, padding: 12 }}>
                لم نجد جامعة بهذا الاسم. جرّب كتابة جزء من الاسم أو استخدم الإدخال الحر أسفل القائمة.
              </p>
            )}
          </div>
        )}
      </div>
      <div className="row small muted" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span>{loading ? 'جارٍ التحميل…' : `${options.length} جامعة متاحة`}</span>
        {value && (
          <button
            type="button"
            className="small muted"
            style={{ background: 'none', border: 0, padding: 0, font: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}
            onClick={() => { onChange(null); setQuery(''); setOpen(false); }}
          >
            مسح الاختيار
          </button>
        )}
      </div>
    </div>
  );
}
