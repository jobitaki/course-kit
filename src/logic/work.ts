// Work on a proof: what one press of a button does to it. The proof so far,
// the place that is open on the page, the step being filled in there, and the
// way back and forth through the changes. Pure functions, no React.
import { applyMove, SIMILAR, type Problem, type ProofReport, type Step, type StepProblem } from "../core/logic";
import { changedStatement } from "../course/moved";
import type { DeadEnd, DeadEndWay } from "./types";
import type { Outcome } from "../app/attempts";
import type { Graded } from "../app/exercises/verdict";
import { sameAnswer } from "../app/exercises/session";
import { namesUsed, replaceMove } from "./carry";
import { withNames } from "./names";
import { cites, claimOf, reportOf, type ProofFamily, type Setup } from "./setup";
import { fitsStart, getAt, isInside, parseArgs, parseMoveId, parsePath, parseTree, putAt, samePath, textArg, tidyArgs, type Args, type Path, type PNode } from "./tree";
import { show, spellFirst, stepAt } from "./words";

/** A step being filled in, before it is put into the proof. */
export interface Draft {
  move: string;
  args: Args;
}
/** One change of the proof: what was at a place before, and after. */
export interface Change {
  at: number[];
  before: PNode | null;
  after: PNode | null;
}
export interface ProofWork {
  tree: PNode | null;
  /** The place open on the page. Null: the first place that is still open. */
  at: number[] | null;
  draft: Draft | null;
  past: Change[];
  future: Change[];
  /** The hints opened, and the place they are about. A hint is never carried on to the next place. */
  help: { at: number[]; n: number } | null;
  /** Steps half filled in elsewhere, the latest last, so that looking at another place loses no typing. */
  kept: Kept[];
}
export interface Kept extends Draft {
  at: number[];
  /** Whether the form was open when the student left the place. If not, it waits until the same move is chosen again. */
  open: boolean;
}
export const startWork = (tree: PNode | null): ProofWork => ({ tree, at: null, draft: null, past: [], future: [], help: null, kept: [] });
/** How many hints show at a place. */
export const helpAt = (w: ProofWork, at: Path | null): number => (at && w.help && samePath(w.help.at, at) ? w.help.n : 0);

/** The place to show: the one asked for if it is there, else the first open one, else none (the proof is finished). */
export function placeOf(r: ProofReport, at: Path | null): number[] | null {
  if (at && stepAt(r, at)) return [...at];
  return r.open[0]?.path ?? null;
}

// ---- judging one step

export interface StepGraded extends Graded {
  condition?: string;
}
/** Nothing was wrong with the reasoning: something is blank, cannot be read, or has a name that will not do. */
const NOT_JUDGED = new Set(["incomplete", "unreadable", "bad-name", "name-in-use", "not-fresh", "too-many-names", "too-large", "internal-error", "unknown-move", "move-not-allowed", "similar-unfinished", "not-similar"]);
/**
 * The move has nothing to work on: what is wanted, or the fact chosen, is not
 * of the kind it is for. That is a matter of getting to know the moves, so the
 * message says "not yet" and nothing is counted (see `slipsAllowed`).
 */
const DEAD_END = "dead-end";
const SHAPE_ONLY = new Set(["goal-shape", "given-shape", "no-rules", "no-if-part", "not-usable", "no-derivation", "not-about-numbers", "beyond-arithmetic", "nothing-to-unfold", "no-definition", DEAD_END]);

function gradeOf(problem: StepProblem, extra = ""): StepGraded {
  const pending = problem.kind === "incomplete" || NOT_JUDGED.has(problem.condition);
  return { ok: false, message: [problem.message, extra].filter(Boolean).join(" "), condition: problem.condition, ...(pending ? { pending } : {}) };
}
/** What a refused step has to be told about a definition that hides the shape of what it uses. */
function hidden(p: Problem, place: Step, args: Args, condition: string): string {
  if (condition === "goal-shape") return spellFirst(p, place.state.goal);
  if (!["given-shape", "no-if-part", "too-many-facts", "too-many-terms", "not-usable"].includes(condition)) return "";
  const g = place.state.givens.find((x) => x.name === textArg(args.given));
  return g ? spellFirst(p, g.statement) : "";
}

/**
 * What is said where the attempt that a lesson invites comes to its end (`deadEnd` in the exercise). It must be true of a step that
 * only needed a definition spelled out as well: which of the two it is, the page cannot tell.
 */
