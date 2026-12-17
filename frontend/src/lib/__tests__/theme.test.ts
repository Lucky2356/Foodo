import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPalette,
  applyReducedMotion,
  applyStoredTheme,
  applyTextScale,
  applyTheme,
  storedPalette,
  storedReducedMotion,
  storedTextScale,
  storedTheme,
} from '../theme';

describe('theme preferences', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
    delete (globalThis as Record<string, unknown>).document;
  });

  it('defaults safely when localStorage is unavailable', () => {
    expect(storedTheme()).toBe('system');
    expect(storedPalette()).toBe('sage');
    expect(storedTextScale()).toBe('normal');
    expect(storedReducedMotion()).toBe(false);
    expect(() => applyStoredTheme()).not.toThrow();
  });

  it('persists and reads back theme, palette, text scale, and reduced motion', () => {
    const store = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };

    applyTheme('dark');
    applyPalette('berry');
    applyTextScale('large');
    applyReducedMotion(true);

    expect(storedTheme()).toBe('dark');
    expect(storedPalette()).toBe('berry');
    expect(storedTextScale()).toBe('large');
    expect(storedReducedMotion()).toBe(true);

    applyPalette('terracotta');
    expect(storedPalette()).toBe('terracotta');

    applyTheme('system');
    applyPalette('sage');
    applyTextScale('normal');
    applyReducedMotion(false);

    expect(storedTheme()).toBe('system');
    expect(storedPalette()).toBe('sage');
    expect(storedTextScale()).toBe('normal');
    expect(storedReducedMotion()).toBe(false);
  });

  it('syncs data attributes and theme-color meta tags onto document', () => {
    const attrs = new Map<string, string>();
    const metas = [
      { media: '(prefers-color-scheme: light)', content: '' },
      { media: '(prefers-color-scheme: dark)', content: '' },
    ];
    (globalThis as Record<string, unknown>).document = {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        removeAttribute: (k: string) => attrs.delete(k),
      },
      querySelectorAll: () => metas,
    };

    applyTheme('dark');
    applyPalette('terracotta');
    applyTextScale('large');
    applyReducedMotion(true);

    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-palette')).toBe('terracotta');
    expect(attrs.get('data-text')).toBe('large');
    expect(attrs.get('data-motion')).toBe('reduce');
    expect(metas.map((m) => m.content)).toEqual(['#0c0e0d', '#0c0e0d']);

    applyTheme('system');
    applyPalette('sage');
    applyTextScale('normal');
    applyReducedMotion(false);

    expect(attrs.size).toBe(0);
    expect(metas.map((m) => m.content)).toEqual(['#f7f3ea', '#0c0e0d']);
  });
});
