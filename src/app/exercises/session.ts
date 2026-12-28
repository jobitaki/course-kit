// An exercise's work in progress as it is kept in a draft: the work itself,
// the record of the current try, and the answer that was last checked. The
// verdict on the page is never stored: it is worked out again from the checked
// answer, so it cannot outlive the answer it was about. Pure functions, no React.
import { afterCheck, afterHint, FRESH_RUN, parseRun, type Attempt, type MissReason, type Outcome, type Run } from "../attempts";
import type { Graded } from "./verdict";

export interface Session<T> {
  work: T;
  run: Run;
  /**
   * The answer as it was when Check was last pressed, in whatever plain form
   * the exercise kind uses. `undefined` when nothing has been checked in this
   * try. It crosses a reload, so the kind reads it back like any stored data.
   */
  checked?: unknown;
  /** Something was saved here that no longer fits, because the exercise has changed since, and this is a fresh start in its place. Never stored. */
  dropped?: true;
}

export const freshSession = <T,>(fresh: T): Session<T> => ({ work: fresh, run: FRESH_RUN });

/**
 * Reads a draft back. Anything that is not ours, or is from an older version of the exercise, gives a fresh start.
 * `parse` is also given what the work was said to be about when it was saved (`about` of `encodeSession`), if anything was.
 */
export function decodeSession<T>(raw: string, fresh: T, parse: (data: unknown, about?: string) => T | null): Session<T> {
  if (raw) {
    try {
      const d = JSON.parse(raw) as { w?: unknown; r?: unknown; c?: unknown; a?: unknown } | null;
      const work = d && typeof d === "object" ? parse(d.w, typeof d.a === "string" ? d.a : undefined) : null;
      if (work === null && d && typeof d === "object" && d.w) return { ...freshSession(fresh), dropped: true };
      if (work !== null && d) return { work, run: parseRun(d.r), ...(d.c !== undefined && d.c !== null ? { checked: d.c } : {}) };
    } catch {
      /* start fresh */
    }
  }
  return freshSession(fresh);
}

/**
 * The draft text of a session: "" when it is no different from a fresh start, so that an untouched exercise leaves nothing behind.
 * `about` is what the work is about, such as the statement to prove, so that it can be told later when that has changed.
 */
export function encodeSession<T>(s: Session<T>, fresh: T, about?: string): string {
  const body = { w: s.work, r: s.run, ...(s.checked !== undefined ? { c: s.checked } : {}) };
  return JSON.stringify(body) === JSON.stringify({ w: fresh, r: FRESH_RUN }) ? "" : JSON.stringify(about === undefined ? body : { ...body, a: about });
}

export interface Judged<T> {
  session: Session<T>;
  attempt?: Attempt;
  miss?: MissReason;
}

/**
 * What a press of Check leaves behind. The answer checked is remembered
 * whatever the outcome, so the message can be shown; an attempt and a miss
 * are recorded only when there was something to judge (see `afterCheck`).
 */
export function judged<T>(s: Session<T>, answer: unknown, outcome: Outcome, at: number, stage?: number, slips?: number): Judged<T> {
  const rec = afterCheck(s.run, outcome, at, stage, slips);
  const session: Session<T> = { work: s.work, run: rec.run, ...(answer !== undefined ? { checked: answer } : s.checked !== undefined ? { checked: s.checked } : {}) };
  return { session, ...(rec.attempt ? { attempt: rec.attempt } : {}), ...(rec.miss ? { miss: rec.miss } : {}) };
}

export function hinted<T>(s: Session<T>): { session: Session<T>; miss?: MissReason } {
  const rec = afterHint(s.run);
  return { session: { ...s, run: rec.run }, ...(rec.miss ? { miss: rec.miss } : {}) };
}

export const sameAnswer = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The last check as the page and the professor see it. */
export interface LastCheck<G extends Graded = Graded> {
  verdict: G;
  /** True when the answer on the page is no longer the one that was checked. */
  stale: boolean;
}

/**
 * The verdict of the last check, worked out again from the answer that was
 * checked, and whether the answer has been changed since. Null when nothing
 * was checked, and also when the check only said "there is nothing to judge
 * yet" and the student has gone on typing: that message is then out of date.
 */
export function lastCheck<A, G extends Graded>(checked: unknown, read: (data: unknown) => A | null, current: A, grade: (answer: A) => G): LastCheck<G> | null {
  if (checked === undefined) return null;
  const answer = read(checked);
  if (answer === null) return null;
  const verdict = grade(answer);
  const stale = !sameAnswer(answer, current);
  if (stale && verdict.pending) return null;
  return { verdict, stale };
}

/** Right, and still about the answer on the page. */
export const stillRight = (c: LastCheck | null): boolean => !!c && c.verdict.ok && !c.stale;