const INVITED = "Your lesson invites you to try this induction and see it get stuck, so a refusal here does not count as a mistake. If everything is spelled out, then what you know is true and says too little. Go back with \"Undo\", or tap the first step in the whole proof and take it out.";
/** How to begin instead: with a stronger property proved on the way, or with one that the exercise gives as an earlier result. */
const instead = (p: Problem): string => (p.moves && !p.moves.has("claim") && p.lemmas.size > 0 ? ' Then set the statement up, and bring in what was proved before with "Use an earlier result".' : ' Then begin with "Prove a helper fact first".');

/** What the checker says of a step at a place of the proof. `deadEnd`: the first move of the attempt that the lesson invites. */
export function gradeStepAt(p: Problem, tree: PNode | null, r: ProofReport, at: Path, move: string, args: Args, deadEnd?: string | DeadEnd): StepGraded {
  const graded = gradeStep(p, tree, r, at, move, args);
  if (!deadEnd || graded.ok || !at.length) return graded;
  const free = (w: Pick<DeadEndWay, "move" | "refusals">) => tree?.move === w.move && w.refusals.includes(graded.condition ?? "");
  const say = (words: string, why = `${graded.message} `): StepGraded => ({ ...graded, condition: DEAD_END, message: `${why}${words}` });
  if (typeof deadEnd === "string") return free({ move: deadEnd, refusals: ["not-by-arithmetic"] }) ? say(INVITED + instead(p)) : graded;
  // The way back is in the lesson's own words, so the checker's is left out: said twice in other words, it would seem to be two different ones.
  const why = `${graded.message.replace(/ Go back .*$/s, "")} `;
  if (free(deadEnd)) return say(`Your lesson invites you to try this start and see it get stuck, so a refusal here does not count as a mistake. ${deadEnd.then}`, why);
  const way = deadEnd.also?.find(free);
  // What the checker advises here is for someone who wants to prove the statement, and would send this student another way.
  return way ? say(`${way.then} This does not count as a mistake.`, "") : graded;
}
function gradeStep(p: Problem, tree: PNode | null, r: ProofReport, at: Path, move: string, args: Args): StepGraded {
  const place = stepAt(r, at);
  if (!place) return { ok: false, pending: true, message: "This place is no longer part of the proof." };
  if (move === SIMILAR) {
    // Whether a case is like another depends on the rest of the proof.
    const s = stepAt(reportOf(p, putAt(tree, at, { move, args, sub: [] })), at);
    return s?.status === "done" ? { ok: true, message: s.say } : gradeOf(s?.problem ?? { kind: "incomplete", condition: "incomplete", message: "Say which earlier case this one is like." });
  }
  const result = applyMove(p, place.state, move, args);
  return "condition" in result ? gradeOf(result, hidden(p, place, args, result.condition)) : { ok: true, message: result.say || "That is something new to work with." };
}

/** The step as it was when it was last put to the checker. */
export interface Checked extends Draft {
  at: number[];
}
export function readChecked(data: unknown): Checked | null {
  const d = data as Record<string, unknown> | null;
  const [at, move, args] = [parsePath(d?.at), parseMoveId(d?.move), parseArgs(d?.args)];
  return at && move && args ? { at, move, args } : null;
}

export interface StepCheck {
  verdict: StepGraded;
  stale: boolean;
  /** "accepted": about the step just put into the proof. "current": about the step being filled in. */
  about: "current" | "accepted";
}

/**
 * The verdict to show, worked out again from the step that was checked. It is
 * never shown at another place, nor beside a step that has been changed
 * without saying so.
 */
export function stepCheck(p: Problem, w: ProofWork, r: ProofReport, data: unknown, deadEnd?: string | DeadEnd): StepCheck | null {
  const c = readChecked(data);
  if (!c) return null;
  const there = stepAt(r, c.at);
  if (!there) return null;
  if (!w.draft) {
    const node = getAt(w.tree, c.at);
    const same = node?.move === c.move && Object.entries(c.args).every(([k, x]) => k === "name" || k === "names" || sameAnswer(node.args[k], x));
    return same && there.status === "done" && !w.future.length ? { verdict: { ok: true, message: there.say || "That is something new to work with." }, stale: false, about: "accepted" } : null;
  }
  const at = placeOf(r, w.at);
  if (!at || !samePath(at, c.at)) return null;
  const verdict = gradeStepAt(p, w.tree, r, c.at, c.move, c.args, deadEnd);
  if (verdict.ok) return null;
  const stale = c.move !== w.draft.move || !sameAnswer(tidyArgs(w.draft.args), c.args);
  return stale && verdict.pending ? null : { verdict, stale, about: "current" };
}

// ---- changing the proof

/** The next place to work on after a change at `at`: inside it first, then after it, then from the start. */
function nextOpen(r: ProofReport, at: Path): number[] | null {
  const inside = r.open.find((s) => isInside(s.path, at));
  if (inside) return inside.path;
  const i = r.steps.findIndex((s) => samePath(s.path, at));
  return (r.steps.slice(i + 1).find((s) => s.status !== "done") ?? r.open[0])?.path ?? null;
}

