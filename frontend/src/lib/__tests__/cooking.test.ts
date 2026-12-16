import { describe, expect, it } from 'vitest';
import { generateMenu } from '../../engine';
import { catalog, request, settings } from '../../engine/__tests__/helpers';
import {
  cookingPlan,
  extractStepMinutes,
  formatCookDayIngredientsText,
  formatCookDayPlanText,
  formatCountdown,
  summarizeCookDayIngredients,
} from '../cooking';

describe('cooking plan', () => {
  const cat = catalog();

  it('lists every batch once, on its cook day, with the meals it feeds', () => {
    const { menu } = generateMenu(request({ days: 3 }), cat);
    const plan = cookingPlan(menu, []);
    const tasks = plan.flatMap((d) => d.tasks);
    expect(new Set(tasks.map((t) => t.batchId)).size).toBe(tasks.length);
    expect(tasks.length).toBe(menu.batches.filter((b) => menu.meals.some((m) => m.items.some((i) => i.batch_id === b.id))).length);
    for (const day of plan) {
      expect(day.tasks.every((t) => t.cookDate === day.date)).toBe(true);
      expect(day.activeMin).toBe(day.tasks.reduce((s, t) => s + (t.activeMin ?? 0), 0));
    }
    expect(plan.map((d) => d.date)).toEqual([...plan.map((d) => d.date)].sort());
    expect(tasks.every((t) => t.methodId !== null)).toBe(true);
    // Without batch cooking each dish is eaten the day it is cooked: nothing goes to the fridge.
    expect(tasks.every((t) => t.leftoverPortions === 0 && t.lastMealDate === t.cookDate)).toBe(true);
  });

  it('a batch for two days: portions for later days go to the fridge until the last planned meal', () => {
    const { menu } = generateMenu(
      request({ days: 3, slots: ['lunch'], settings: settings({ repeat: { mode: 'batch', max_uses: 2, min_gap_days: 0, cook_days: [1], batch_days: 2, batch_slots: ['lunch'] } }) }),
      cat,
    );
    const tasks = cookingPlan(menu, []).flatMap((d) => d.tasks);
    const shared = tasks.find((t) => t.meals.length > 1);
    expect(shared).toBeDefined();
    const later = shared!.meals.filter((m) => m.date > shared!.cookDate).reduce((s, m) => s + m.portions, 0);
    expect(shared!.leftoverPortions).toBeCloseTo(later, 2);
    expect(shared!.leftoverPortions).toBeGreaterThan(0);
    expect(shared!.lastMealDate > shared!.cookDate).toBe(true);
  });

  it('marks cooked batches and skips batches no meal uses any more', () => {
    const { menu } = generateMenu(request({ days: 2 }), cat);
    const first = menu.batches[0]!;
    expect(cookingPlan(menu, [first.id]).flatMap((d) => d.tasks).find((t) => t.batchId === first.id)?.cooked).toBe(true);
    const orphan = { ...menu, meals: menu.meals.map((m) => ({ ...m, items: m.items.filter((i) => i.batch_id !== first.id) })) };
    expect(cookingPlan(orphan, []).flatMap((d) => d.tasks).some((t) => t.batchId === first.id)).toBe(false);
  });

  it('aggregates scaled ingredients for un-cooked dishes on a day and checks pantry status', () => {
    const { menu } = generateMenu(request({ days: 2 }), cat);
    const firstDay = cookingPlan(menu, [])[0]!;
    const items = summarizeCookDayIngredients(firstDay, cat, [], firstDay.date);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.qty > 0 && i.recipes.length >= 1 && !i.atHome)).toBe(true);

    const target = items[0]!;
    if (target.unit === 'g' || target.unit === 'ml' || target.unit === 'pcs') {
      const withPantry = summarizeCookDayIngredients(
        firstDay,
        cat,
        [{ id: 'p1', product_id: target.productId, qty: target.qty + 100, unit: target.unit, location: null, expires: null }],
        firstDay.date,
      );
      expect(withPantry.find((i) => i.productId === target.productId)?.atHome).toBe(true);
    }

    const allCookedDay = cookingPlan(menu, firstDay.tasks.map((t) => t.batchId))[0]!;
    expect(summarizeCookDayIngredients(allCookedDay, cat, [], firstDay.date)).toEqual([]);
  });

  it('formats cook day plan and ingredient checklist for clipboard sharing', () => {
    const { menu } = generateMenu(request({ days: 2 }), cat);
    const firstBatch = menu.batches[0]!;
    const day = cookingPlan(menu, [firstBatch.id])[0]!;
    const planText = formatCookDayPlanText(day, day.date);
    expect(planText).toContain('Готовка (сегодня');
    expect(planText).toContain('[готово]');
    expect(formatCookDayPlanText({ date: day.date, tasks: [], activeMin: null }, day.date)).toBe('');

    const items = summarizeCookDayIngredients(day, cat, [], day.date);
    expect(formatCookDayIngredientsText('сегодня', [])).toBe('');
    if (items.length > 0) {
      const sample = [{ ...items[0]!, atHome: true }, ...items.slice(1)];
      const ingText = formatCookDayIngredientsText('сегодня', sample);
      expect(ingText).toContain('Продукты для готовки (сегодня):');
      expect(ingText).toContain(`${sample[0]!.name} — `);
      expect(ingText).toContain('(есть дома)');
    }
  });

  it('extracts reasonable cooking durations from Russian step text', () => {
    expect(extractStepMinutes('Варить 10–15 минут на слабом огне, затем настоять ещё 5 мин.')).toEqual([15, 5]);
    expect(extractStepMinutes('Тушить 1,5 часа под крышкой, не забывая 200 г воды.')).toEqual([90]);
    expect(extractStepMinutes('Остудить 10 мин и снова прогреть 10 минут.')).toEqual([10]);
    expect(extractStepMinutes('Нарезать овощи кубиками.')).toEqual([]);
  });

  it('formats countdowns cleanly', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(3661)).toBe('1:01:01');
  });
});
