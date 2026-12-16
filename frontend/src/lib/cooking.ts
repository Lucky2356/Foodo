// «Готовка»: the cooking plan of a menu — which batch to cook on which day, for how many portions,
// which meals it feeds and what goes to the fridge. Kept free of React so it can be tested.

import { cleanQty, toBase } from '../engine';
import type { BaseUnit, Catalog, Ingredient, Menu, PantryItem, Recipe } from '../engine';
import { dayMonth, humanDate } from './dates';
import { minutes, num, plural, quantity } from './format';
import { ingredientPantryMatch } from './recipePantry';
import { SLOT_NAMES } from './recipes';

export interface CookTask {
  batchId: string;
  recipeId: string;
  recipe: Recipe | null;
  methodId: string | null;
  methodName: string | null;
  totalMin: number | null;
  activeMin: number | null;
  cookDate: string;
  /** Portions of the whole batch (the recipe is scaled to them). */
  portions: number;
  /** Meals the batch feeds, in date order. */
  meals: { date: string; slot: string; portions: number }[];
  /** Portions eaten on later days: they are kept in the fridge. */
  leftoverPortions: number;
  /** The last day the menu plans to eat this batch — a plan, not a food-safety limit. */
  lastMealDate: string;
  cooked: boolean;
}

export interface CookDay {
  date: string;
  tasks: CookTask[];
  /** Hands-on time of the day's dishes, when every dish has it. */
  activeMin: number | null;
}

export interface CookDayIngredient {
  productId: string;
  name: string;
  qty: number;
  unit: BaseUnit | Ingredient['unit'];
  recipes: string[];
  atHome: boolean;
}

const SLOT_ORDER: Record<string, number> = { breakfast: 0, lunch: 1, snack: 2, dinner: 3 };

export function cookingPlan(menu: Menu, cooked: string[]): CookDay[] {
  const byBatch = new Map<string, CookTask['meals']>();
  for (const meal of menu.meals) {
    for (const item of meal.items) {
      const eaten = Object.values(item.portions).reduce((s, p) => s + p, 0);
      const list = byBatch.get(item.batch_id) ?? [];
      list.push({ date: meal.date, slot: meal.slot, portions: eaten });
      byBatch.set(item.batch_id, list);
    }
  }
  const tasks: CookTask[] = [];
  for (const b of menu.batches) {
    const meals = (byBatch.get(b.id) ?? []).sort((x, y) => x.date.localeCompare(y.date) || (SLOT_ORDER[x.slot] ?? 9) - (SLOT_ORDER[y.slot] ?? 9));
    // A batch no meal uses any more (the dish was replaced) is not cooked at all.
    if (meals.length === 0) continue;
    const recipe = menu.snapshot.recipes[b.recipe_id] ?? null;
    const method = recipe?.methods.find((m) => m.id === b.method_id) ?? null;
    const later = meals.filter((m) => m.date > b.cook_date).reduce((s, m) => s + m.portions, 0);
    tasks.push({
      batchId: b.id,
      recipeId: b.recipe_id,
      recipe,
      methodId: method?.id ?? null,
      methodName: method?.name ?? null,
      totalMin: method?.total_min ?? null,
      activeMin: method?.active_min ?? null,
      cookDate: b.cook_date,
      portions: b.portions,
      meals,
      leftoverPortions: Math.round(later * 100) / 100,
      lastMealDate: meals[meals.length - 1]!.date,
      cooked: cooked.includes(b.id),
    });
  }
  const days = new Map<string, CookTask[]>();
  for (const t of tasks) days.set(t.cookDate, [...(days.get(t.cookDate) ?? []), t]);
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const sorted = list.sort((x, y) => (SLOT_ORDER[x.meals[0]!.slot] ?? 9) - (SLOT_ORDER[y.meals[0]!.slot] ?? 9));
      const known = sorted.every((t) => t.activeMin !== null);
      return { date, tasks: sorted, activeMin: known ? sorted.reduce((s, t) => s + (t.activeMin ?? 0), 0) : null };
    });
}

/**
 * Aggregates scaled purchasable ingredients across all un-cooked dishes of one cooking day
 * for kitchen mise-en-place preparation, annotating pantry availability.
 */