const MAX_CHANGES = 80;
/** The text all changes together may take, so that the work stays well inside what a draft may hold. */
const MAX_HISTORY = 14_000;
export function trimmed(w: ProofWork): ProofWork {
  let past = w.past.slice(-MAX_CHANGES);
  let future = w.future.slice(-MAX_CHANGES);
  let size = JSON.stringify([past, future]).length;
  while (size > MAX_HISTORY && past.length + future.length > 0) {
    const gone = past.length ? past[0]! : future[0]!;
    if (past.length) past = past.slice(1);
    else future = future.slice(1);
    size -= JSON.stringify(gone).length + 1;
  }
  return past.length === w.past.length && future.length === w.future.length ? w : { ...w, past, future };
}

function change(w: ProofWork, at: Path, after: PNode | null): ProofWork {
  const before = getAt(w.tree, at);
  // What was being filled in here or further down was about the proof as it was.
  const kept = w.kept.filter((k) => !isInside(k.at, at));
  return trimmed({ ...w, tree: putAt(w.tree, at, after), draft: null, past: [...w.past, { at: [...at], before, after }], future: [], kept });
}

// ---- steps half filled in

const MAX_KEPT = 8;
const MAX_KEPT_TEXT = 4000;
/** Puts the step being filled in at `at` away, if there is anything in it. */
export function putAway(w: ProofWork, at: Path | null, open: boolean): ProofWork {
  if (!w.draft || !at) return w;
  const { move } = w.draft;
  const args = tidyArgs(w.draft.args);
  const others = w.kept.filter((k) => !(samePath(k.at, at) && k.move === move)).map((k) => (open && k.open && samePath(k.at, at) ? { ...k, open: false } : k));
  const node = getAt(w.tree, at);
  const same = node?.move === move && sameAnswer(tidyArgs(node.args), args);
  let kept = same || Object.keys(args).length === 0 ? others : [...others, { at: [...at], move, args, open }];
  while (kept.length > MAX_KEPT || JSON.stringify(kept).length > MAX_KEPT_TEXT) kept = kept.slice(1);
  return { ...w, draft: null, kept };
}
/** What was filled in for a move at a place before, if it was put away. */
export const keptFor = (w: ProofWork, at: Path, move: string): Draft | null => {
  const k = w.kept.find((x) => samePath(x.at, at) && x.move === move);
  return k ? { move, args: k.args } : null;
};
/** Opens again what was being filled in at the place now on the page. */
export function reopened(p: Problem, w: ProofWork): ProofWork {
  if (w.draft || !w.kept.some((k) => k.open)) return w;
  const at = placeOf(reportOf(p, w.tree), w.at);
  const k = at && w.kept.find((x) => x.open && samePath(x.at, at));
  if (!at || !k || getAt(w.tree, at)?.given) return w;
  return { ...w, at, draft: { move: k.move, args: k.args }, kept: w.kept.filter((x) => x !== k) };
}

export interface Submitted {
  work: ProofWork;
  graded: StepGraded;
  /** "partial" for a step that works while the proof goes on, "right" when it completes the proof. */
  outcome: Outcome;
  checked: Checked;
}

/**
 * Puts the step being filled in to the checker, and into the proof if it
 * works. With `anyway` (an exam, where nothing is said) a step that does not
 * work goes in too; one with something blank or unreadable never does.
 */
export function submit(p: Problem, w: ProofWork, opts: { anyway?: boolean; deadEnd?: string | DeadEnd } = {}): Submitted | null {
  const r = reportOf(p, w.tree);
  const at = placeOf(r, w.at);
  if (!at || !w.draft) return null;
  const old = getAt(w.tree, at);
  if (old?.given) return null;
  const { move } = w.draft;
  const args = tidyArgs(w.draft.args);
  const checked: Checked = { at, move, args };
  const graded = gradeStepAt(p, w.tree, r, at, move, args, opts.deadEnd);
  // "Just like" is refused without a word on why in an exam too: the reason would say how an earlier case stands.
  const goesIn = graded.ok || (opts.anyway && (!graded.pending || (move === SIMILAR && textArg(args.to) !== "")));
  if (!goesIn) return { work: { ...w, at }, graded, outcome: graded.pending || SHAPE_ONLY.has(graded.condition ?? "") ? "pending" : "wrong", checked };
  const state = stepAt(r, at)!.state;
  const later = new Set<string>();
  old?.sub.forEach((n) => namesUsed(n, later));
  const node = replaceMove(p, state, old, move, graded.ok && move !== SIMILAR ? withNames(p, state, move, args, later) : args);
  const next = change(w, at, node);
  const after = reportOf(p, next.tree);
  const outcome: Outcome = !graded.ok ? "wrong" : after.status === "proved" ? "right" : "partial";
  return { work: { ...next, at: nextOpen(after, at) }, graded, outcome, checked };
}

