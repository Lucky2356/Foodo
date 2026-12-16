import { UNIT_NAMES, cleanQty, convertQuantity, toBase } from '../engine';
import type { BaseUnit, Catalog, CookingMethod, Ingredient, ManualLine, PantryItem, Product, Recipe, RecipeUnit } from '../engine';
import { minutes, num, plural } from './format';
import { guessDepartment, normalizeSearch } from './shopping';

export interface IngredientPantryMatch {
  status: 'enough' | 'partial' | 'none' | 'unknown';
  availableBase: number;
  missingBase: number | null;
  baseUnit: BaseUnit | null;
}

export interface RecipePantryCoverage {
  matched: number;
  partialOrMatched: number;
  total: number;
  ratio: number;
  ready: boolean;
}

/**
 * Compares a scaled recipe ingredient against non-expired pantry records.
 * Returns `missingBase: null` when units cannot be converted to the product base unit.
 */
export function ingredientPantryMatch(
  product: Product | undefined,
  neededQty: number,
  neededUnit: Ingredient['unit'],
  pantryItems: readonly PantryItem[],
  today: string,
): IngredientPantryMatch {
  if (!product) {
    return { status: 'unknown', availableBase: 0, missingBase: null, baseUnit: null };
  }
  const availableBase = pantryItems
    .filter((item) => item.product_id === product.id && (!item.expires || item.expires >= today))
    .reduce((sum, item) => {
      const converted = toBase(product, item.qty, item.unit);
      return sum + (converted ?? (item.unit === product.base_unit ? item.qty : 0));
    }, 0);

  const neededBase = toBase(product, neededQty, neededUnit);
  if (neededBase === null) {
    return {
      status: availableBase > 0 ? 'partial' : 'none',
      availableBase: cleanQty(availableBase),
      missingBase: null,
      baseUnit: product.base_unit,
    };
  }
  const diff = cleanQty(neededBase - availableBase);
  if (diff <= 1e-6) {
    return { status: 'enough', availableBase: cleanQty(availableBase), missingBase: 0, baseUnit: product.base_unit };
  }
  if (availableBase > 0) {
    return { status: 'partial', availableBase: cleanQty(availableBase), missingBase: diff, baseUnit: product.base_unit };
  }
  return { status: 'none', availableBase: 0, missingBase: cleanQty(neededBase), baseUnit: product.base_unit };
}

/**
 * Counts how many purchasable recipe ingredients are currently covered in non-expired pantry.
 */
export function recipePantryCoverage(
  recipe: Recipe,
  catalog: Catalog,
  pantryItems: readonly PantryItem[],
  today: string,
): RecipePantryCoverage {
  let matched = 0;
  let partialOrMatched = 0;
  let total = 0;
  for (const ing of recipe.ingredients) {
    const product = catalog.products[ing.product];
    if (product?.purchasable === false) continue;
    total += 1;
    const m = ingredientPantryMatch(product, ing.qty, ing.unit, pantryItems, today);
    if (m.status === 'enough') {
      matched += 1;
      partialOrMatched += 1;
    } else if (m.status === 'partial') {
      partialOrMatched += 1;
    }
  }
  const ratio = total > 0 ? matched / total : 0;
  return { matched, partialOrMatched, total, ratio, ready: total > 0 && matched === total };
}

/**
 * Builds deduplicated ManualLine entries for purchasable recipe ingredients missing from pantry
 * and not already present in the current manual shopping list.
 */
