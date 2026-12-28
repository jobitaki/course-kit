// Two small documents about review, beside the cards, in
// data/users/<uid>/<course>/settings/:
//   review      the daily limit the student chose, kept like the color theme
//               (look.ts): the later choice counts, and a copy stays in this browser;
//   review-log  what holds for one day only (the cards asked for beside the
//               day's share, the cards that a quiz question went wrong on), and
//               how long the latest reviews of each kind took.
// Both are written only when the student does something, and neither says
// anything about when a card is due.
// No React.
import { browserKey, studentRoot } from "../course/current";
import { addDays, isDay, today as todayNow, type Day } from "./clock";
import type { DocSpec } from "./docStore";
import type { Limit } from "./share";

const settings: DocSpec<unknown>["collection"] = (db, uid) => db.doc(studentRoot(uid)).collection("settings");

// ---- The daily limit

export interface LimitChoice {
  limit: Limit;
  /** When it was chosen; 0 when never: `limit` then says nothing. */
  at: number;
}
export const NO_LIMIT_CHOICE: LimitChoice = { limit: null, at: 0 };
export const LIMIT_DOC_ID = "review";
const size = (l: Limit): number => l ?? Infinity;
/** The later of two choices; between two of the same moment the smaller, whichever is asked about first. */
export const laterLimit = (a: LimitChoice, b: LimitChoice): LimitChoice => (a.at !== b.at ? (a.at > b.at ? a : b) : size(a.limit) <= size(b.limit) ? a : b);
const sameLimit = (a: LimitChoice, b: LimitChoice): boolean => a.limit === b.limit && a.at === b.at;
/** Later than the choice it replaces, even if a clock was set back in between. */
export const chooseLimit = (limit: Limit, now: number, before: LimitChoice): LimitChoice => ({ limit, at: Math.max(now, before.at + 1) });

export function parseLimit(data: unknown): LimitChoice | null {
  const d = data as { limit?: unknown; at?: unknown } | null | undefined;
  if (typeof d !== "object" || d === null) return null;
  if (d.limit !== null && !(Number.isInteger(d.limit) && (d.limit as number) >= 1 && (d.limit as number) <= 1000)) return null;
  return typeof d.at === "number" && Number.isSafeInteger(d.at) && d.at > 0 ? { limit: d.limit as Limit, at: d.at } : null;
}
export const LIMIT_SPEC: DocSpec<LimitChoice> = {
  collection: settings,
  parse: (id, data) => (id === LIMIT_DOC_ID && (data as { v?: unknown } | null)?.v === 1 ? parseLimit(data) : null),
  serialize: (c, now) => ({ v: 1, updatedAt: now, limit: c.limit, at: c.at }),
  merge: laterLimit,
  same: sameLimit,
};

export const limitKey = () => browserKey("review-limit");
type Box = Pick<Storage, "getItem" | "setItem">;
const browserBox = (): Box | null => {
  try {
    return window.localStorage;
  } catch {
    return null; // Not allowed in this view.
  }
};
export function readLimitCopy(box: Box | null = browserBox()): LimitChoice {
  try {
    return parseLimit(JSON.parse(box?.getItem(limitKey()) ?? "null")) ?? NO_LIMIT_CHOICE;
  } catch {
    return NO_LIMIT_CHOICE;
  }
}
/** Keeps a choice in this browser, unless a later one is there already (from another tab). */
export function keepLimitCopy(choice: LimitChoice, box: Box | null = browserBox()): void {
  const kept = readLimitCopy(box);
  if (choice.at === 0 || sameLimit(laterLimit(kept, choice), kept)) return;
  try {
    box?.setItem(limitKey(), JSON.stringify(choice));
  } catch {
    // Full, or not allowed: it then lasts for the visit and in the saved document.
  }
}

// ---- The day, and the times

export interface TimedReview {
  at: number;
  seconds: number;
}
export interface ReviewLog {
  /** The day that `asked` and `again` are about. */
  day: Day;
  /** Cards the student asked for beside the day's share, by id. */
  asked: readonly string[];
  /** Cards whose quiz question went wrong: no quiz asks about them again that day, and they are reviewed as themselves. */
  again: readonly string[];
  /** The latest times, by kind of card, oldest first. */
  times: Readonly<Record<string, readonly TimedReview[]>>;
}
export const LOG_DOC_ID = "review-log";
export const MAX_TIMES = 9;
const MAX_IDS = 300;
export const emptyLog = (day: Day): ReviewLog => ({ day, asked: [], again: [], times: {} });
/** The log as it stands on a day: what an earlier day held is over, the times stay. */
export const logOn = (log: ReviewLog | undefined, day: Day): ReviewLog => (!log ? emptyLog(day) : log.day === day ? log : { ...emptyLog(day), times: log.times });

