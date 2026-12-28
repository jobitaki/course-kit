// The state of the two exercise kinds that are answered in several goes: a
// run of steps, and a set of terms to classify. What a press does to the
// work, and what it counts as, is decided here so that it can be tested
// without a page. Pure functions, no React.
import type { Classification } from "../core/derivation";
import type { Concept, Exercise } from "../course/types";
import type { Outcome } from "../app/attempts";
import { gradeClassify, gradeStep, type ClassifyGraded, type StepAnswer, type StepGraded, type StepState } from "./grade";
import type { LangOps } from "./lang";
import { sameAnswer, type LastCheck } from "../app/exercises/session";

type StepEx = Extract<Exercise, { kind: "step" }>;
type ClassifyEx = Extract<Exercise, { kind: "classify" }>;

// ---- Step a term -------------------------------------------------------------------

export type StepKind = "step" | "value" | "stuck";

export interface Taken {
  to: string;
  rule: string;
  storeTo?: string;
}

/** The answer in progress for the term the run is at. */
export interface StepDraft {
  kind: StepKind | "";
  to: string;
  rule: string;
  storeTo: string;
}

export interface StepWork extends StepDraft {
  /** The steps the checker has accepted. */
  steps: Taken[];
  end?: "value" | "stuck";
}

const NO_ANSWER: StepDraft = { kind: "", to: "", rule: "", storeTo: "" };
export const FRESH_STEP: StepWork = { steps: [], ...NO_ANSWER };

const str = (x: unknown, max = 2000): string | null => (typeof x === "string" && x.length <= max ? x : null);

function parseDraft(d: Record<string, unknown>): StepDraft {
  const kind = d.kind === "step" || d.kind === "value" || d.kind === "stuck" ? d.kind : "";
  return { kind, to: str(d.to) ?? "", rule: str(d.rule, 60) ?? "", storeTo: str(d.storeTo) ?? "" };
}

export function parseStepWork(data: unknown): StepWork | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.steps) || d.steps.length > 200) return null;
  const steps: Taken[] = [];
  for (const raw of d.steps) {
    const r = raw as Record<string, unknown> | null;
    const [to, rule] = [str(r?.to), str(r?.rule, 60)];
    if (to === null || rule === null) return null;
    const storeTo = r?.storeTo === undefined ? undefined : str(r.storeTo);
    if (storeTo === null) return null;
    steps.push(storeTo === undefined ? { to, rule } : { to, rule, storeTo });
  }
  const out: StepWork = { steps, ...parseDraft(d) };
  if (d.end === "value" || d.end === "stuck") out.end = d.end;
  return out;
}

export interface Replayed {
  /** Where the run is now. Null when the exercise's own term does not read. */
  state: StepState | null;
  lines: { from: string; to: string; rule: string }[];
  kept: number;
}

/** Plays the accepted steps again from the start term. Whatever the core no longer accepts (old data) is dropped. */
export function replay(ops: LangOps, ex: Pick<StepEx, "term" | "store">, steps: readonly Taken[]): Replayed {
  const t = ops.parse(ex.term);
  if (!t.ok) return { state: null, lines: [], kept: 0 };
  const s = ex.store !== undefined ? ops.parseStore(ex.store) : null;
  let state: StepState = { term: t.value, ...(s?.ok ? { store: s.value } : {}) };
  const lines: Replayed["lines"] = [];
  for (const step of steps) {
    const g = gradeStep(ops, state, { kind: "step", ...step });
    if (!g.ok || !g.next) break;
    lines.push({ from: ops.print(state.term), to: ops.print(g.next.term), rule: step.rule });
    state = g.next;
  }
  return { state, lines, kept: lines.length };
}

/** The answer in progress as the grader takes it. Null when nothing is chosen yet. */
export function stepAnswer(ops: LangOps, state: StepState, d: StepDraft): StepAnswer | null {
  if (!d.kind) return null;
  if (d.kind !== "step") return { kind: d.kind };
  // A store field left empty means "the store does not change".
  const storeNow = ops.hasStore && state.store !== undefined ? ops.printStore(state.store) : "";
  return { kind: "step", to: d.to, rule: d.rule, ...(ops.hasStore ? { storeTo: d.storeTo.trim() ? d.storeTo : storeNow } : {}) };
}

