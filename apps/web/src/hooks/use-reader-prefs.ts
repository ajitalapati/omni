import { type ReaderPrefs, readerPrefsSchema } from '@omni/shared';
import { useCallback, useEffect, useState } from 'react';

const PREFS_STORAGE_KEY = 'omni.readerPrefs.v1';

const DEFAULT_PREFS: ReaderPrefs = readerPrefsSchema.parse({});

function loadSavedPrefs(): ReaderPrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = readerPrefsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

export function resolveEffectiveTheme(
  theme: ReaderPrefs['theme'],
): 'light' | 'sepia' | 'dark' {
  if (theme !== 'system') return theme;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function useReaderPrefs() {
  const [prefs, setPrefs] = useState<ReaderPrefs>(loadSavedPrefs);

  const updatePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = readerPrefsSchema.parse({ ...prev, ...patch });
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const THEME_COLORS: Record<'light' | 'sepia' | 'dark', string> = {
      light: '#161311',
      sepia: '#161311',
      dark: '#161311',
    };
    const apply = () => {
      const effective = resolveEffectiveTheme(prefs.theme);
      root.classList.remove('theme-light', 'theme-sepia', 'theme-dark');
      if (effective === 'light') root.classList.add('theme-light');
      if (effective === 'sepia') root.classList.add('theme-sepia');
      if (effective === 'dark') root.classList.add('theme-dark');
      const meta = document.querySelector<HTMLMetaElement>(
        'meta[name="theme-color"]',
      );
      if (meta) {
        meta.content = THEME_COLORS[effective];
      }
    };
    apply();

    if (prefs.theme === 'system' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      media.addEventListener('change', apply);
      return () => media.removeEventListener('change', apply);
    }
    return undefined;
  }, [prefs.theme]);

  return { prefs, updatePrefs };
}