const union = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])].sort().slice(0, MAX_IDS);
function joinTimes(a: readonly TimedReview[], b: readonly TimedReview[]): TimedReview[] {
  const all = new Map([...a, ...b].map((t) => [`${String(t.at).padStart(16, "0")}/${t.seconds}`, t]));
  return [...all.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).map(([, t]) => t).slice(-MAX_TIMES);
}
export const askFor = (log: ReviewLog, ids: readonly string[]): ReviewLog => ({ ...log, asked: union(log.asked, ids) });
export const meetAgain = (log: ReviewLog, id: string): ReviewLog => ({ ...log, again: union(log.again, [id]) });

/** Less is a slip of the finger, more is a break: neither says how long a card takes. */
const [SHORTEST, LONGEST] = [3, 30 * 60];
export function addTime(log: ReviewLog, kind: string, seconds: number, at: number): ReviewLog {
  if (!(seconds >= SHORTEST && seconds <= LONGEST)) return log;
  return { ...log, times: { ...log.times, [kind]: joinTimes(Object.hasOwn(log.times, kind) ? log.times[kind]! : [], [{ at, seconds: Math.round(seconds) }]) } };
}
export const secondsByKind = (log: ReviewLog): Record<string, number[]> => Object.fromEntries(Object.entries(log.times).map(([k, list]) => [k, list.map((t) => t.seconds)]));

export function mergeLog(a: ReviewLog, b: ReviewLog): ReviewLog {
  const times: Record<string, TimedReview[]> = {};
  for (const k of [...new Set([...Object.keys(a.times), ...Object.keys(b.times)])].sort()) times[k] = joinTimes(Object.hasOwn(a.times, k) ? a.times[k]! : [], Object.hasOwn(b.times, k) ? b.times[k]! : []);
  if (a.day !== b.day) return { ...(a.day > b.day ? a : b), times };
  return { day: a.day, asked: union(a.asked, b.asked), again: union(a.again, b.again), times };
}

const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
const CARD = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
const ids = (x: unknown): string[] => (Array.isArray(x) ? union(x.filter((s): s is string => typeof s === "string" && CARD.test(s)), []) : []);
/** Stored data is untrusted. A day still to come was written by a clock that was wrong: it would hide every change made until then. */
export function parseLog(data: unknown): ReviewLog | null {
  const d = data as Record<string, unknown> | null | undefined;
  if (typeof d !== "object" || d === null || d.v !== 1 || !isDay(d.day)) return null;
  const good = d.day <= addDays(todayNow(), 1);
  const times: Record<string, TimedReview[]> = {};
  if (Array.isArray(d.times))
    for (const raw of d.times.slice(0, 500)) {
      const t = raw as Record<string, unknown> | null;
      if (!t || typeof t !== "object" || typeof t.kind !== "string" || !NAME.test(t.kind)) continue;
      if (typeof t.at !== "number" || !Number.isFinite(t.at) || t.at < 0 || typeof t.seconds !== "number" || !(t.seconds >= SHORTEST && t.seconds <= LONGEST)) continue;
      times[t.kind] = joinTimes(Object.hasOwn(times, t.kind) ? times[t.kind]! : [], [{ at: t.at, seconds: Math.round(t.seconds) }]);
    }
  return good ? { day: d.day, asked: ids(d.asked), again: ids(d.again), times } : { ...emptyLog("2000-01-01"), times };
}
const serializeLog = (l: ReviewLog) => ({
  day: l.day,
  asked: [...l.asked],
  again: [...l.again],
  times: Object.keys(l.times).sort().flatMap((kind) => l.times[kind]!.map((t) => ({ kind, at: t.at, seconds: t.seconds }))),
});
export const LOG_SPEC: DocSpec<ReviewLog> = {
  collection: settings,
  parse: (id, data) => (id === LOG_DOC_ID ? parseLog(data) : null),
  serialize: (l, now) => ({ v: 1, updatedAt: now, ...serializeLog(l) }),
  merge: mergeLog,
  same: (a, b) => JSON.stringify(serializeLog(a)) === JSON.stringify(serializeLog(b)),
};
