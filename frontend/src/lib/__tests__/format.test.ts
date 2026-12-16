import { describe, expect, it } from 'vitest';
import { bmiLabel, macroEnergyShare, macroPresetGrams, readingMinutes, unitPriceLabel } from '../format';

describe('unitPriceLabel', () => {
  it('computes equivalent price per 1 kg, 1 l, or 1 pc', () => {
    expect(unitPriceLabel(90, 900, 'g')).toBe('≈ 100 ₽ за 1 кг');
    expect(unitPriceLabel(80, 500, 'ml')).toBe('≈ 160 ₽ за 1 л');
    expect(unitPriceLabel(240, 10, 'pcs')).toBe('≈ 24 ₽ за 1 шт.');
    expect(unitPriceLabel(300, 2, 'kg')).toBe('≈ 150 ₽ за 1 кг');
    expect(unitPriceLabel(190, 1.5, 'l')).toMatch(/≈ 126[,.]67 ₽ за 1 л/);
  });

  it('returns null when unit is already 1 base unit or values are missing/invalid', () => {
    expect(unitPriceLabel(100, 1, 'kg')).toBeNull();
    expect(unitPriceLabel(100, 1, 'l')).toBeNull();
    expect(unitPriceLabel(15, 1, 'pcs')).toBeNull();
    expect(unitPriceLabel(null, 500, 'g')).toBeNull();
    expect(unitPriceLabel(100, 0, 'g')).toBeNull();
    expect(unitPriceLabel(0, 500, 'g')).toBeNull();
  });
});

describe('bmiLabel', () => {
  it('formats BMI for valid measurements and rejects invalid inputs', () => {
    expect(bmiLabel(175, 70)).toMatch(/^ИМТ ≈ 22[,.]9$/);
    expect(bmiLabel(180, 81)).toMatch(/^ИМТ ≈ 25$/);
    expect(bmiLabel(null, 70)).toBeNull();
    expect(bmiLabel(175, null)).toBeNull();
    expect(bmiLabel(10, 70)).toBeNull();
    expect(bmiLabel(175, 500)).toBeNull();
  });
});

describe('readingMinutes', () => {
  it('estimates at least 1 minute for short copy and scales by word count', () => {
    expect(readingMinutes('Короткая заметка')).toBe(1);
    expect(readingMinutes(Array.from({ length: 360 }, () => 'слово').join(' '))).toBe(2);
  });
});

describe('macroEnergyShare', () => {
  it('returns caloric percentage shares summing to 100 and null on empty macros', () => {
    expect(macroEnergyShare(0, 0, 0)).toBeNull();
    const share = macroEnergyShare(50, 20, 100);
    // P: 200 kcal (26%), F: 180 kcal (23%), C: 400 kcal (remainder 51%) -> 100%
    expect(share).toEqual({ proteinPct: 26, fatPct: 23, carbsPct: 51 });
    expect(share!.proteinPct + share!.fatPct + share!.carbsPct).toBe(100);
  });
});

describe('macroPresetGrams', () => {
  it('calculates gram targets from kcal and P/F/C ratios', () => {
    expect(macroPresetGrams(2000, { p: 30, f: 30, c: 40 })).toEqual({
      protein: 150,
      fat: 67,
      carbs: 200,
    });
    expect(macroPresetGrams(1800, { p: 35, f: 25, c: 40 })).toEqual({
      protein: 158,
      fat: 50,
      carbs: 180,
    });
  });

  it('returns null for missing or non-positive inputs', () => {
    expect(macroPresetGrams(null, { p: 30, f: 30, c: 40 })).toBeNull();
    expect(macroPresetGrams(0, { p: 30, f: 30, c: 40 })).toBeNull();
    expect(macroPresetGrams(2000, { p: 0, f: 0, c: 0 })).toBeNull();
  });
});
