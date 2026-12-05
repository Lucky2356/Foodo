import { afterEach, describe, expect, it } from 'vitest';
import {
  applyReducedMotion,
  applyStoredTheme,
  applyTextScale,
  applyTheme,
  storedReducedMotion,
  storedTextScale,
  storedTheme,
} from '../theme';

describe('theme preferences', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  it('defaults safely when localStorage is unavailable', () => {
    expect(storedTheme()).toBe('system');
    expect(storedTextScale()).toBe('normal');
    expect(storedReducedMotion()).toBe(false);
    expect(() => applyStoredTheme()).not.toThrow();
  });

  it('persists and reads back theme, text scale, and reduced motion', () => {
    const store = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    };

    applyTheme('dark');
    applyTextScale('large');
    applyReducedMotion(true);

    expect(storedTheme()).toBe('dark');
    expect(storedTextScale()).toBe('large');
    expect(storedReducedMotion()).toBe(true);

    applyTheme('system');
    applyTextScale('normal');
    applyReducedMotion(false);

    expect(storedTheme()).toBe('system');
    expect(storedTextScale()).toBe('normal');
    expect(storedReducedMotion()).toBe(false);
  });
});