export function buildMissingManualLines(params: {
  recipe: Recipe;
  catalog: Catalog;
  pantryItems: readonly PantryItem[];
  scale: number;
  today: string;
  existingManualNames: readonly string[];
  makeId: () => string;
}): ManualLine[] {
  const { recipe, catalog, pantryItems, scale, today, existingManualNames, makeId } = params;
  const seenNames = new Set(existingManualNames.map(normalizeSearch).filter(Boolean));
  const grouped = new Map<string, { product: Product | undefined; name: string; unit: BaseUnit | null; qty: number }>();

  for (const ing of recipe.ingredients) {
    const product = catalog.products[ing.product];
    if (product?.purchasable === false) continue;
    const match = ingredientPantryMatch(product, ing.qty * scale, ing.unit, pantryItems, today);
    if (match.status === 'enough') continue;
    const name = product?.name ?? ing.product;
    const key = normalizeSearch(name);
    if (!key || seenNames.has(key)) continue;

    const addQty = match.missingBase !== null ? match.missingBase : cleanQty(ing.qty * scale);
    const addUnit = match.baseUnit ?? (ing.unit === 'g' || ing.unit === 'ml' || ing.unit === 'pcs' ? ing.unit : null);
    const prev = grouped.get(key);
    if (!prev) {
      grouped.set(key, { product, name, unit: addUnit, qty: addQty });
    } else if (prev.unit && prev.unit === addUnit) {
      prev.qty = cleanQty(prev.qty + addQty);
    }
  }

  const lines: ManualLine[] = [];
  for (const entry of grouped.values()) {
    lines.push({
      id: makeId(),
      name: entry.name,
      qty: entry.qty > 0 ? entry.qty : null,
      unit: entry.unit,
      department: entry.product?.department || guessDepartment(entry.name, catalog),
      price_kop: null,
    });
  }
  return lines;
}

/** Formats scaled recipe ingredients as a plain-text checklist ready to copy or share. */
export function formatRecipeIngredientsText(
  recipe: Recipe,
  catalog: Catalog,
  servings = recipe.servings,
  units: Record<number, RecipeUnit> = {},
): string {
  const safeServings = servings > 0 ? servings : recipe.servings || 1;
  const scale = recipe.servings > 0 ? safeServings / recipe.servings : 1;
  const servStr = num(safeServings, Number.isInteger(safeServings) ? 0 : 1);
  const header = `${recipe.name} (${servStr} ${Number.isInteger(safeServings) ? plural(safeServings, 'порция', 'порции', 'порций') : 'порции'}):`;
  const lines = recipe.ingredients.map((ing, i) => {
    const product = catalog.products[ing.product];
    const name = product?.name ?? ing.product;
    const rawQty = cleanQty(ing.qty * scale);
    const chosenUnit = units[i] ?? ing.unit;
    const converted = product ? convertQuantity(product, rawQty, ing.unit, chosenUnit) : null;
    const qty = converted ? converted.qty : rawQty;
    const unit = converted ? converted.unit : ing.unit;
    const approx = converted?.approximate ? '≈ ' : '';
    const qtyStr = qty >= 100 ? num(Math.round(qty)) : qty >= 10 ? num(qty, 1) : num(qty, 2);
    return `- ${name} — ${approx}${qtyStr} ${UNIT_NAMES[unit] ?? unit}`;
  });
  return [header, ...lines].join('\n');
}

/** Formats the complete recipe (scaled ingredients + method steps) as plain text for sharing. */
export function formatFullRecipeText(
  recipe: Recipe,
  catalog: Catalog,
  method: CookingMethod,
  servings = recipe.servings,
  units: Record<number, RecipeUnit> = {},
): string {
  const ingText = formatRecipeIngredientsText(recipe, catalog, servings, units);
  const timing = `${minutes(method.total_min)} (активно ${minutes(method.active_min)})`;
  const steps = method.steps.map((s, idx) => `${idx + 1}. ${s}`);
  return [
    ingText,
    '',
    `Приготовление (${method.name.toLowerCase()}, ${timing}):`,
    ...steps,
  ].join('\n');
}

/** Picks up to `limit` other recipes from the same category (preferring recipes with photos). */
export function similarRecipes(catalog: Catalog, recipe: Recipe, limit = 3): Recipe[] {
  return Object.values(catalog.recipes)
    .filter((r) => r.id !== recipe.id && r.category === recipe.category)
    .sort((a, b) => Number(Boolean(b.image?.url)) - Number(Boolean(a.image?.url)) || a.name.localeCompare(b.name, 'ru'))
    .slice(0, limit);
}