/** What is remembered of a check: which step of the run it was about, and the answer given. */
export interface StepChecked extends StepDraft {
  n: number;
}
export function readStepChecked(data: unknown): StepChecked | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (typeof d.n !== "number" || !Number.isInteger(d.n) || d.n < 0 || d.n > 200) return null;
  return { n: d.n, ...parseDraft(d) };
}
const draftOf = (w: StepDraft): StepDraft => ({ kind: w.kind, to: w.to, rule: w.rule, storeTo: w.storeTo });

export interface StepChecking {
  graded: StepGraded;
  /** How the check counts: an accepted step that is not the end of the run is "partial". */
  outcome: Outcome;
  /** The work after the check: an accepted step is added to the run and the answer controls are emptied. */
  work: StepWork;
  checked: StepChecked;
}

/** Checks the answer in progress. Null when there is nothing to check (no choice made, or the run is over). */
export function checkStep(ops: LangOps, ex: Pick<StepEx, "term" | "store">, work: StepWork): StepChecking | null {
  const { state, kept } = replay(ops, ex, work.steps);
  if (!state || (work.end && kept === work.steps.length)) return null;
  const steps = work.steps.slice(0, kept);
  const answer = stepAnswer(ops, state, work);
  if (!answer) return null;
  const graded = gradeStep(ops, state, answer);
  const checked: StepChecked = { n: kept, ...draftOf(work) };
  if (!graded.ok) return { graded, outcome: graded.pending ? "pending" : "wrong", work: { ...work, steps }, checked };
  if (graded.end) return { graded, outcome: "right", work: { steps, end: graded.end, ...NO_ANSWER }, checked };
  const taken: Taken = { to: work.to, rule: work.rule, ...(answer.kind === "step" && answer.storeTo !== undefined ? { storeTo: answer.storeTo } : {}) };
  return { graded, outcome: "partial", work: { steps: [...steps, taken], ...NO_ANSWER }, checked };
}

export interface StepCheckView extends LastCheck<StepGraded> {
  /** Whether the verdict is about the answer now in the controls, or about the step that was just accepted. */
  about: "current" | "accepted";
}

/**
 * The verdict to show for a run, worked out again from the answer that was
 * checked. A verdict on an accepted step is shown only until the student
 * starts on the next answer, and is never passed off as a verdict on that
 * next answer.
 */
export function stepCheckView(ops: LangOps, ex: Pick<StepEx, "term" | "store">, work: StepWork, checkedData: unknown): StepCheckView | null {
  const c = readStepChecked(checkedData);
  if (!c) return null;
  const n = Math.min(work.steps.length, replay(ops, ex, work.steps).kept);
  const gradeAt = (i: number): StepGraded | null => {
    const { state, kept } = replay(ops, ex, work.steps.slice(0, i));
    if (!state || kept !== i) return null;
    const answer = stepAnswer(ops, state, c);
    return answer ? gradeStep(ops, state, answer) : null;
  };
  if (c.n === n) {
    const verdict = gradeAt(n);
    if (!verdict) return null;
    if (work.end) return verdict.ok && verdict.end ? { verdict, stale: false, about: "current" } : null;
    // A step that the checker would accept is in the run already; a "right" verdict for an answer that was not taken cannot be.
    if (verdict.ok) return null;
    const stale = !sameAnswer(draftOf(c), draftOf(work));
    return stale && verdict.pending ? null : { verdict, stale, about: "current" };
  }
  if (c.n === n - 1 && !work.end && !work.kind) {
    const verdict = gradeAt(n - 1);
    return verdict?.ok && verdict.next ? { verdict, stale: false, about: "accepted" } : null;
  }
  return null;
}

/**
 * The symbol buttons of a step form. A language with a store adds the two
 * signs a store is written with, since the form has a field for the store.
 */
export function stepSymbols(ops: Pick<LangOps, "symbols" | "asciiHelp" | "hasStore">): { symbols: readonly string[]; help: string } {
  if (!ops.hasStore) return { symbols: ops.symbols, help: ops.asciiHelp };
  return { symbols: [...new Set([...ops.symbols, "↦", "∅"])], help: `${ops.asciiHelp} In the store you can type \`|->\` for ↦ and \`empty\` for ∅.` };
}

/** How a step exercise words itself, given what its section has taught. */
export interface StepWords {
  prompt: string;
  /** The label of the rule picker. */
  ruleLabel: string;
  /** The answers offered for "what happens next". Without "stuck" taught, a term either steps or is finished. */
  options: readonly { value: StepKind; text: string }[];
}

