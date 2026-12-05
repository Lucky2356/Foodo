import type { BaseUnit, Catalog } from '../engine';
import { cleanQty } from '../engine';

const HOUSEHOLD_KEYWORDS = [
  'салфетк',
  'губк',
  'мыл',
  'порошок',
  'бумаг',
  'пакет',
  'фольг',
  'пергамент',
  'пленк',
  'моюще',
  'средств',
  'зубочист',
  'ватн',
  'шампун',
  'гел',
  'щетк',
  'перчатк',
];

export const HOUSEHOLD_DEPARTMENT = 'Хозтовары';
export const FALLBACK_DEPARTMENT = 'Другое';

export function normalizeSearch(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, 'е');
}

/**
 * Guesses a store department for a hand-added shopping line by matching against catalog product names,
 * falling back to common household goods keywords or «Другое».
 */
export function guessDepartment(name: string, catalog: Catalog): string {
  const q = normalizeSearch(name);
  if (!q) return FALLBACK_DEPARTMENT;

  const products = Object.values(catalog.products);
  let bestDept: string | null = null;
  let bestRank = Infinity;

  for (const p of products) {
    const pName = normalizeSearch(p.name);
    if (!pName) continue;
    const purchasablePenalty = p.purchasable === false ? 10 : 0;

    if (pName === q) {
      return p.department;
    }

    let rank = Infinity;
    if (q.length >= 3 && pName.startsWith(q)) {
      rank = 20 + pName.length;
    } else if (pName.length >= 3 && (q.startsWith(`${pName} `) || q.includes(` ${pName}`))) {
      rank = 100 - Math.min(80, pName.length);
    } else if (q.length >= 4 && pName.includes(q)) {
      rank = 200 + pName.length;
    } else if (pName.length >= 4 && q.includes(pName)) {
      rank = 300 - Math.min(80, pName.length);
    }

    const totalRank = rank + purchasablePenalty;
    if (totalRank < bestRank) {
      bestRank = totalRank;
      bestDept = p.department;
    }
  }

  if (bestDept) return bestDept;
  if (HOUSEHOLD_KEYWORDS.some((kw) => q.includes(kw))) return HOUSEHOLD_DEPARTMENT;
  return FALLBACK_DEPARTMENT;
}

/**
 * Ordered, deduplicated department list for shopping pickers and grouping.
 */
export function shoppingDepartments(catalog: Catalog, extra: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (d: string) => {
    const trimmed = d.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  for (const d of catalog.reference.departments) {
    if (d !== FALLBACK_DEPARTMENT) push(d);
  }
  push(HOUSEHOLD_DEPARTMENT);
  for (const d of extra) {
    if (d !== FALLBACK_DEPARTMENT) push(d);
  }
  push(FALLBACK_DEPARTMENT);
  return out;
}

/** Smart step size when clicking − / + on a pantry row so weight/volume edits take one tap. */
export function pantryStepAmount(qty: number, unit: BaseUnit): number {
  if (unit === 'pcs') return 1;
  if (qty >= 1000) return 250;
  if (qty >= 200) return 100;
  if (qty >= 50) return 25;
  return 10;
}

/**
 * Returns the next positive quantity after tapping − / +, or 0 when decrementing should remove the row.
 */
export function quickAdjustPantryQty(qty: number, unit: BaseUnit, delta: 1 | -1): number {
  const step = pantryStepAmount(qty, unit);
  const next = cleanQty(qty + delta * step);
  return next <= 1e-6 ? 0 : next;
}
