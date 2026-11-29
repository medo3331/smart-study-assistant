'use client';
/* eslint-disable react-hooks/set-state-in-effect -- Syncing with external system (localStorage/DOM) is intentional */
import { createContext, useContext, useEffect, useState, ReactNode, useCallback, useRef } from 'react';

// ---------------------------------------------------------------------------
// نظام الثيمات الموحد — محورين مستقلين:
//   mode   : 'dark' | 'light'   → data-mode على <html> (الافتراضي: حسب النظام)
//   accent : لون الهوية         → data-accent على <html>
//
// كل الأسماء القديمة (ThemeId: colorful/crimson/azure/mono/...) لسه شغالة
// عبر الجسر THEME_TO_AXES — والقيم المحفوظة قديمًا في localStorage و
// profiles.theme بتترجّع تلقائيًا. قيمة `theme` في الـ context بترجع أقرب
// ThemeId قديم للمحورين الحاليين عشان المستهلكين القدامى (العجلة، النووتس)
// يفضلوا يشتغلوا من غير تعديل.
//
// الأسماء بتتطابق مع بلوك «نظام الثيمات الموحد» في app/globals.css —
// أي تغيير هنا لازم ينعكس هناك.
// ---------------------------------------------------------------------------

export type ThemeMode = 'dark' | 'light';

export type AccentId =
  | 'ember' | 'crimson' | 'azure' | 'indigo'
  | 'slate' | 'green' | 'gold' | 'mono';

export const ACCENT_IDS: AccentId[] = [
  'ember', 'crimson', 'azure', 'indigo', 'slate', 'green', 'gold', 'mono',
];

export const ACCENT_META: Record<AccentId, { label: string; labelEn: string; color: string }> = {
  ember: { label: 'إمبر', labelEn: 'Ember', color: '#DC4C4C' },
  crimson: { label: 'أسود وأحمر', labelEn: 'Crimson', color: '#E23A3A' },
  azure: { label: 'أزرق', labelEn: 'Azure', color: '#4FA9F5' },
  indigo: { label: 'نيلي', labelEn: 'Indigo', color: '#4338CA' },
  slate: { label: 'رمادي', labelEn: 'Slate', color: '#64748B' },
  green: { label: 'أخضر', labelEn: 'Green', color: '#10B981' },
  gold: { label: 'ذهبي', labelEn: 'Gold', color: '#E8B04B' },
  mono: { label: 'أبيض ورمادي', labelEn: 'Mono', color: '#4B5563' },
};

// ---------------------------------------------------------------------------
// الجسر الرجعي — ThemeId القديم ⇄ (mode, accent)
// ---------------------------------------------------------------------------
export type ThemeId =
  | 'colorful' | 'warm-dark' | 'crimson' | 'azure'
  | 'slate' | 'deep-green' | 'indigo-light' | 'mono';
/** Back-compat: old provider used 'light'|'dark' — still recognised on read. */
type LegacyTheme = 'light' | 'dark';
export type Theme = ThemeId | LegacyTheme;

export const THEME_IDS: ThemeId[] = [
  'colorful', 'crimson', 'azure', 'mono',
  'indigo-light', 'warm-dark', 'slate', 'deep-green',
];

export const THEME_META: Record<ThemeId, { label: string; labelEn: string }> = {
  colorful: { label: 'ملوّن (حالي)', labelEn: 'Colorful' },
  crimson: { label: 'أسود وأحمر', labelEn: 'Black & Red' },
  azure: { label: 'أزرق', labelEn: 'Azure' },
  mono: { label: 'أبيض ورمادي', labelEn: 'White & Gray' },
  'indigo-light': { label: 'نيلي فاتح', labelEn: 'Indigo Light' },
  'warm-dark': { label: 'أسود دافي', labelEn: 'Warm Dark' },
  slate: { label: 'رمادي', labelEn: 'Slate' },
  'deep-green': { label: 'أخضر داكن', labelEn: 'Deep Green' },
};

/** الدوران بتاع زرار تبديل الثيم في العجلة (legacy API — شغال فوق المحورين). */
export const MAGIC_THEME_CYCLE: ThemeId[] = ['colorful', 'crimson', 'azure', 'mono'];

/** الثيمات اللي العجلة ترسم فيها كل فرع بلونه المستقل (نمط «الملون»). */
export const COLORFUL_WHEEL_THEMES: ReadonlySet<ThemeId> = new Set<ThemeId>([
  'colorful', 'warm-dark', 'indigo-light',
]);

const THEME_TO_AXES: Record<ThemeId, { mode: ThemeMode; accent: AccentId }> = {
  colorful: { mode: 'dark', accent: 'ember' },
  'warm-dark': { mode: 'dark', accent: 'ember' },
  crimson: { mode: 'dark', accent: 'crimson' },
  azure: { mode: 'dark', accent: 'azure' },
  slate: { mode: 'dark', accent: 'slate' },
  'deep-green': { mode: 'dark', accent: 'green' },
  'indigo-light': { mode: 'light', accent: 'indigo' },
  mono: { mode: 'light', accent: 'mono' },
};

function axesToTheme(mode: ThemeMode, accent: AccentId): ThemeId {
  if (mode === 'light') {
    // أكسنت جديد على الفاتح → أقرب ثيم قديم معروف
    return accent === 'mono' ? 'mono' : 'indigo-light';
  }
  switch (accent) {
    case 'crimson': return 'crimson';
    case 'azure': return 'azure';
    case 'slate': return 'slate';
    case 'green': return 'deep-green';
    default: return 'colorful';
  }
}

function isThemeId(v: string | null): v is ThemeId {
  return v !== null && (THEME_IDS as string[]).includes(v);
}

