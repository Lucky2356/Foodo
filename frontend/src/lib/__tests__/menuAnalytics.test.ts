import { describe, expect, it } from 'vitest';
import { catalog } from '../../engine/__tests__/helpers';
import { generateMenu, menuReport } from '../../engine';
import type { Member } from '../../engine';
import type { MenuRecord } from '../../data/types';
import { PANTRY_DATE_PRESETS, formatMenuShareText, isMenuActive, summarizePeriodReport } from '../menuAnalytics';

const SAMPLE_MEMBER: Member = {
  id: 'm1',
  name: 'Аня',
  age: 30,
  sex: 'female',
  height_cm: 165,
  weight_kg: 60,
  activity: 'moderate',
  goal: 'maintain',
  portion_mode: 'target',
  portion_factor: 1,
  kcal_target: 2000,
  restrictions: { products: [], categories: [], allergens: [] },
  preferences: { liked_recipes: [], disliked_products: [] },
};

describe('menuAnalytics', () => {
  const cat = catalog();

  it('summarizes daily nutrition averages, bounds and target compliance across period', () => {
    const plan = generateMenu(
      {
        start_date: '2026-04-06',
        days: 3,
        seed: 42,
        slots: ['breakfast', 'lunch', 'dinner'],
        members: [SAMPLE_MEMBER],
        settings: {
          skill: 'any',
          diet_mode: 'regular',
          equipment: ['stove', 'oven', 'microwave'],
          max_total_min: null,
          repeat: { mode: 'allow', max_uses: 3, min_gap_days: 0, cook_days: [], batch_days: 1, batch_slots: [] },
          container_days: [],
          vitamins: { enabled: false, target_set: null, demo: false },
          budget: { limit_kop: null, currency: 'RUB' },
          tolerances: { energy_pct: 10, macro_pct: 20 },
          portion_min: 0.5,
          portion_max: 2,
        },
      },
      cat,
    );
    const reports = menuReport(plan.menu, cat, [SAMPLE_MEMBER]);
    expect(reports).toHaveLength(1);
    const summary = summarizePeriodReport(reports[0]!);
    expect(summary.daysCount).toBe(3);
    expect(summary.avgKcal).toBeGreaterThan(0);
    expect(summary.minDay).not.toBeNull();
    expect(summary.maxDay).not.toBeNull();
    expect(summary.maxDay!.kcal).toBeGreaterThanOrEqual(summary.minDay!.kcal);
    expect(summary.targetDaysTotal).toBe(3);
    expect(summary.maxBarKcal).toBeGreaterThanOrEqual(2000);
    expect(summary.days).toHaveLength(3);

    const empty = summarizePeriodReport({ ...reports[0]!, days: [] });
    expect(empty.daysCount).toBe(0);
    expect(empty.avgKcal).toBe(0);
    expect(empty.minDay).toBeNull();
  });

  it('formats a readable multi-day menu share summary', () => {
    const plan = generateMenu(
      {
        start_date: '2026-04-06',
        days: 2,
        seed: 7,
        slots: ['breakfast', 'lunch'],
        members: [SAMPLE_MEMBER],
        settings: {
          skill: 'any',
          diet_mode: 'regular',
          equipment: ['stove', 'oven', 'microwave'],
          max_total_min: null,
          repeat: { mode: 'allow', max_uses: 3, min_gap_days: 0, cook_days: [], batch_days: 1, batch_slots: [] },
          container_days: [],
          vitamins: { enabled: false, target_set: null, demo: false },
          budget: { limit_kop: null, currency: 'RUB' },
          tolerances: { energy_pct: 10, macro_pct: 20 },
          portion_min: 0.5,
          portion_max: 2,
        },
      },
      cat,
    );
    const record: MenuRecord = {
      id: 'menu-1',
      title: 'Будни на двоих',
      start_date: plan.menu.start_date,
      days: plan.menu.days,
      revision: 1,
      is_favorite: false,
      created_at: '2026-04-06T08:00:00Z',
      updated_at: '2026-04-06T08:00:00Z',
      menu: plan.menu,
      shopping_revision: 1,
      cooked_batches: [],
    };
    const text = formatMenuShareText(record, [SAMPLE_MEMBER]);
    expect(text).toContain('Будни на двоих · 2 дня');
    expect(text).toContain('• Завтрак:');
    expect(text).toContain('• Обед:');
    expect(PANTRY_DATE_PRESETS.map((p) => p.days)).toEqual([3, 7, 14, 30]);
  });

  it('detects active or future menus versus completely past menus', () => {
    expect(isMenuActive('2026-04-01', 7, '2026-04-07')).toBe(true);
    expect(isMenuActive('2026-04-01', 7, '2026-04-08')).toBe(false);
    expect(isMenuActive('2026-04-10', 3, '2026-04-07')).toBe(true);
    expect(isMenuActive('2026-04-10', 0, '2026-04-07')).toBe(false);
  });
});