/** Takes a step out, and with it all that follows it. */
export function removeStep(w: ProofWork, at: Path): ProofWork {
  const node = getAt(w.tree, at);
  return node && !node.given ? { ...change(w, at, null), at: [...at] } : w;
}
/** Throws away the steps that were set aside at a place. */
export function dropAside(w: ProofWork, at: Path): ProofWork {
  const node = getAt(w.tree, at);
  if (!node?.aside) return w;
  const { aside: _gone, ...rest } = node;
  return { ...change(w, at, rest), at: [...at] };
}
/** The student has seen what an earlier change did to this step, and leaves it so. */
export function dropLost(w: ProofWork, at: Path): ProofWork {
  const node = getAt(w.tree, at);
  if (!node?.lost) return w;
  const { lost: _gone, ...rest } = node;
  return { ...change(w, at, rest), at: [...at] };
}

export function undo(w: ProofWork): ProofWork {
  const c = w.past[w.past.length - 1];
  return c ? { ...putAway(w, w.at, true), tree: putAt(w.tree, c.at, c.before), at: c.at, past: w.past.slice(0, -1), future: [...w.future, c] } : w;
}
export function redo(w: ProofWork): ProofWork {
  const c = w.future[w.future.length - 1];
  return c ? { ...putAway(w, w.at, true), tree: putAt(w.tree, c.at, c.after), at: null, past: [...w.past, c], future: w.future.slice(0, -1) } : w;
}
/** Opens a place. A step half filled in somewhere else is put away, and comes back with its place (`reopened`). */
export const goTo = (w: ProofWork, at: Path): ProofWork => (w.at && samePath(w.at, at) ? w : { ...putAway(w, w.at, true), at: [...at] });

// ---- storing

const parseChange = (x: unknown): Change | null => {
  const d = x as Record<string, unknown> | null;
  const at = parsePath(d?.at);
  const [before, after] = [parseTree(d?.before), parseTree(d?.after)];
  return at && before !== undefined && after !== undefined ? { at, before, after } : null;
};
export function parseWork(data: unknown): ProofWork | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const tree = parseTree(d.tree);
  if (tree === undefined) return null;
  const changes = (x: unknown): Change[] => {
    const list = Array.isArray(x) ? x.slice(0, MAX_CHANGES).map(parseChange) : [];
    // A gap would make every later step back land somewhere else.
    return list.every((c): c is Change => c !== null) ? list : [];
  };
  const draftIn = d.draft as Record<string, unknown> | null | undefined;
  const [move, args] = [parseMoveId(draftIn?.move), parseArgs(draftIn?.args)];
  const help = d.help as Record<string, unknown> | null | undefined;
  const [helped, n] = [parsePath(help?.at), help?.n];
  const kept = (Array.isArray(d.kept) ? d.kept.slice(-MAX_KEPT) : []).flatMap((x: unknown): Kept[] => {
    const c = readChecked(x);
    return c ? [{ ...c, open: (x as Kept).open === true }] : [];
  });
  return { tree, kept, help: helped && (n === 1 || n === 2 || n === 3) ? { at: helped, n } : null, at: d.at === null ? null : parsePath(d.at), draft: move && args ? { move, args } : null, past: changes(d.past), future: changes(d.future) };
}

/** What the work on a stage is about, saved with it: the statement, with what is known from the start. */
export const aboutOf = (s: Setup): string => [...s.problem.state.givens.map((g) => g.statement), s.problem.state.goal].map((f) => show(s.problem, f)).join(" | ");

/**
 * Saved work on a stage, or null when it is not about the stage as it is now. Work from before the page noted what it is about
 * (`about`) is known by the table of changed statements: there it is kept only when it begins in a way that the change did not touch.
 */
export function savedWork(ex: ProofFamily, stage: number, s: Setup, start: PNode | null, data: unknown, about?: string): ProofWork | null {
  const x = parseWork(data);
  if (!x || !fitsStart(x.tree, start)) return null;
  // A result that the exercise no longer gives cannot be cited, whenever the work was saved.
  if (cites(x.tree, claimOf(ex, stage).retired)) return null;
  if (about !== undefined) return about === aboutOf(s) ? x : null;
  const changed = changedStatement(ex.id, stage);
  const first = x.tree?.move ?? x.draft?.move;
  return !changed || changed.results || (first !== undefined && changed.keeps?.includes(first)) ? x : null;
}
