// "What should I do now?", for a student who comes back at no fixed times: one
// short recommendation, worked out from saved data alone. The first rule that
// fits decides:
//   1. Away for `welcomeDays` (14) or more: "Welcome back". The small share, the
//      easiest cards first, or the lesson when nothing is due.
//   2. Something is left of today's share, and the student was away for
//      `awayDays` (7) or more, or a card of it is overdue by more than twice
//      its interval, or the share is at least half the daily limit: review first.
//   3. More of it is left than a quarter of the limit: either.
//   4. Otherwise the next lesson, if there is one. A card or two can wait.
//   5. No lesson left: what there is to review, or nothing.
// Numbers are only ever about today's share. What waits behind it, and for how
// long the student was away, is not held against anyone.
// Pure functions, no React.
import { daysBetween, type Day } from "./clock";
import { effectiveDue, intervalOf, type Card } from "./review";
import type { Limit, ReviewRules } from "./share";

export type AdviceKind = "welcome" | "review" | "either" | "study" | "rest";
export interface Advice {
  kind: AdviceKind;
  /** "Review first". */
  title: string;
  /** The one reason. */
  reason: string;
  /** What the main button does, and the quieter one beside it. */
  first: "review" | "lesson" | null;
  second: "review" | "lesson" | null;
}
export interface AdviceInput {
  today: Day;
  /** What is left of today's share. */
  share: readonly Card[];
  /** How many cards were reviewed today. */
  done: number;
  limit: Limit;
  /** The last day before today on which the student did anything. Null: never, or not known yet. */
  lastActive: Day | null;
  /** The title of the lesson studied last, and of the one to go on with. */
  lastLesson: string | null;
  nextLesson: string | null;
  rules: Pick<ReviewRules, "awayDays" | "welcomeDays">;
}

/** With no limit, "half the limit" is half of this. */
const USUAL = 10;

export const isWelcome = (lastActive: Day | null, today: Day, rules: Pick<ReviewRules, "welcomeDays">): boolean => lastActive !== null && daysBetween(lastActive, today) >= rules.welcomeDays;
/** Overdue by more than twice the time it was put away for. */
export const longOverdue = (card: Card, today: Day): boolean => daysBetween(effectiveDue(card, today), today) > 2 * intervalOf(card.box);
export const cardsText = (n: number): string => `${n} ${n === 1 ? "card" : "cards"}`;
export const minutesText = (n: number): string => `about ${n} ${n === 1 ? "minute" : "minutes"}`;

export function advise({ today, share, done, limit, lastActive, lastLesson, nextLesson, rules }: AdviceInput): Advice {
  const n = share.length;
  const away = lastActive === null ? 0 : daysBetween(lastActive, today);
  const lesson = nextLesson === null ? null : ("lesson" as const);
  const of = limit ?? USUAL;
  const [Some, they] = n === 1 ? ["One card is", "it"] : [`${cardsText(n)} are`, "they"];
  if (isWelcome(lastActive, today, rules) && (n > 0 || lesson)) {
    const were = lastLesson === null ? "" : `You were last at “${lastLesson}”. `;
    if (n > 0) return { kind: "welcome", title: "Welcome back", reason: `${were}${done > 0 ? "There is a little more to review, if you like." : "A short review is a good way in."}`, first: "review", second: lesson };
    return { kind: "welcome", title: "Welcome back", reason: `${were}${done > 0 ? "Today's review is done." : "Nothing is due for review today."}`, first: "lesson", second: null };
  }
  if (n > 0) {
    const review = (reason: string): Advice => ({ kind: "review", title: "Review first", reason, first: "review", second: lesson });
    if (away >= rules.awayDays) return review("After some days away, a review brings the lessons back.");
    if (share.some((c) => longOverdue(c, today))) return review("Some of your cards are ready to be met again.");
    if (n >= of / 2) return review(done > 0 ? "There is still a good part of today's cards." : "Today's cards are ready.");
    if (!lesson) return review("You have finished every lesson, and a little review keeps them fresh.");
    if (n > Math.floor(of / 4)) return { kind: "either", title: "Review or study", reason: "Both are fine now. The review is a short one.", first: "review", second: "lesson" };
    return { kind: "study", title: "Study next", reason: `${Some} for review today, and ${they} can wait until after the lesson.`, first: "lesson", second: "review" };
  }
  if (lesson) {
    const why = done > 0 ? "Today's review is done." : lastActive === null ? "When there is something to review, it says so here." : "Nothing is due for review today.";
    return { kind: "study", title: "Study next", reason: why, first: "lesson", second: null };
  }
  return { kind: "rest", title: "Nothing to do today", reason: done > 0 ? "Every lesson is finished, and today's review is done." : "Every lesson is finished, and no card is due.", first: null, second: null };
}
