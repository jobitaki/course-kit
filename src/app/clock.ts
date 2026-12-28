// Calendar days. The review queue works in the student's local calendar days:
// a card is due "on Tuesday", not at an instant. A day is the string
// "YYYY-MM-DD", which sorts in date order and means the same day whatever the
// time zone the page is later opened in. No React.

export type Day = string;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Days since 1970-01-01 of a day string, or null when it is not a real date. */
function dayNumber(day: string): number | null {
  const m = DAY.exec(day);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  // 2026-02-31 is not a day.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / 86_400_000);
}

export const isDay = (x: unknown): x is Day => typeof x === "string" && dayNumber(x) !== null && x >= "2000-01-01" && x <= "2999-12-31";

function fromNumber(n: number): Day {
  const d = new Date(n * 86_400_000);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The local calendar day an instant falls on. */
export function dayOf(ms: number): Day {
  const d = new Date(ms);
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The day `n` calendar days after `day` (before it, when `n` is negative). Daylight saving time does not come into it. */
export function addDays(day: Day, n: number): Day {
  const at = dayNumber(day);
  return at === null ? day : fromNumber(at + n);
}

/** How many calendar days `b` is after `a`. */
export function daysBetween(a: Day, b: Day): number {
  const [x, y] = [dayNumber(a), dayNumber(b)];
  return x === null || y === null ? 0 : y - x;
}

export const earlierDay = (a: Day, b: Day): Day => (a <= b ? a : b);

/**
 * Today, as the student's device has it. A test can set another day by
 * putting a day string in `globalThis.__courseToday` (the end-to-end script
 * does, to move the clock forward); nothing else sets it.
 */
export function today(now: number = Date.now()): Day {
  const forced = (globalThis as { __courseToday?: unknown }).__courseToday;
  return isDay(forced) ? forced : dayOf(now);
}

/** A day in words: "today", "tomorrow", "in 3 days", "2 days ago". */
export function dayInWords(day: Day, from: Day): string {
  const n = daysBetween(from, day);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}
