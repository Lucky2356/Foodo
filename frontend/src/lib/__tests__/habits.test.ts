import { describe, expect, it } from 'vitest';
import { formatWaterTime, habitStreak, parseWaterMl } from '../habits';

describe('habitStreak', () => {
  it('returns 0 when empty or broken before yesterday', () => {
    expect(habitStreak([], '2026-12-05')).toBe(0);
    expect(habitStreak(['2026-12-01', '2026-12-02'], '2026-12-05')).toBe(0);
  });

  it('counts an ongoing streak when today is not yet marked', () => {
    expect(habitStreak(['2026-12-02', '2026-12-03', '2026-12-04'], '2026-12-05')).toBe(3);
  });

  it('includes today and stops at the first gap', () => {
    expect(habitStreak(['2026-12-01', '2026-12-03', '2026-12-04', '2026-12-05'], '2026-12-05')).toBe(3);
  });
});

describe('parseWaterMl', () => {
  it('accepts integers from 1 to 5000 and rejects out-of-range or decimal values', () => {
    expect(parseWaterMl(1)).toBe(1);
    expect(parseWaterMl(350)).toBe(350);
    expect(parseWaterMl(5000)).toBe(5000);
    expect(parseWaterMl(0)).toBeNull();
    expect(parseWaterMl(-100)).toBeNull();
    expect(parseWaterMl(5001)).toBeNull();
    expect(parseWaterMl(250.5)).toBeNull();
    expect(parseWaterMl(Number.NaN)).toBeNull();
    expect(parseWaterMl(null)).toBeNull();
  });
});

describe('formatWaterTime', () => {
  it('formats ISO timestamp in the member timezone and handles invalid dates', () => {
    expect(formatWaterTime('2026-12-05T10:15:00Z', 'Europe/Moscow')).toBe('13:15');
    expect(formatWaterTime('not-a-date', 'Europe/Moscow')).toBe('');
  });
});
