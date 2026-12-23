export type WeekdayCode = "SUN" | "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT";

const DAY_INDEX_TO_CODE: WeekdayCode[] = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export const DEFAULT_WORKING_DAYS: WeekdayCode[] = [
  "MON",
  "TUE",
  "WED",
  "THU",
  "FRI",
  "SAT",
];

/**
 * Normalizes any Date or ISO string to UTC midnight (YYYY-MM-DDT00:00:00.000Z)
 * to ensure deterministic date arithmetic independent of local DST/timezone drift.
 */
export function toUtcDate(input: Date | string): Date {
  if (typeof input === "string") {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.trim());
    if (match) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    }
    const parsed = new Date(input);
    return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
  }
  return new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
}

export function toIsoDate(input: Date | string): string {
  return toUtcDate(input).toISOString().slice(0, 10);
}

export function addCalendarDays(date: Date, days: number): Date {
  const d = toUtcDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function diffCalendarDays(later: Date, earlier: Date): number {
  const a = toUtcDate(later).getTime();
  const b = toUtcDate(earlier).getTime();
  return Math.round((a - b) / (1000 * 60 * 60 * 24));
}

export function isWorkingDay(
  date: Date,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = []
): boolean {
  const d = toUtcDate(date);
  const code = DAY_INDEX_TO_CODE[d.getUTCDay()];
  if (!code || !workingDays.includes(code)) {
    return false;
  }
  const iso = toIsoDate(d);
  return !holidays.includes(iso);
}

export function nextWorkingDay(
  date: Date,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = [],
  maxLookahead = 365
): Date {
  let cursor = toUtcDate(date);
  for (let i = 0; i < maxLookahead; i++) {
    if (isWorkingDay(cursor, workingDays, holidays)) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, 1);
  }
  return cursor;
}

export function previousWorkingDay(
  date: Date,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = [],
  maxLookback = 365
): Date {
  let cursor = toUtcDate(date);
  for (let i = 0; i < maxLookback; i++) {
    if (isWorkingDay(cursor, workingDays, holidays)) {
      return cursor;
    }
    cursor = addCalendarDays(cursor, -1);
  }
  return cursor;
}

export function subtractWorkingDays(
  startDate: Date,
  workingDaysToSubtract: number,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = []
): Date {
  let cursor = toUtcDate(startDate);
  if (workingDaysToSubtract <= 0) {
    return previousWorkingDay(cursor, workingDays, holidays);
  }
  let remaining = workingDaysToSubtract;
  let guard = 0;
  while (remaining > 0 && guard < 1000) {
    cursor = addCalendarDays(cursor, -1);
    if (isWorkingDay(cursor, workingDays, holidays)) {
      remaining--;
    }
    guard++;
  }
  return cursor;
}

export function addWorkingDays(
  startDate: Date,
  workingDaysToAdd: number,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = []
): Date {
  if (workingDaysToAdd < 0) {
    return subtractWorkingDays(
      startDate,
      Math.abs(workingDaysToAdd),
      workingDays,
      holidays
    );
  }
  let cursor = toUtcDate(startDate);
  if (workingDaysToAdd === 0) {
    return nextWorkingDay(cursor, workingDays, holidays);
  }
  let remaining = workingDaysToAdd;
  let guard = 0;
  while (remaining > 0 && guard < 1000) {
    cursor = addCalendarDays(cursor, 1);
    if (isWorkingDay(cursor, workingDays, holidays)) {
      remaining--;
    }
    guard++;
  }
  return cursor;
}

export function countWorkingDaysBetween(
  startInclusive: Date,
  endInclusive: Date,
  workingDays: WeekdayCode[] = DEFAULT_WORKING_DAYS,
  holidays: string[] = []
): number {
  let cursor = toUtcDate(startInclusive);
  const end = toUtcDate(endInclusive);
  if (cursor.getTime() > end.getTime()) return 0;
  let count = 0;
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 2000) {
    if (isWorkingDay(cursor, workingDays, holidays)) count++;
    cursor = addCalendarDays(cursor, 1);
    guard++;
  }
  return count;
}

export function formatDisplayDate(input: Date | string | null | undefined): string {
  if (!input) return "—";
  const d = toUtcDate(input);
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
