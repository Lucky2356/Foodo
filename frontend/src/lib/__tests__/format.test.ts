import { describe, expect, it } from 'vitest';
import { unitPriceLabel } from '../format';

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
