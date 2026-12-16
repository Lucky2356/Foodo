import { describe, expect, it } from 'vitest';
import type { Catalog, PantryItem, Product, Recipe } from '../../engine';
import {
  buildMissingManualLines,
  formatFullRecipeText,
  formatRecipeIngredientsText,
  ingredientPantryMatch,
  recipePantryCoverage,
  similarRecipes,
} from '../recipePantry';

const potato: Product = {
  id: 'potato',
  name: 'Картофель',
  category: 'vegetables',
  department: 'Овощи и фрукты',
  state: 'raw',
  base_unit: 'g',
  edible_fraction: 1,
  allergens: [],
  contains: [],
  composition_known: true,
  source: 'test',
  nutrients: {},
};

const water: Product = {
  id: 'water',
  name: 'Вода',
  category: 'other',
  department: 'Другое',
  state: 'raw',
  base_unit: 'ml',
  edible_fraction: 1,
  allergens: [],
  contains: [],
  composition_known: true,
  purchasable: false,
  source: 'test',
  nutrients: {},
};

const milk: Product = {
  id: 'milk',
  name: 'Молоко',
  category: 'dairy',
  department: 'Молочные продукты',
  state: 'raw',
  base_unit: 'ml',
  edible_fraction: 1,
  allergens: ['milk'],
  contains: [],
  composition_known: true,
  source: 'test',
  nutrients: {},
};

function makeRecipe(id: string, category: string, withPhoto = false): Recipe {
  return {
    id,
    version: 1,
    name: `Блюдо ${id}`,
    description: '',
    category,
    meal_types: ['lunch'],
    servings: 2,
    yield_g: 400,
    ingredients: [
      { product: 'potato', qty: 300, unit: 'g' },
      { product: 'milk', qty: 200, unit: 'ml' },
      { product: 'water', qty: 500, unit: 'ml' },
    ],
    methods: [{ id: 'stove', name: 'Плита', equipment: ['stove'], active_min: 10, total_min: 20, steps: ['Сварить'] }],
    techniques: null,
    diet_tags: [],
    container_ok: true,
    source: 'test',
    image: withPhoto ? { url: 'photos/x.webp', source: 's', license: 'CC' } : null,
  };
}

const catalog: Catalog = {
  products: { potato, milk, water },
  recipes: {
    r1: makeRecipe('r1', 'soup', false),
    r2: makeRecipe('r2', 'soup', true),
    r3: makeRecipe('r3', 'soup', false),
    r4: makeRecipe('r4', 'salad', true),
  },
  reference: {
    sources: [],
    nutrients: [],
    allergens: [],
    categories: [],
    departments: ['Овощи и фрукты', 'Молочные продукты', 'Другое'],
    equipment: [],
    skill_levels: [],
    techniques: [],
    diet_modes: [],
    diet_tags: [],
    diet_rules: { version: '1' },
    meal_slots: [],
    recipe_categories: [],
    stores: [],
  },
  targetSets: {},
};

describe('ingredientPantryMatch', () => {
  it('ignores expired lots and distinguishes enough vs partial vs none', () => {
    const pantry: PantryItem[] = [
      { id: 'p1', product_id: 'potato', qty: 200, unit: 'g', location: null, expires: '2026-12-10' },
      { id: 'p2', product_id: 'potato', qty: 500, unit: 'g', location: null, expires: '2026-12-01' },
      { id: 'p3', product_id: 'milk', qty: 250, unit: 'ml', location: null, expires: null },
    ];
    expect(ingredientPantryMatch(potato, 300, 'g', pantry, '2026-12-05')).toEqual({
      status: 'partial',
      availableBase: 200,
      missingBase: 100,
      baseUnit: 'g',
    });
    expect(ingredientPantryMatch(milk, 200, 'ml', pantry, '2026-12-05')).toEqual({
      status: 'enough',
      availableBase: 250,
      missingBase: 0,
      baseUnit: 'ml',
    });
  });

  it('scores recipe pantry coverage excluding non-purchasable water', () => {
    const partialPantry: PantryItem[] = [
      { id: 'p1', product_id: 'potato', qty: 100, unit: 'g', location: null, expires: null },
      { id: 'p2', product_id: 'milk', qty: 250, unit: 'ml', location: null, expires: null },
    ];
    expect(recipePantryCoverage(catalog.recipes.r1!, catalog, partialPantry, '2026-12-05')).toEqual({
      matched: 1,
      partialOrMatched: 2,
      total: 2,
      ratio: 0.5,
      ready: false,
    });

    const fullPantry: PantryItem[] = [
      { id: 'p1', product_id: 'potato', qty: 300, unit: 'g', location: null, expires: null },
      { id: 'p2', product_id: 'milk', qty: 200, unit: 'ml', location: null, expires: null },
    ];
    expect(recipePantryCoverage(catalog.recipes.r1!, catalog, fullPantry, '2026-12-05')).toEqual({
      matched: 2,
      partialOrMatched: 2,
      total: 2,
      ratio: 1,
      ready: true,
    });
  });
});

describe('buildMissingManualLines', () => {
  it('excludes non-purchasable, full pantry items, and already-manual items', () => {
    const pantry: PantryItem[] = [{ id: 'p1', product_id: 'milk', qty: 500, unit: 'ml', location: null, expires: null }];
    let seq = 0;
    const lines = buildMissingManualLines({
      recipe: catalog.recipes.r1!,
      catalog,
      pantryItems: pantry,
      scale: 2,
      today: '2026-12-05',
      existingManualNames: [],
      makeId: () => `m-${++seq}`,
    });
    expect(lines).toEqual([
      {
        id: 'm-1',
        name: 'Картофель',
        qty: 600,
        unit: 'g',
        department: 'Овощи и фрукты',
        price_kop: null,
      },
    ]);

    const skipped = buildMissingManualLines({
      recipe: catalog.recipes.r1!,
      catalog,
      pantryItems: pantry,
      scale: 2,
      today: '2026-12-05',
      existingManualNames: ['картофель'],
      makeId: () => `m-${++seq}`,
    });
    expect(skipped).toEqual([]);
  });
});

describe('formatRecipeIngredientsText', () => {
  it('formats scaled recipe ingredients and optional unit conversions as plain text', () => {
    const text = formatRecipeIngredientsText(catalog.recipes.r1!, catalog, 4, { 0: 'kg' });
    expect(text).toContain('Блюдо r1 (4 порции):');
    expect(text).toContain('- Картофель — 0,6 кг');
    expect(text).toContain('- Молоко — 400 мл');
    expect(text).toMatch(/- Вода — 1[\s\u00a0]000 мл/);
  });

  it('formats complete recipe with preparation steps for clipboard sharing', () => {
    const r = catalog.recipes.r1!;
    const text = formatFullRecipeText(r, catalog, r.methods[0]!, 2);
    expect(text).toContain('Блюдо r1 (2 порции):');
    expect(text).toContain('Приготовление (плита, 20 мин (активно 10 мин)):');
    expect(text).toContain('1. Сварить');
  });
});

describe('similarRecipes', () => {
  it('picks same-category recipes excluding the current one and preferring photos', () => {
    const sim = similarRecipes(catalog, catalog.recipes.r1!, 3);
    expect(sim.map((r) => r.id)).toEqual(['r2', 'r3']);
  });
});