export function summarizeCookDayIngredients(
  day: CookDay,
  catalog: Catalog,
  pantryItems: readonly PantryItem[],
  today: string,
): CookDayIngredient[] {
  const map = new Map<string, { productId: string; name: string; qty: number; unit: BaseUnit | Ingredient['unit']; recipes: string[] }>();

  for (const task of day.tasks) {
    if (task.cooked || !task.recipe || task.recipe.servings <= 0) continue;
    const scale = task.portions / task.recipe.servings;
    for (const ing of task.recipe.ingredients) {
      const product = catalog.products[ing.product];
      if (product?.purchasable === false) continue;
      const baseAmount = product ? toBase(product, ing.qty * scale, ing.unit) : null;
      const unit: BaseUnit | Ingredient['unit'] = baseAmount !== null && product ? product.base_unit : ing.unit;
      const qty = cleanQty(baseAmount ?? ing.qty * scale);
      const key = `${ing.product}:${unit}`;
      const existing = map.get(key);
      if (existing) {
        existing.qty = cleanQty(existing.qty + qty);
        if (!existing.recipes.includes(task.recipe.name)) existing.recipes.push(task.recipe.name);
      } else {
        map.set(key, {
          productId: ing.product,
          name: product?.name ?? ing.product,
          qty,
          unit,
          recipes: [task.recipe.name],
        });
      }
    }
  }

  return [...map.values()]
    .map((item) => ({
      ...item,
      atHome: ingredientPantryMatch(catalog.products[item.productId], item.qty, item.unit, pantryItems, today).status === 'enough',
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

function cookPortionsLabel(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return `${num(rounded, 1)} ${Number.isInteger(rounded) ? plural(rounded, 'порция', 'порции', 'порций') : 'порции'}`;
}

/** Formats a cook day's prep plan (dishes, durations, portions, meals, fridge leftovers) for clipboard sharing. */
export function formatCookDayPlanText(day: CookDay, today: string): string {
  if (day.tasks.length === 0) return '';
  const header = `Готовка (${humanDate(day.date, today).toLowerCase()})${day.activeMin !== null ? ` · активно ≈ ${minutes(day.activeMin)}` : ''}:`;
  const lines = day.tasks.map((t) => {
    const sameDay = t.meals.filter((m) => m.date === day.date).map((m) => (SLOT_NAMES[m.slot] ?? m.slot).toLowerCase());
    const later = t.meals.filter((m) => m.date !== day.date).map((m) => `${(SLOT_NAMES[m.slot] ?? m.slot).toLowerCase()} ${dayMonth(m.date)}`);
    const parts = [cookPortionsLabel(t.portions)];
    if (t.totalMin !== null) parts.push(minutes(t.totalMin));
    if (t.methodName) parts.push(t.methodName.toLowerCase());
    const eatInfo = [sameDay.length ? `на ${sameDay.join(' и ')}` : null, ...later].filter(Boolean).join(', ');
    const leftover = t.leftoverPortions > 0 ? ` · в холодильник ${cookPortionsLabel(t.leftoverPortions)} до ${dayMonth(t.lastMealDate)}` : '';
    const status = t.cooked ? ' [готово]' : '';
    return `• ${t.recipe?.name ?? 'Блюдо'} — ${parts.join(', ')}${eatInfo ? ` (${eatInfo})` : ''}${leftover}${status}`;
  });
  return `${header}\n${lines.join('\n')}`;
}

/** Formats a cook day's mise-en-place ingredient checklist for clipboard sharing. */
export function formatCookDayIngredientsText(dayLabel: string, items: readonly CookDayIngredient[]): string {
  if (items.length === 0) return '';
  const lines = items.map((item) => `• ${item.name} — ${quantity(item.qty, item.unit)}${item.atHome ? ' (есть дома)' : ''}`);
  return `Продукты для готовки (${dayLabel}):\n${lines.join('\n')}`;
}

const STEP_TIME_RE = /(\d+(?:[.,]\d+)?)\s*(?:[-–—]\s*(\d+(?:[.,]\d+)?)\s*)?(мин(?:ут[уыа]?)?|ч(?:ас(?:а|ов)?)?)(?![а-яёa-z])/gi;

/** Extract positive durations (in whole minutes, 1..240) mentioned in a cooking step. */
export function extractStepMinutes(step: string): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  for (const m of step.matchAll(STEP_TIME_RE)) {
    const a = Number((m[1] ?? '').replace(',', '.'));
    const b = m[2] ? Number(m[2].replace(',', '.')) : null;
    const val = b !== null && Number.isFinite(b) && b > a ? b : a;
    if (!Number.isFinite(val) || val <= 0) continue;
    const isHours = (m[3] ?? '').toLowerCase().startsWith('ч');
    const mins = Math.round(val * (isHours ? 60 : 1));
    if (mins >= 1 && mins <= 240 && !seen.has(mins)) {
      seen.add(mins);
      out.push(mins);
    }
  }
  return out;
}

/** Format remaining countdown seconds as MM:SS (or H:MM:SS for >= 1 hour). */
export function formatCountdown(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
