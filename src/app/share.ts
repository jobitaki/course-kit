// Today's share: which of the cards that are due the student is asked to
// review today. It only selects. Nothing here changes a card or its schedule:
// a card that does not fit today is as due tomorrow as it is now.
//
// The rules:
//   - A limit of so many points a day (10 unless the student or the course
//     says otherwise). A card costs one point, a heavy one (a proof, a
//     derivation: `ExerciseKind.heavy`) two, and of the heavy ones at most one
//     for every five points of the limit is in, so that no day is all proofs.
//   - The longest overdue go first. Cards due since the same day go in an
//     order that depends on the day, which mixes units and kinds.
//   - What was reviewed today has been paid for: the share shrinks as it is
//     worked through, and what is left of it never changes for that. The day
//     is the local calendar day, so all of this starts anew at midnight.
//   - What the student asked for today ("Review now", "A few more") is in
//     whatever the limit says.
//   - After a long absence the share is small, and one or two cards that the
//     student knew well come first.
// Pure functions, no React.
import type { CourseDefinition } from "../course/definition";
import { perCourse } from "../course/current";
import { addDays, dayOf, type Day } from "./clock";
import { hashSeed } from "./random";
import { addedAtOf, dueCards, effectiveDue, intervalOf, type Card } from "./review";

/** Points a day; null for no limit. */
export type Limit = number | null;
export const LIMITS: readonly Limit[] = [5, 10, 20, null];
export const HEAVY_POINTS = 2;
/** How many cards "A few more" adds. */
export const A_FEW = 3;
/** At most this many cards come first after a long absence because the student knew them well. */
export const EASY_WINS = 2;

export interface ReviewRules {
  dailyLimit: Limit;
  /** Minutes a card takes, by kind, where the course says so. */
  minutes: Readonly<Record<string, number>>;
  /** From this many days away on, review comes first. */
  awayDays: number;
  /** From this many days away on, the student is welcomed back with a small share. */
  welcomeDays: number;
  /** How small, in points. */
  welcomeLimit: number;
}
const DEFAULTS: ReviewRules = { dailyLimit: 10, minutes: {}, awayDays: 7, welcomeDays: 14, welcomeLimit: 5 };
export const rulesOf = (c: Pick<CourseDefinition, "review">): ReviewRules => ({ ...DEFAULTS, ...c.review });
export const reviewRules = perCourse(rulesOf);
/** What the student can choose from: the usual limits, and the course's own. */
export const limitChoices = (own: Limit): Limit[] => (LIMITS.includes(own) ? [...LIMITS] : [...LIMITS.filter((x) => x !== null), own].sort((a, b) => a! - b!).concat(null));

/** How many heavy cards a day's share has at most. */
export const heavyADay = (limit: Limit): number => (limit === null ? Infinity : Math.max(1, Math.floor(limit / 5)));

/**
 * Whether a card's last review was today. A review sets the due date to the
 * day it is made plus the interval of the box, and nothing else sets that very
 * date on a card with a review in its history, so the card itself tells.
 */
export function reviewedOn(card: Card, today: Day): boolean {
  const last = card.history.at(-1);
  return !!last && last.at >= addedAtOf(card) && card.due === addDays(today, intervalOf(card.box)) && (last.result === "right") === card.box > 1;
}

export interface ShareInput {
  /** Every card there is. */
  cards: readonly Card[];
  today: Day;
  limit: Limit;
  heavy: (card: Card) => boolean;
  /** The cards the student asked for today, by id. */
  asked?: ReadonlySet<string>;
  /** Back after a long absence: cards known well come first. */
  easyFirst?: boolean;
}
export interface Share {
  /** What is left of today's share, the longest overdue first. */
  cards: Card[];
  /** Due as well, and not for today. In the order they would come. */
  waiting: Card[];
  /** How many were reviewed today. */
  done: number;
  /** Those of `cards` to begin with, by id: known well when last met. */
  easy: string[];
}

/** The due cards in the order they come up. The place of a card depends on nothing but itself and the day. */
function ranked(cards: readonly Card[], today: Day): Card[] {
  const rank = new Map(cards.map((c) => [c.id, `${effectiveDue(c, today)}/${String(hashSeed(`${today}/${c.id}`)).padStart(10, "0")}/${c.id}`]));
  return dueCards(cards, today).sort((a, b) => (rank.get(a.id)! < rank.get(b.id)! ? -1 : 1));
}

export function todaysShare({ cards, today, limit, heavy, asked = new Set(), easyFirst }: ShareInput): Share {
  const done = cards.filter((c) => reviewedOn(c, today));
  const due = ranked(cards, today);
  const easy = easyFirst
    ? due
        .filter((c) => c.box > 1 && !heavy(c))
        .sort((a, b) => b.box - a.box)
        .slice(0, Math.max(0, EASY_WINS - done.length))
    : [];
  const mine = due.filter((c) => asked.has(c.id));
  const cost = (c: Card) => (heavy(c) ? HEAVY_POINTS : 1);
  const paid = [...done, ...mine];
  let left = limit === null ? Infinity : limit - paid.reduce((n, c) => n + cost(c), 0);
  let heavyLeft = heavyADay(limit) - paid.filter(heavy).length;
  const taken = new Set(mine);
  for (const c of [...easy, ...due]) {
    // The first card of a day is in even where the limit is smaller than what it costs.
    if (taken.has(c) || (cost(c) > left && (taken.size > 0 || done.length > 0)) || (heavy(c) && heavyLeft <= 0)) continue;
    taken.add(c);
    left -= cost(c);
    if (heavy(c)) heavyLeft -= 1;
  }
  return { cards: due.filter((c) => taken.has(c)), waiting: due.filter((c) => !taken.has(c)), done: done.length, easy: easy.filter((c) => taken.has(c)).map((c) => c.id) };
}

/** "A few more": the next cards that wait, with one heavy one at most as long as there are others. */
export function aFewMore(waiting: readonly Card[], heavy: (card: Card) => boolean, n = A_FEW): Card[] {
  const one = waiting.find(heavy);
  const first = waiting.filter((c) => c === one || !heavy(c)).slice(0, n);
  return [...first, ...waiting.filter((c) => !first.includes(c))].slice(0, n);
}

// ---- How long it takes

/** A kind has to have been timed this often before the student's own times count. */
export const ENOUGH_TIMES = 3;

/** About how many minutes some cards take: by the student's own times (seconds, by kind) where there are enough of them, else by the fixed ones. At least 1. */
export function minutesFor(kinds: readonly string[], own: Readonly<Record<string, readonly number[]>>, fixed: (kind: string) => number): number {
  const seconds = kinds.reduce((sum, kind) => {
    const mine = Object.hasOwn(own, kind) ? [...own[kind]!].sort((a, b) => a - b) : [];
    return sum + (mine.length >= ENOUGH_TIMES ? mine[Math.floor((mine.length - 1) / 2)]! : fixed(kind) * 60);
  }, 0);
  return Math.max(1, Math.round(seconds / 60));
}

/** The latest day before `today` on which any of these moments falls. Null when there is none: a student who has only just begun. */
export function lastDayBefore(moments: Iterable<number>, today: Day): Day | null {
  let last: Day | null = null;
  let max = 0;
  for (const at of moments) {
    if (at <= max) continue;
    const day = dayOf(at);
    if (day >= today) continue;
    [last, max] = [day, at];
  }
  return last;
}
