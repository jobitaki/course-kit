// What is kept about a student's practice: attempts at each exercise, how far
// they are in each fading family, and misses, which the review queue will
// turn into cards. These live in the unit's progress document beside the
// lesson progress (see progress.ts for the document and the store). Pure
// functions only.

/** One checked attempt at an exercise. */
export interface Attempt {
  at: number;
  correct: boolean;
  /** How many of the three hints were showing when the answer was checked. */
  hintsUsed: number;
  /** For a derivation family: the index of the stage the attempt was at, counted from 0 (the worked stage is 0). */
  stage?: number;
  /**
   * True for a note that the exercise was begun and part of it accepted (a
   * step of a run, one term of a classify set) while the whole is not right
   * yet. It always has `correct: false`, and it is never a miss.
   */
  partial?: boolean;
}

/**
 * How a check came out.
 * - "right" / "wrong": the answer was judged.
 * - "pending": there was nothing to judge yet (an empty answer, text that does
 *   not read, a choice not made). Only the message is shown; nothing is recorded.
 * - "partial": a part of the exercise was accepted and more is to come.
 */
export type Outcome = "right" | "wrong" | "pending" | "partial";

export type MissReason =
  /**
   * The first judged check of a try was wrong. In a step exercise: the first wrong check of the run, wherever in the run it comes.
   * In a proof: more refused steps than its length allows (see `slipsAllowed`).
   */
  | "wrong-first-check"
  /** The third hint, the one that all but gives the next move, was opened. */
  | "hint-3"
  /** The student rated their own answer "I missed it" or "Partly". */
  | "self-rated-missed"
  | "self-rated-partly";
export const MISS_REASONS: readonly MissReason[] = ["wrong-first-check", "hint-3", "self-rated-missed", "self-rated-partly"];

/**
 * A review candidate: something the student got wrong or needed the last hint
 * for. One record per exercise or question; a later miss of the same thing
 * replaces the earlier one. The review queue reads these.
 */
export interface Miss {
  /** `x:<section>/<exerciseId>` or `q:<section>/<questionId>`. */
  id: string;
  kind: "exercise" | "question";
  /** The unit's id. */
  unit: string;
  section: string;
  exerciseId?: string;
  questionId?: string;
  /** For a derivation family: the index of the stage that was missed, counted from 0. */
  stage?: number;
  reason: MissReason;
  at: number;
}

export function missOf(kind: Miss["kind"], unit: string, section: string, itemId: string, reason: MissReason, at: number, stage?: number): Miss {
  const m: Miss = { id: `${kind === "exercise" ? "x" : "q"}:${section}/${itemId}`, kind, unit, section, reason, at };
  if (kind === "exercise") m.exerciseId = itemId;
  else m.questionId = itemId;
  if (stage !== undefined) m.stage = stage;
  return m;
}

/**
 * At most this many attempts are kept per exercise, and for a derivation
 * family per stage (so a long struggle with one stage never pushes out the
 * record of another): the first correct one and the latest others.
 */
export const MAX_ATTEMPTS = 8;

const attemptKey = (a: Attempt) => `${String(a.at).padStart(16, "0")}/${a.correct ? 1 : 0}/${a.hintsUsed}/${a.stage ?? ""}${a.partial ? "/p" : ""}`;

/**
 * Two lists of attempts at one exercise as one: every attempt once, oldest
 * first, cut down, stage by stage, to the first correct attempt and the
 * latest others. The order of the two lists does not matter, and merging
 * twice changes nothing.
 */
export function mergeAttempts(a: readonly Attempt[], b: readonly Attempt[]): Attempt[] {
  const byKey = new Map<string, Attempt>();
  // The first copy of an attempt is the one kept, so adding one that is already there changes nothing.
  for (const x of [...a, ...b]) if (!byKey.has(attemptKey(x))) byKey.set(attemptKey(x), x);
  const all = [...byKey.entries()].sort(([k1], [k2]) => (k1 < k2 ? -1 : k1 > k2 ? 1 : 0)).map(([, v]) => v);
  const kept = new Set<Attempt>();
  for (const stage of new Set(all.map((x) => x.stage))) {
    const mine = all.filter((x) => x.stage === stage);
    const firstRight = mine.find((x) => x.correct);
    const rest = mine.filter((x) => x !== firstRight);
    for (const x of rest.slice(Math.max(0, rest.length - (MAX_ATTEMPTS - (firstRight ? 1 : 0))))) kept.add(x);
    if (firstRight) kept.add(firstRight);
  }
  return kept.size === all.length ? all : all.filter((x) => kept.has(x));
}

/** Which of two misses of the same thing to keep: the later one, with a fixed tie-break. */
export function newerMiss(a: Miss, b: Miss): Miss {
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return JSON.stringify(serializeMiss(a)) >= JSON.stringify(serializeMiss(b)) ? a : b;
}

