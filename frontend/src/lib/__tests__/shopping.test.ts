import { describe, expect, it } from 'vitest';
import { catalog } from '../../engine/__tests__/helpers';
import {
  FALLBACK_DEPARTMENT,
  HOUSEHOLD_DEPARTMENT,
  QUICK_SHOPPING_PRESETS,
  formatPantryText,
  formatRemainingShoppingText,
  guessDepartment,
  hasManualItemName,
  normalizeSearch,
  pantryStepAmount,
  quickAdjustPantryQty,
  shoppingDepartments,
  sortPantryByExpiry,
} from '../shopping';

describe('shopping helpers', () => {
  const cat = catalog();

  it('normalizes search text case-insensitively and folds ё to е', () => {
    expect(normalizeSearch('  Свёкла красная  ')).toBe('свекла красная');
  });

  it('checks duplicate manual line names cleanly', () => {
    expect(hasManualItemName(['Салфетки', 'Чай зелёный'], 'салфетки')).toBe(true);
    expect(hasManualItemName(['Салфетки'], 'кофе')).toBe(false);
    expect(QUICK_SHOPPING_PRESETS.length).toBeGreaterThanOrEqual(6);
  });

  it('guesses store department from catalog product names and household keywords', () => {
    expect(guessDepartment('хлеб бородинский', cat)).toBe('Хлеб');
    expect(guessDepartment('бородинский хлеб', cat)).toBe('Хлеб');
    expect(guessDepartment('молоко 2,5%', cat)).toBe('Молочные продукты и яйца');
    expect(guessDepartment('яблоки зеленые', cat)).toBe('Овощи и фрукты');
    expect(guessDepartment('Бумажные салфетки', cat)).toBe(HOUSEHOLD_DEPARTMENT);
    expect(guessDepartment('Непонятная редкость 123', cat)).toBe(FALLBACK_DEPARTMENT);
    expect(guessDepartment('   ', cat)).toBe(FALLBACK_DEPARTMENT);
  });

  it('builds an ordered, deduplicated list of departments keeping Другое last', () => {
    const list = shoppingDepartments(cat, ['Хлеб', 'Спецтовары']);
    expect(list[0]).toBe(cat.reference.departments[0]);
    expect(list).toContain(HOUSEHOLD_DEPARTMENT);
    expect(list).toContain('Спецтовары');
    expect(list[list.length - 1]).toBe(FALLBACK_DEPARTMENT);
    expect(new Set(list).size).toBe(list.length);
  });

  it('steps pantry quantities cleanly and signals removal at or below zero', () => {
    expect(pantryStepAmount(2, 'pcs')).toBe(1);
    expect(pantryStepAmount(1200, 'g')).toBe(250);
    expect(pantryStepAmount(500, 'ml')).toBe(100);
    expect(pantryStepAmount(80, 'g')).toBe(25);
    expect(pantryStepAmount(30, 'g')).toBe(10);

    expect(quickAdjustPantryQty(2, 'pcs', 1)).toBe(3);
    expect(quickAdjustPantryQty(1, 'pcs', -1)).toBe(0);
    expect(quickAdjustPantryQty(500, 'g', -1)).toBe(400);
    expect(quickAdjustPantryQty(10, 'g', -1)).toBe(0);
  });

  it('sorts pantry items by earliest expiry date first, placing undated items at the end', () => {
    const ids = Object.keys(cat.products).slice(0, 3);
    const [a, b, c] = [ids[0]!, ids[1]!, ids[2]!];
    const sorted = sortPantryByExpiry(
      [
        { id: '1', product_id: a, expires: null },
        { id: '2', product_id: b, expires: '2026-12-20' },
        { id: '3', product_id: c, expires: '2026-12-10' },
      ],
      cat,
    );
    expect(sorted.map((x) => x.id)).toEqual(['3', '2', '1']);
  });

  it('formats pantry items grouped by location with expiry dates', () => {
    expect(formatPantryText([], cat)).toBe('');
    const ids = Object.keys(cat.products).slice(0, 2);
    const first = ids[0]!;
    const second = ids[1]!;
    const text = formatPantryText(
      [
        { product_id: first, qty: 1000, unit: 'ml', location: 'fridge', expires: '2026-12-10' },
        { product_id: second, qty: 3, unit: 'pcs', location: 'pantry', expires: null },
      ],
      cat,
      { fridge: 'Холодильник', pantry: 'Кладовая' },
    );
    expect(text).toContain('Запасы дома:');
    expect(text).toContain('Холодильник:');
    expect(text).toContain(`${cat.products[first]!.name} — 1 л (до 10.12)`);
    expect(text).toContain('Кладовая:');
    expect(text).toContain(`${cat.products[second]!.name} — 3 шт.`);
  });

  it('formats only unbought, not-at-home shopping items in department order', () => {
    const text = formatRemainingShoppingText(
      [
        { name: 'Картофель', department: 'Овощи и фрукты', to_buy: 1500, unit: 'g', purchased: false, at_home: false },
        { name: 'Молоко', department: 'Молочка', to_buy: 1000, unit: 'ml', purchased: true, at_home: false },
        { name: 'Лук', department: 'Овощи и фрукты', to_buy: 0, unit: 'g', purchased: false, at_home: false },
      ],
      [
        { name: 'Салфетки', department: 'Хозтовары', qty: 2, unit: 'уп.', purchased: false, at_home: false },
        { name: 'Соль', department: 'Бакалея', qty: null, unit: null, purchased: false, at_home: true },
      ],
      ['Овощи и фрукты', 'Молочка', 'Хозтовары'],
    );
    expect(text).toContain('Осталось купить:');
    expect(text).toContain('Овощи и фрукты:\n• Картофель — 1,5 кг');
    expect(text).toContain('Хозтовары:\n• Салфетки — 2 уп.');
    expect(text).not.toContain('Молоко');
    expect(text).not.toContain('Лук');
    expect(text).not.toContain('Соль');
    expect(formatRemainingShoppingText([], [], [])).toBe('');
  });
});
