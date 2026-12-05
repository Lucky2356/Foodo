export type ThemeChoice = 'system' | 'light' | 'dark';
export type TextScaleChoice = 'normal' | 'large';

const THEME_KEY = 'foodo:theme';
const TEXT_SCALE_KEY = 'foodo:text-scale';
const REDUCED_MOTION_KEY = 'foodo:reduced-motion';

export function storedTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function storedTextScale(): TextScaleChoice {
  try {
    return localStorage.getItem(TEXT_SCALE_KEY) === 'large' ? 'large' : 'normal';
  } catch {
    return 'normal';
  }
}

export function storedReducedMotion(): boolean {
  try {
    return localStorage.getItem(REDUCED_MOTION_KEY) === '1';
  } catch {
    return false;
  }
}

const THEME_COLORS = { light: '#fffbf2', dark: '#000000' } as const;

/**
 * The browser bar follows the chosen theme: index.html has one theme-color per system scheme, and a
 * forced theme pins both to its own colour (otherwise a dark app would get a light bar).
 */
function syncThemeColor(choice: ThemeChoice): void {
  if (typeof document === 'undefined') return;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  metas.forEach((meta) => {
    const scheme = meta.media.includes('dark') ? 'dark' : 'light';
    meta.content = THEME_COLORS[choice === 'system' ? scheme : choice];
  });
}

export function applyTheme(choice: ThemeChoice): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (choice === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', choice);
    syncThemeColor(choice);
  }
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // theme still applies for this session
  }
}

export function applyTextScale(choice: TextScaleChoice): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (choice === 'large') root.setAttribute('data-text', 'large');
    else root.removeAttribute('data-text');
  }
  try {
    localStorage.setItem(TEXT_SCALE_KEY, choice);
  } catch {
    // text scale still applies for this session
  }
}

export function applyReducedMotion(reduce: boolean): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (reduce) root.setAttribute('data-motion', 'reduce');
    else root.removeAttribute('data-motion');
  }
  try {
    localStorage.setItem(REDUCED_MOTION_KEY, reduce ? '1' : '0');
  } catch {
    // motion preference still applies for this session
  }
}

export function applyStoredTheme(): void {
  applyTheme(storedTheme());
  applyTextScale(storedTextScale());
  applyReducedMotion(storedReducedMotion());
}
