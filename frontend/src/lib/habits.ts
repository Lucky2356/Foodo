import { addDaysIso } from './dates';

export const MAX_WATER_ML = 5000;

/** Consecutive marked days ending at today, or at yesterday while today is still open. */
export function habitStreak(marks: readonly string[], today: string): number {
  if (marks.length === 0) return 0;
  const set = new Set(marks);
  let cursor = set.has(today) ? today : addDaysIso(today, -1);
  if (!set.has(cursor)) return 0;
  let count = 0;
  while (set.has(cursor)) {
    count += 1;
    cursor = addDaysIso(cursor, -1);
  }
  return count;
}

/** Validates a custom water volume in ml (integers 1..5000, matching guest and server limits). */
export function parseWaterMl(value: number | null): number | null {
  if (value === null || !Number.isInteger(value)) return null;
  if (value < 1 || value > MAX_WATER_ML) return null;
  return value;
}

/** Formats an entry's ISO timestamp as HH:MM in the member's time zone. */
export function formatWaterTime(createdAt: string, timeZone: string): string {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('ru-RU', { timeZone, hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date);
  }
}
