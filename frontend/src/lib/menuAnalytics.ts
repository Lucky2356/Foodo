import type { Member, MemberReport, MemberDayReport } from '../engine';
import type { MenuRecord } from '../data/types';
import { addDaysIso, dateRange, humanDate } from './dates';
import { plural } from './format';
import { SLOT_NAMES } from './recipes';

export interface PeriodBar {
  date: string;
  kcal: number;
  target: number | null;
  status: MemberDayReport['energy_status'];
}

export interface PeriodReportSummary {
  daysCount: number;
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  minDay: { date: string; kcal: number } | null;
  maxDay: { date: string; kcal: number } | null;
  maxBarKcal: number;
  targetDaysOk: number;
  targetDaysTotal: number;
  incomplete: boolean;
  days: PeriodBar[];
}

/** Returns true when the menu's period still includes `today` or starts in the future. */
export function isMenuActive(startDate: string, days: number, today: string): boolean {
  if (!Number.isFinite(days) || days <= 0) return false;
  return addDaysIso(startDate, days - 1) >= today;
}

/** Summarizes per-member daily nutrition metrics across the entire menu period. */
export function summarizePeriodReport(report: MemberReport): PeriodReportSummary {
  const count = report.days.length;
  if (count === 0) {
    return {
      daysCount: 0,
      avgKcal: 0,
      avgProtein: 0,
      avgFat: 0,
      avgCarbs: 0,
      minDay: null,
      maxDay: null,
      maxBarKcal: 0,
      targetDaysOk: 0,
      targetDaysTotal: 0,
      incomplete: false,
      days: [],
    };
  }

  let minDay: { date: string; kcal: number } | null = null;
  let maxDay: { date: string; kcal: number } | null = null;
  let maxBarKcal = 0;
  let targetDaysOk = 0;
  let targetDaysTotal = 0;
  let incomplete = false;

  const days: PeriodBar[] = report.days.map((d) => {
    const kcalVal = d.totals.kcal.value;
    if (!d.totals.kcal.complete || !d.totals.protein.complete) incomplete = true;
    if (!minDay || kcalVal < minDay.kcal) minDay = { date: d.date, kcal: kcalVal };
    if (!maxDay || kcalVal > maxDay.kcal) maxDay = { date: d.date, kcal: kcalVal };
    maxBarKcal = Math.max(maxBarKcal, kcalVal, d.energy_target ?? 0);
    if (d.energy_status !== 'no_target') {
      targetDaysTotal += 1;
      if (d.energy_status === 'ok') targetDaysOk += 1;
    }
    return {
      date: d.date,
      kcal: kcalVal,
      target: d.energy_target,
      status: d.energy_status,
    };
  });

  return {
    daysCount: count,
    avgKcal: report.period.kcal.value / count,
    avgProtein: report.period.protein.value / count,
    avgFat: report.period.fat.value / count,
    avgCarbs: report.period.carbs.value / count,
    minDay,
    maxDay,
    maxBarKcal,
    targetDaysOk,
    targetDaysTotal,
    incomplete,
    days,
  };
}

/** Formats a readable plain-text overview of the menu for sharing or clipboard copy. */
export function formatMenuShareText(record: MenuRecord, members: Member[]): string {
  const menu = record.menu;
  const end = addDaysIso(menu.start_date, menu.days - 1);
  const title = record.title?.trim() || `Меню (${dateRange(menu.start_date, end)})`;
  const lines: string[] = [
    `${title} · ${menu.days} ${plural(menu.days, 'день', 'дня', 'дней')}`,
  ];
  const batches = new Map(menu.batches.map((b) => [b.id, b]));
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? 'участник';
  const dates = [...new Set(menu.meals.map((m) => m.date))];

  for (const date of dates) {
    lines.push('', humanDate(date));
    for (const slot of menu.slots) {
      const meal = menu.meals.find((m) => m.date === date && m.slot === slot);
      const slotLabel = SLOT_NAMES[slot] ?? slot;
      if (!meal || meal.items.length === 0) continue;
      const parts = meal.items.map((item) => {
        const batch = batches.get(item.batch_id);
        const recipeName = batch ? (menu.snapshot.recipes[batch.recipe_id]?.name ?? batch.recipe_id) : 'Блюдо';
        const eaters = Object.keys(item.portions);
        if (members.length > 1 && eaters.length > 0 && eaters.length < members.length) {
          return `${recipeName} (${eaters.map(nameOf).join(', ')})`;
        }
        return recipeName;
      });
      lines.push(`• ${slotLabel}: ${parts.join('; ')}`);
    }
  }

  return lines.join('\n');
}

export const PANTRY_DATE_PRESETS: readonly { days: number; label: string }[] = [
  { days: 3, label: '+3 дня' },
  { days: 7, label: '+неделя' },
  { days: 14, label: '+2 недели' },
  { days: 30, label: '+месяц' },
];
