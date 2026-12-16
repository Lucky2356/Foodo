import { UNIT_NAMES } from '../engine';

export function rub(kop: number | null | undefined): string {
  if (kop === null || kop === undefined) return 'нет цены';
  return `${(kop / 100).toLocaleString('ru-RU', { minimumFractionDigits: kop % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })} ₽`;
}

export function num(value: number, digits = 0): string {
  return value.toLocaleString('ru-RU', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function kcal(value: number): string {
  return `${num(Math.round(value))} ккал`;
}

export function grams(value: number): string {
  return value >= 1000 ? `${num(value / 1000, 2)} кг` : `${num(value, value < 10 ? 1 : 0)} г`;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

export function portionLabel(factor: number): string {
  if (factor === 1) return '1 порция';
  // A fraction takes the genitive singular: «0,5 порции», «1,5 порции»; whole numbers decline as usual.
  if (!Number.isInteger(factor)) return `${num(factor, 2)} порции`;
  return `${num(factor, 2)} ${plural(factor, 'порция', 'порции', 'порций')}`;
}

export function minutes(total: number): string {
  if (total < 60) return `${total} мин`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h} ч` : `${h} ч ${m} мин`;
}

export function newId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** What to buy: pieces are bought whole (1,5 яйца → 2 шт.); mass and volume stay exact. */
export function buyAmount(value: number, unit: string): number {
  return unit === 'pcs' ? Math.ceil(value - 1e-9) : value;
}

/** An amount in a base unit for people: 1 500 г → «1,5 кг», 2 000 мл → «2 л». */
export function quantity(value: number, unit: string): string {
  const name = (UNIT_NAMES as Record<string, string>)[unit] ?? unit;
  if (unit === 'g' && value >= 1000) return `${num(value / 1000, 2)} кг`;
  if (unit === 'ml' && value >= 1000) return `${num(value / 1000, 2)} л`;
  return `${num(value, value < 10 ? 1 : 0)} ${name}`;
}

/** Readable unit-price equivalent for PriceSheet (e.g. 90 ₽ за 900 г → «≈ 100 ₽ за 1 кг»). */
export function unitPriceLabel(priceRub: number | null, packageSize: number | null, packageUnit: string): string | null {
  if (priceRub === null || packageSize === null || !Number.isFinite(priceRub) || !Number.isFinite(packageSize)) return null;
  if (priceRub <= 0 || packageSize <= 0) return null;
  if (packageUnit === 'g') {
    const perKg = (priceRub / packageSize) * 1000;
    return `≈ ${rub(Math.round(perKg * 100))} за 1 кг`;
  }
  if (packageUnit === 'ml') {
    const perL = (priceRub / packageSize) * 1000;
    return `≈ ${rub(Math.round(perL * 100))} за 1 л`;
  }
  if (packageUnit === 'kg' && Math.abs(packageSize - 1) > 1e-6) {
    const perKg = priceRub / packageSize;
    return `≈ ${rub(Math.round(perKg * 100))} за 1 кг`;
  }
  if (packageUnit === 'l' && Math.abs(packageSize - 1) > 1e-6) {
    const perL = priceRub / packageSize;
    return `≈ ${rub(Math.round(perL * 100))} за 1 л`;
  }
  if (packageUnit === 'pcs' && Math.abs(packageSize - 1) > 1e-6) {
    const perPc = priceRub / packageSize;
    return `≈ ${rub(Math.round(perPc * 100))} за 1 шт.`;
  }
  return null;
}

/** Calculates body mass index label when plausible height & weight are entered. */
export function bmiLabel(heightCm: number | null | undefined, weightKg: number | null | undefined): string | null {
  if (heightCm == null || weightKg == null || !Number.isFinite(heightCm) || !Number.isFinite(weightKg)) return null;
  if (heightCm < 50 || heightCm > 260 || weightKg < 10 || weightKg > 350) return null;
  const bmi = weightKg / (heightCm / 100) ** 2;
  return `ИМТ ≈ ${num(Math.round(bmi * 10) / 10, 1)}`;
}

/** Estimates reading time in minutes (at ~180 words per minute, minimum 1 min). */
export function readingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 180));
}

/** Computes caloric percentage split between protein (4 kcal/g), fat (9 kcal/g), and carbs (4 kcal/g). */
export function macroEnergyShare(
  proteinG: number,
  fatG: number,
  carbsG: number,
): { proteinPct: number; fatPct: number; carbsPct: number } | null {
  const p = Math.max(0, proteinG) * 4;
  const f = Math.max(0, fatG) * 9;
  const c = Math.max(0, carbsG) * 4;
  const total = p + f + c;
  if (!Number.isFinite(total) || total <= 0) return null;
  const proteinPct = Math.round((p / total) * 100);
  const fatPct = Math.round((f / total) * 100);
  const carbsPct = Math.max(0, 100 - proteinPct - fatPct);
  return { proteinPct, fatPct, carbsPct };
}

/** Computes rounded daily macro gram targets from a calorie budget and P/F/C energy percentages. */
export function macroPresetGrams(
  kcalTarget: number | null | undefined,
  ratios: { p: number; f: number; c: number },
): { protein: number; fat: number; carbs: number } | null {
  if (kcalTarget == null || !Number.isFinite(kcalTarget) || kcalTarget <= 0) return null;
  const totalPct = ratios.p + ratios.f + ratios.c;
  if (!Number.isFinite(totalPct) || totalPct <= 0) return null;
  return {
    protein: Math.round((kcalTarget * (ratios.p / totalPct)) / 4),
    fat: Math.round((kcalTarget * (ratios.f / totalPct)) / 9),
    carbs: Math.round((kcalTarget * (ratios.c / totalPct)) / 4),
  };
}

/** «Сегодня» → «сегодня» for use after a comma. */
export function lowerFirst(text: string): string {
  return text ? text[0]!.toLowerCase() + text.slice(1) : text;
}
