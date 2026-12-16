import type { BaseUnit, Catalog } from '../engine';
import { cleanQty } from '../engine';
import { buyAmount, num, quantity } from './format';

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

export const QUICK_SHOPPING_PRESETS: readonly string[] = [
  'Молоко',
  'Хлеб',
  'Яйца',
  'Питьевая вода',
  'Салфетки',
  'Губки для посуды',
  'Чай',
  'Кофе',
];

export function normalizeSearch(value: string): string {
  return value.trim().toLowerCase().replace(/ё/g, 'е');
}

/** Checks whether a line with a matching normalized name is already present. */
export function hasManualItemName(existingNames: string[], candidate: string): boolean {
  const norm = normalizeSearch(candidate);
  if (!norm) return false;
  return existingNames.some((n) => normalizeSearch(n) === norm);
}

function searchTokens(value: string): string[] {
  return normalizeSearch(value)
    .split(/[\s,.;:!?()/%+-]+/)
    .filter((w) => w.length >= 3);
}

/**
 * Guesses a store department for a hand-added shopping line by matching against catalog product names,
 * falling back to common household goods keywords or «Другое».
 */
export function guessDepartment(name: string, catalog: Catalog): string {
  const q = normalizeSearch(name);
  if (!q) return FALLBACK_DEPARTMENT;

  const qTokens = searchTokens(name);
  const qFirst = qTokens[0] ?? '';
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

    const pTokens = searchTokens(p.name);
    const pFirst = pTokens[0] ?? '';
    let rank = Infinity;

    if (q.length >= 3 && pName.startsWith(q)) {
      rank = 20 + pName.length;
    } else if (pName.length >= 3 && (q.startsWith(`${pName} `) || q.includes(` ${pName}`))) {
      rank = 100 - Math.min(80, pName.length);
    } else if (qFirst && pFirst && qFirst === pFirst) {
      rank = 140 + pName.length;
    } else if (qFirst.length >= 5 && pFirst.length >= 5 && qFirst.slice(0, 5) === pFirst.slice(0, 5)) {
      rank = 170 + pName.length;
    } else if (qTokens.some((qt) => pTokens.includes(qt))) {
      rank = 210 + pName.length;
    } else if (q.length >= 4 && pName.includes(q)) {
      rank = 260 + pName.length;
    } else if (pName.length >= 4 && q.includes(pName)) {
      rank = 320 - Math.min(80, pName.length);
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

/** Sorts pantry items with known expiry dates first (earliest first), then items without dates by name. */
export function sortPantryByExpiry<T extends { expires: string | null; product_id: string }>(
  items: readonly T[],
  catalog: Catalog,
): T[] {
  const nameOf = (productId: string) => catalog.products[productId]?.name ?? productId;
  return [...items].sort((a, b) => {
    if (a.expires && b.expires) {
      return a.expires.localeCompare(b.expires) || nameOf(a.product_id).localeCompare(nameOf(b.product_id), 'ru');
    }
    if (a.expires) return -1;
    if (b.expires) return 1;
    return nameOf(a.product_id).localeCompare(nameOf(b.product_id), 'ru');
  });
}

/** Formats current pantry records into a copyable Russian checklist grouped by storage location. */
export function formatPantryText(
  items: readonly { product_id: string; qty: number; unit: BaseUnit; location: string | null; expires: string | null }[],
  catalog: Catalog,
  locationLabels: Record<string, string> = {},
): string {
  if (items.length === 0) return '';
  const nameOf = (productId: string) => catalog.products[productId]?.name ?? productId;
  const shortDate = (iso: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}.${m[2]}` : iso;
  };
  const groups = new Map<string, typeof items[number][]>();
  for (const item of items) {
    const key = item.location && locationLabels[item.location] ? locationLabels[item.location]! : (item.location || 'Без места');
    const arr = groups.get(key) ?? [];
    arr.push(item);
    groups.set(key, arr);
  }
  const hasMultipleGroups = groups.size > 1 || (groups.size === 1 && !groups.has('Без места'));
  const blocks: string[] = [];
  for (const [group, rows] of groups) {
    const sorted = [...rows].sort((a, b) => nameOf(a.product_id).localeCompare(nameOf(b.product_id), 'ru'));
    const lines = sorted.map((item) => {
      const exp = item.expires ? ` (до ${shortDate(item.expires)})` : '';
      return `• ${nameOf(item.product_id)} — ${quantity(item.qty, item.unit)}${exp}`;
    });
    blocks.push(hasMultipleGroups ? `${group}:\n${lines.join('\n')}` : lines.join('\n'));
  }
  return `Запасы дома:\n${blocks.join('\n\n')}`;
}

/** Formats only remaining (unbought and not at home) shopping lines grouped by department. */
export function formatRemainingShoppingText(
  lines: readonly { name: string; department: string; to_buy: number; unit: string; purchased: boolean; at_home: boolean }[],
  manualLines: readonly { name: string; department: string; qty: number | null; unit: string | null; purchased: boolean; at_home: boolean }[],
  departments: readonly string[],
): string {
  const byDept = new Map<string, string[]>();
  const addLine = (dept: string, text: string) => {
    const key = dept || FALLBACK_DEPARTMENT;
    const arr = byDept.get(key) ?? [];
    arr.push(text);
    byDept.set(key, arr);
  };
  for (const l of lines) {
    if (l.purchased || l.at_home || l.to_buy <= 0) continue;
    addLine(l.department, `• ${l.name} — ${quantity(buyAmount(l.to_buy, l.unit), l.unit)}`);
  }
  for (const m of manualLines) {
    if (m.purchased || m.at_home) continue;
    const suffix = m.qty !== null && m.unit ? ` — ${num(m.qty, 2)} ${m.unit}` : '';
    addLine(m.department, `• ${m.name}${suffix}`);
  }
  if (byDept.size === 0) return '';
  const ordered = [
    ...departments.filter((d) => byDept.has(d)),
    ...[...byDept.keys()].filter((d) => !departments.includes(d)),
  ];
  const blocks = ordered.map((d) => `${d}:\n${byDept.get(d)!.join('\n')}`);
  return `Осталось купить:\n\n${blocks.join('\n\n')}`;
}
