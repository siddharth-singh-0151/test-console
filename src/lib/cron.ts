/**
 * Five-field cron (minute hour day-of-month month day-of-week), always in UTC.
 * Supports *, numbers, ranges (1-5), steps (*\/15, 1-30/5), lists (1,15) and names
 * (JAN-DEC, SUN-SAT). Day of week is 0-7 with 0 and 7 both Sunday. As in standard cron, when
 * both day-of-month and day-of-week are restricted, a day matches if either matches.
 */
import { isoTime } from "./http";

export class CronError extends Error {}

interface Field {
  values: Set<number>;
  any: boolean; // written as *
}

export interface Cron {
  minute: Field;
  hour: Field;
  dom: Field;
  month: Field;
  dow: Field;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

export function parseCron(expr: string): Cron {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new CronError("cron must have 5 fields: minute hour day-of-month month day-of-week");
  const [mi, h, dom, mo, dow] = parts as [string, string, string, string, string];
  const dowField = field(dow, 0, 7, DAYS, "day-of-week");
  if (dowField.values.has(7)) {
    dowField.values.delete(7);
    dowField.values.add(0);
  }
  const cron: Cron = {
    minute: field(mi, 0, 59, null, "minute"),
    hour: field(h, 0, 23, null, "hour"),
    dom: field(dom, 1, 31, null, "day-of-month"),
    month: field(mo, 1, 12, MONTHS, "month"),
    dow: dowField,
  };
  assertReachable(cron);
  return cron;
}

// Longest any month gets; February reaches 29 in leap years, which recur well inside nextRun's window.
const MAX_DAY_IN_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Rejects day-of-month + month pairs that can never occur (e.g. "31 2" — February has no 31st).
 * Such an expression parses cleanly but makes nextRun() return null, which stores next_run_at = NULL
 * and leaves a schedule silently never firing. Only checked when day-of-week is unrestricted;
 * otherwise a matching weekday can still fire the schedule.
 */
function assertReachable(c: Cron): void {
  if (!c.dow.any || c.dom.any || c.month.any) return;
  for (const m of c.month.values) {
    for (const d of c.dom.values) {
      if (d <= MAX_DAY_IN_MONTH[m]!) return;
    }
  }
  throw new CronError("day-of-month never occurs in the given month(s)");
}

function field(text: string, min: number, max: number, names: string[] | null, label: string): Field {
  const values = new Set<number>();
  const value = (s: string): number => {
    const upper = s.toUpperCase();
    if (names) {
      const idx = names.indexOf(upper);
      if (idx >= 0) return idx + (label === "month" ? 1 : 0);
    }
    if (!/^\d+$/.test(s)) throw new CronError(`${label}: "${s}" is not a number`);
    const n = Number(s);
    if (n < min || n > max) throw new CronError(`${label}: ${n} is outside ${min}-${max}`);
    return n;
  };
  for (const part of text.split(",")) {
    const slash = part.split("/");
    if (slash.length > 2) throw new CronError(`${label}: too many "/" steps in "${part}"`);
    const [range, stepText] = slash as [string, string | undefined];
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new CronError(`${label}: bad step in "${part}"`);
    let lo: number, hi: number;
    if (range === "*") {
      lo = min;
      hi = max;
    } else if (range.includes("-")) {
      const ends = range.split("-");
      if (ends.length > 2) throw new CronError(`${label}: too many "-" bounds in "${range}"`);
      const [a, b] = ends as [string, string];
      lo = value(a);
      hi = value(b);
      if (lo > hi) throw new CronError(`${label}: range "${range}" runs backwards`);
    } else {
      lo = value(range);
      hi = stepText === undefined ? lo : max;
    }
    for (let n = lo; n <= hi; n += step) values.add(n);
  }
  return { values, any: text === "*" };
}

function dayMatches(c: Cron, d: Date): boolean {
  const domOk = c.dom.values.has(d.getUTCDate());
  const dowOk = c.dow.values.has(d.getUTCDay());
  if (c.dom.any && c.dow.any) return true;
  if (c.dom.any) return dowOk;
  if (c.dow.any) return domOk;
  return domOk || dowOk;
}

/** The first matching minute strictly after `after`. Null if none within 5 years. */
export function nextRun(c: Cron, after: Date): Date | null {
  const d = new Date(after.getTime());
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(d.getUTCMinutes() + 1);
  const limit = after.getTime() + 5 * 366 * 24 * 3600 * 1000;
  while (d.getTime() <= limit) {
    if (!c.month.values.has(d.getUTCMonth() + 1)) {
      d.setUTCMonth(d.getUTCMonth() + 1, 1);
      d.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!dayMatches(c, d)) {
      d.setUTCDate(d.getUTCDate() + 1);
      d.setUTCHours(0, 0, 0, 0);
      continue;
    }
    if (!c.hour.values.has(d.getUTCHours())) {
      d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
      continue;
    }
    if (!c.minute.values.has(d.getUTCMinutes())) {
      d.setUTCMinutes(d.getUTCMinutes() + 1, 0, 0);
      continue;
    }
    return d;
  }
  return null;
}

export function nextRunIso(expr: string, after: Date): string | null {
  const next = nextRun(parseCron(expr), after);
  return next ? isoTime(next) : null;
}
