export type ThemeChoice = 'system' | 'light' | 'dark';
export type TextScaleChoice = 'normal' | 'large';
export type PaletteChoice = 'sage' | 'berry' | 'terracotta';

const THEME_KEY = 'foodo:theme';
const TEXT_SCALE_KEY = 'foodo:text-scale';
const REDUCED_MOTION_KEY = 'foodo:reduced-motion';
const PALETTE_KEY = 'foodo:palette';

export const LOOK_CHANGE_EVENT = 'foodo:look-change';

function notifyLookChange(): void {
  if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOOK_CHANGE_EVENT));
  }
}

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

export function storedPalette(): PaletteChoice {
  try {
    const v = localStorage.getItem(PALETTE_KEY);
    return v === 'berry' || v === 'terracotta' ? v : 'sage';
  } catch {
    return 'sage';
  }
}

const THEME_COLORS = { light: '#f4f6f9', dark: '#090b0e' } as const;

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
  notifyLookChange();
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
  notifyLookChange();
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
  notifyLookChange();
}

export function applyPalette(choice: PaletteChoice): void {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (choice === 'sage') root.removeAttribute('data-palette');
    else root.setAttribute('data-palette', choice);
  }
  try {
    localStorage.setItem(PALETTE_KEY, choice);
  } catch {
    // palette still applies for this session
  }
  notifyLookChange();
}

export function applyStoredTheme(): void {
  applyTheme(storedTheme());
  applyTextScale(storedTextScale());
  applyReducedMotion(storedReducedMotion());
  applyPalette(storedPalette());
}