function isAccentId(v: string | null): v is AccentId {
  return v !== null && (ACCENT_IDS as string[]).includes(v);
}

const MODE_KEY = 'theme-mode';
const ACCENT_KEY = 'theme-accent';
const LEGACY_KEY = 'theme';
const DEFAULT_ACCENT: AccentId = 'ember';

const DEFAULT_MODE: ThemeMode =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';

/** legacy 'theme' value (بما فيها light/dark الأقدم) → (mode, accent) */
export function legacyThemeToAxes(raw: string | null): { mode: ThemeMode; accent: AccentId } | null {
  if (!raw) return null;
  if (raw === 'light') return { mode: 'light', accent: 'indigo' };
  if (raw === 'dark') return { mode: 'dark', accent: 'ember' };
  if (isThemeId(raw)) return THEME_TO_AXES[raw];
  return null;
}

function applyAxes(mode: ThemeMode, accent: AccentId): void {
  const root = document.documentElement;
  root.setAttribute('data-mode', mode);
  root.setAttribute('data-accent', accent);
  // data-theme بيفضل يتحدد (بأقرب ثيم قديم) عشان أي قارئ قديم للـ attribute
  // (سكريبتات متكاشة، preview) يفضل يشتغل لحد ما الهجرة تخلص.
  root.setAttribute('data-theme', axesToTheme(mode, accent));
}

type ThemeContextValue = {
  /** المحور الأول: فاتح/غامق */
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  /** المحور الثاني: لون الهوية */
  accent: AccentId;
  setAccent: (a: AccentId) => void;
  /** أقرب ثيم قديم (legacy bridge) — للمستهلكين القدامى بس */
  theme: Theme;
  /** Legacy API — بيتحول لـ (mode, accent) جوه. */
  setTheme: (t: Theme) => void;
  /** Legacy toggle — بقلب المود مع الحفاظ على الأكسنت. */
  toggle: () => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'dark',
  setMode: () => {},
  accent: DEFAULT_ACCENT,
  setAccent: () => {},
  theme: 'colorful',
  setTheme: () => {},
  toggle: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>('dark');
  const [accent, setAccentState] = useState<AccentId>(DEFAULT_ACCENT);
  // refs متزامنة — عشان الـ callbacks تقرا آخر قيمة من غير ما تعتمد عليها في deps
  const modeRef = useRef<ThemeMode>('dark');
  const accentRef = useRef<AccentId>(DEFAULT_ACCENT);

  useEffect(() => {
    let initialMode: ThemeMode | null = null;
    let initialAccent: AccentId | null = null;
    try {
      const m = localStorage.getItem(MODE_KEY);
      if (m === 'light' || m === 'dark') initialMode = m;
      const a = localStorage.getItem(ACCENT_KEY);
      if (isAccentId(a)) initialAccent = a;
      // رجعي: قيمة 'theme' القديمة (localStorage أو profiles.theme)
      if (!initialMode || !initialAccent) {
        const axes = legacyThemeToAxes(localStorage.getItem(LEGACY_KEY));
        if (axes) {
          initialMode = initialMode ?? axes.mode;
          initialAccent = initialAccent ?? axes.accent;
        }
      }
    } catch {}
    const nextMode = initialMode ?? (
      window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
    );
    const nextAccent = initialAccent ?? DEFAULT_ACCENT;
    modeRef.current = nextMode;
    accentRef.current = nextAccent;
    setModeState(nextMode);
    setAccentState(nextAccent);
    applyAxes(nextMode, nextAccent);
    persist(nextMode, nextAccent);
  }, []);

  const persist = (m: ThemeMode, a: AccentId) => {
    try {
      localStorage.setItem(MODE_KEY, m);
      localStorage.setItem(ACCENT_KEY, a);
      // نسخة legacy — لسكريبتات الصفحات المتكاشة اللي بتقرا 'theme'
      localStorage.setItem(LEGACY_KEY, axesToTheme(m, a));
    } catch {}
  };

  const apply = useCallback((m: ThemeMode, a: AccentId) => {
    modeRef.current = m;
    accentRef.current = a;
    setModeState(m);
    setAccentState(a);
    applyAxes(m, a);
    persist(m, a);
  }, []);

  const setMode = useCallback((m: ThemeMode) => {
    if (m !== 'light' && m !== 'dark') return;
    apply(m, accentRef.current);
  }, [apply]);

  const setAccent = useCallback((a: AccentId) => {
    if (!isAccentId(a)) return;
    apply(modeRef.current, a);
  }, [apply]);

  const setTheme = useCallback((t: Theme) => {
    // legacy API — القيمة بتتحول للمحورين
    const axes = typeof t === 'string'
      ? (t === 'light' ? { mode: 'light' as const, accent: 'indigo' as const }
        : t === 'dark' ? { mode: 'dark' as const, accent: 'ember' as const }
        : isThemeId(t) ? THEME_TO_AXES[t] : null)
      : null;
    if (axes) apply(axes.mode, axes.accent);
  }, [apply]);

  const toggle = useCallback(() => {
    apply(modeRef.current === 'dark' ? 'light' : 'dark', accentRef.current);
  }, [apply]);

  const theme = axesToTheme(mode, accent);

  return (
    <ThemeContext.Provider value={{ mode, setMode, accent, setAccent, theme, setTheme, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);

/** Pure helper for non-React consumers (e.g. layout no-flash script keeps its own copy). */
export const themeConstants = {
  MODE_KEY,
  ACCENT_KEY,
  LEGACY_KEY,
  DEFAULT_ACCENT,
  ACCENT_IDS,
  ACCENT_META,
  THEME_IDS,
  THEME_META,
  legacyThemeToAxes,
  isAccentId,
} as const;