export function serializeMiss(m: Miss): Record<string, unknown> {
  const row: Record<string, unknown> = { id: m.id, kind: m.kind, unit: m.unit, section: m.section };
  if (m.exerciseId !== undefined) row.exerciseId = m.exerciseId;
  if (m.questionId !== undefined) row.questionId = m.questionId;
  if (m.stage !== undefined) row.stage = m.stage;
  row.reason = m.reason;
  row.at = m.at;
  return row;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const isId = (x: unknown): x is string => typeof x === "string" && ID.test(x);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const isStage = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 99;

/** Stored data is untrusted: a row that is not a well-formed attempt is dropped. */
export function parseAttempt(r: Record<string, unknown>): Attempt | null {
  if (!isNum(r.at) || typeof r.correct !== "boolean" || !Number.isInteger(r.hintsUsed) || (r.hintsUsed as number) < 0 || (r.hintsUsed as number) > 3) return null;
  const a: Attempt = { at: r.at, correct: r.correct, hintsUsed: r.hintsUsed as number };
  if (r.stage !== undefined) {
    if (!isStage(r.stage)) return null;
    a.stage = r.stage;
  }
  // A partial note is never a right answer.
  if (r.partial === true && !a.correct) a.partial = true;
  return a;
}

export function parseMiss(r: Record<string, unknown>): Miss | null {
  if (!isId(r.section) || !isId(r.unit) || !isNum(r.at) || !MISS_REASONS.includes(r.reason as MissReason)) return null;
  const item = r.kind === "exercise" ? r.exerciseId : r.kind === "question" ? r.questionId : undefined;
  if (!isId(item)) return null;
  if (r.stage !== undefined && !isStage(r.stage)) return null;
  // The id is rebuilt rather than trusted, so it always matches what it names.
  return missOf(r.kind as Miss["kind"], r.unit, r.section, item, r.reason as MissReason, r.at, r.stage as number | undefined);
}

// ---- One try at an exercise, in memory ---------------------------------------------

/** What has happened in the current try at an exercise (since the page showed it fresh, or since "Start again"). */
export interface Run {
  /** How many times an answer was judged (checks with nothing to judge are not counted). */
  checks: number;
  /** How many hints are showing: 0 to 3. */
  hints: number;
  /** A check came out right. */
  done: boolean;
  /** A part of the exercise was accepted in this try, and that has been noted. */
  partial?: boolean;
}
export const FRESH_RUN: Run = { checks: 0, hints: 0, done: false };

export interface Recorded {
  run: Run;
  /** An attempt to save, when this check is one that counts. */
  attempt?: Attempt;
  /** Why this try now counts as a miss, when it newly does. */
  miss?: MissReason;
}

/**
 * What to record when an answer has been checked. A try leaves at most two
 * attempts behind: a wrong first check (or, when the first thing judged was a
 * part that was accepted, a note that the exercise is in progress), and the
 * first right one. A wrong first check is also a miss. A check that had
 * nothing to judge ("pending") leaves nothing behind at all.
 *
 * `slips` is how many wrong checks leave nothing behind either: a proof of
 * many steps is not missed because one of them was refused.
 */
export function afterCheck(run: Run, outcome: Outcome | boolean, at: number, stage?: number, slips = 0): Recorded {
  const how: Outcome = outcome === true ? "right" : outcome === false ? "wrong" : outcome;
  if (how === "pending") return { run };
  const base = { at, hintsUsed: run.hints, ...(stage !== undefined ? { stage } : {}) };
  if (how === "partial") {
    // Worth a note only when nothing has been recorded for this try yet.
    if (run.done || run.partial || run.checks > slips) return { run };
    return { run: { ...run, partial: true }, attempt: { ...base, correct: false, partial: true } };
  }
  const correct = how === "right";
  const next: Run = { ...run, checks: run.checks + 1, done: run.done || correct };
  const attempt: Attempt = { ...base, correct };
  if (run.done) return { run: next };
  if (correct) return { run: next, attempt };
  if (run.checks === slips) return { run: next, attempt, miss: "wrong-first-check" };
  return { run: next };
}

/**
 * How many refused steps a proof may have before it counts as a miss: one for
 * every four steps that are the student's to make, and always at least one.
 * So a proof is missed at the second refused step when it has up to seven
 * steps, and at the ninth when it has 34. Opening the third hint is a miss
 * whatever the length. Steps refused only for their shape are not counted.
 */
export const slipsAllowed = (steps: number): number => Math.max(1, Math.floor(steps / 4));

/** What to record when the next hint is opened. Opening the third one is a miss, unless the answer was already right. */
export function afterHint(run: Run): Recorded {
  if (run.hints >= 3) return { run };
  const next: Run = { ...run, hints: run.hints + 1 };
  return next.hints === 3 && !run.done ? { run: next, miss: "hint-3" } : { run: next };
}

export function parseRun(data: unknown): Run {
  if (!data || typeof data !== "object") return FRESH_RUN;
  const d = data as Record<string, unknown>;
  const n = (x: unknown, max: number) => (Number.isInteger(x) && (x as number) >= 0 ? Math.min(x as number, max) : 0);
  const run: Run = { checks: n(d.checks, 9999), hints: n(d.hints, 3), done: d.done === true };
  if (d.partial === true) run.partial = true;
  return run;
}