export function stepWords(taught: ReadonlySet<Concept>): StepWords {
  const derivation = taught.has("derivation");
  const stuck = taught.has("stuck");
  const rule = derivation ? "the rule at the bottom of that step's derivation" : "the rule that allows the step: the rule for the whole term";
  const end = stuck ? "say whether the term is a value or is stuck" : "say that it is finished";
  return {
    prompt: `Take this term one step at a time. For each step, give the term it steps to and ${rule}. When no step is left, ${end}.`,
    ruleLabel: derivation ? "The rule at the bottom of the step's derivation" : "The rule that allows this step",
    options: stuck
      ? [
          { value: "step", text: "It takes a step" },
          { value: "value", text: "It is a value" },
          { value: "stuck", text: "It is stuck" },
        ]
      : [
          { value: "step", text: "It takes a step" },
          { value: "value", text: "It is finished" },
        ],
  };
}

// ---- Classify ------------------------------------------------------------------------

export interface ClassifyItem {
  /** The first answer given: it decides whether the term was missed. */
  first: Classification | null;
  /** The latest answer. A wrong one may be changed; a right one stays. */
  now: Classification | null;
}
export type ClassifyWork = ClassifyItem[];

const CLASSES: readonly Classification[] = ["value", "steps", "stuck"];
const cls = (x: unknown): Classification | null => (CLASSES.includes(x as Classification) ? (x as Classification) : null);

export const freshClassify = (ex: Pick<ClassifyEx, "items">): ClassifyWork => ex.items.map(() => ({ first: null, now: null }));

export function parseClassifyWork(ex: Pick<ClassifyEx, "items">, data: unknown): ClassifyWork | null {
  if (!Array.isArray(data) || data.length !== ex.items.length) return null;
  const out: ClassifyWork = [];
  for (const raw of data) {
    // Before per-term retries, an item was stored as its one answer.
    if (raw === null || typeof raw === "string") {
      const a = cls(raw);
      if (raw !== null && !a) return null;
      out.push({ first: a, now: a });
      continue;
    }
    if (typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const [first, now] = [cls(r.first), cls(r.now)];
    if ((r.first != null && !first) || (r.now != null && !now)) return null;
    out.push(first && now ? { first, now } : { first: null, now: null });
  }
  return out;
}

export interface ClassifyView {
  /** One per term: what the checker says of its latest answer, when it has one. */
  graded: (ClassifyGraded | undefined)[];
  /** Terms whose latest answer is right. */
  right: number;
  /** Terms that were right at the first answer. */
  rightFirst: number;
  /** Every term is right now. */
  finished: boolean;
}

export function classifyView(ops: LangOps, ex: Pick<ClassifyEx, "items">, work: ClassifyWork): ClassifyView {
  const graded = ex.items.map((it, i) => (work[i]?.now ? gradeClassify(ops, it, work[i]!.now!) : undefined));
  const right = graded.filter((g) => g?.ok).length;
  const rightFirst = ex.items.filter((it, i) => work[i]?.first && gradeClassify(ops, it, work[i]!.first!).ok).length;
  return { graded, right, rightFirst, finished: right === ex.items.length };
}

export interface ClassifyPick {
  work: ClassifyWork;
  graded: ClassifyGraded;
  /**
   * How the press counts. A wrong answer is "wrong" (the first one of a try
   * is the miss). A right answer is "right" when it completes the set, and
   * "partial" while other terms are still open.
   */
  outcome: Outcome;
}

/** Answers one term. Null when that term is already right: a right answer is not changed. */
export function pickClass(ops: LangOps, ex: Pick<ClassifyEx, "items">, work: ClassifyWork, i: number, answer: Classification): ClassifyPick | null {
  const item = ex.items[i];
  const cur = work[i];
  if (!item || !cur) return null;
  if (cur.now && gradeClassify(ops, item, cur.now).ok) return null;
  const graded = gradeClassify(ops, item, answer);
  const next = work.map((w, k) => (k === i ? { first: w.first ?? answer, now: answer } : w));
  const outcome: Outcome = graded.pending ? "pending" : !graded.ok ? "wrong" : classifyView(ops, ex, next).finished ? "right" : "partial";
  return { work: next, graded, outcome };
}
