import { InputError } from "../errors.js";
import type { ApiDate } from "./types.js";

/** Calendar dates are handled as "YYYY-MM-DD" strings in the account's reporting time zone. */
export type IsoDate = string;

export const DATE_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_14_days",
  "last_28_days",
  "last_30_days",
  "last_90_days",
  "this_month",
  "last_month",
] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

export interface DateRangeInput {
  preset?: DatePreset;
  start_date?: IsoDate;
  end_date?: IsoDate;
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's calendar date in the given IANA time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function toUtc(date: IsoDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

function fromUtc(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function isValidIsoDate(date: string): boolean {
  if (!ISO_RE.test(date)) return false;
  const parsed = toUtc(date);
  return !Number.isNaN(parsed.getTime()) && fromUtc(parsed) === date;
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

/** Number of days in an inclusive range. */
export function rangeLength(range: DateRange): number {
  return Math.round((toUtc(range.end).getTime() - toUtc(range.start).getTime()) / 86_400_000) + 1;
}

function startOfMonth(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01`;
}

/**
 * Resolves a preset or explicit range. `last_N_days` presets end yesterday and
 * exclude today, matching the AdMob UI.
 */
export function resolveDateRange(input: DateRangeInput, today: IsoDate): DateRange {
  if (input.start_date || input.end_date) {
    if (input.preset) {
      throw new InputError("Use either `preset` or `start_date`/`end_date`, not both.");
    }
    const start = input.start_date;
    const end = input.end_date ?? today;
    if (!start) throw new InputError("`start_date` is required when `end_date` is set.");
    for (const [name, value] of [
      ["start_date", start],
      ["end_date", end],
    ] as const) {
      if (!isValidIsoDate(value))
        throw new InputError(`\`${name}\` must be a valid YYYY-MM-DD date, got "${value}".`);
    }
    if (start > end)
      throw new InputError(`\`start_date\` (${start}) is after \`end_date\` (${end}).`);
    if (end > today) {
      throw new InputError(
        `\`end_date\` (${end}) is in the future; today is ${today} in the account time zone.`,
      );
    }
    return { start, end };
  }

  const yesterday = addDays(today, -1);
  switch (input.preset ?? "last_7_days") {
    case "today":
      return { start: today, end: today };
    case "yesterday":
      return { start: yesterday, end: yesterday };
    case "last_7_days":
      return { start: addDays(today, -7), end: yesterday };
    case "last_14_days":
      return { start: addDays(today, -14), end: yesterday };
    case "last_28_days":
      return { start: addDays(today, -28), end: yesterday };
    case "last_30_days":
      return { start: addDays(today, -30), end: yesterday };
    case "last_90_days":
      return { start: addDays(today, -90), end: yesterday };
    case "this_month":
      return { start: startOfMonth(today), end: today };
    case "last_month": {
      const end = addDays(startOfMonth(today), -1);
      return { start: startOfMonth(end), end };
    }
  }
}

/** The range of equal length immediately before `range`. */
export function previousPeriod(range: DateRange): DateRange {
  const length = rangeLength(range);
  const end = addDays(range.start, -1);
  return { start: addDays(end, -(length - 1)), end };
}

/** The same calendar dates one year earlier (Feb 29 maps to Feb 28). */
export function samePeriodLastYear(range: DateRange): DateRange {
  const shift = (date: IsoDate) => {
    const year = Number(date.slice(0, 4)) - 1;
    const candidate = `${year}${date.slice(4)}`;
    return isValidIsoDate(candidate) ? candidate : `${year}-02-28`;
  };
  return { start: shift(range.start), end: shift(range.end) };
}

export function toApiDate(date: IsoDate): ApiDate {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

export function fromApiDate(date: ApiDate | undefined): IsoDate | undefined {
  if (!date?.year) return undefined;
  return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
}
