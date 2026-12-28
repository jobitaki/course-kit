// A proof exercise made ready: its theory and claim read, and its stored proof
// checked and with every name written out. Pure functions, no React.
import { checkProof, openProblem, SIMILAR, type Formula, type Problem, type ProblemSpec, type ProofNode, type ProofReport, type Theory, type Tm } from "../core/logic";
import { symbolsIn } from "../core/logic/ast";
import { finished } from "../core/logic/state";
import { theoryOf } from "./options";
import type { Exercise } from "../course/types";
import type { ProofClaim, ProofStage } from "./types";
import { withNames } from "./names";
import { countMoves, leaves, movesOf, parseArgs, toCore, trimSub, type PNode } from "./tree";

export type ProofFamily = Extract<Exercise, { kind: "proof" }>;

export interface Setup {
  problem: Problem;
  claim: ProofClaim;
  /** The stored proof, with every name written out. */
  solution: PNode;
  /** How many moves it has. */
  size: number;
}

/**
 * The stored proof in the form the page edits, with the names the checker
 * would choose written into it. A move at a place that the page closes by
 * itself is left out: the student could never make it, so a stage that counted
 * it as missing would have fewer steps to make than it says, or none.
 */
function named(p: Problem, n: ProofNode | null | undefined, state = p.state): PNode | null {
  if (!n || (p.autoClose && finished(state))) return null;
  const raw = parseArgs(n.args ?? {});
  if (!raw) throw new Error(`the arguments of ${n.move} are not plain text`);
  const args = n.move === SIMILAR ? raw : withNames(p, state, n.move, raw);
  const next = leaves(p, state, n.move, args);
  return { move: n.move, args, sub: trimSub((n.sub ?? []).map((x, i) => (next?.[i] ? named(p, x, next[i]!.state) : null))) };
}

/** The earlier results of a claim, each with the theory it was proved in. A message for its author when there is no such theory. */
export function earlier(lemmas: ProofClaim["lemmas"] = []): ProblemSpec["lemmas"] | string {
  const strange = lemmas.find((l) => l.from !== undefined && !theoryOf(l.from));
  if (strange) return `The result \`${strange.name}\` is said to come from \`${strange.from}\`, and there is no theory called so.`;
  return lemmas.map(({ from, ...l }) => ({ ...l, ...(from ? { from: theoryOf(from)! } : {}) }));
}

/** Reads a claim. A message for its author when something is wrong with it. */
export function setUp(ex: Pick<ProofFamily, "theory" | "moves" | "autoClose">, claim: ProofClaim): Setup | string {
  const theory = theoryOf(ex.theory);
  if (!theory) return `There is no theory called ${ex.theory}.`;
  const lemmas = earlier(claim.lemmas);
  if (typeof lemmas === "string") return lemmas;
  const o = openProblem({
    theory,
    goal: claim.goal,
    vars: { ...claim.vars },
    givens: claim.givens?.map((g) => ({ ...g })),
    lemmas,
    moves: ex.moves ? [...ex.moves] : undefined,
    autoClose: ex.autoClose,
  });
  if (!o.ok) return o.message;
  o.problem.lemmas = relevant(o.problem, claim);
  const report = checkProof(o.problem, claim.solution);
  if (report.status !== "proved") return `The stored proof is ${report.status}: ${report.problem?.message ?? ""}`;
  const solution = named(o.problem, claim.solution);
  if (!solution) return "There is nothing to prove: what is wanted is known from the start.";
  const again = checkProof(o.problem, toCore(solution));
  if (again.status !== "proved") return `The stored proof does not hold with its names written out: ${again.problem?.message ?? ""}`;
  return { problem: o.problem, claim, solution, size: countMoves(solution) };
}

const sorted = new WeakMap<Problem, ReadonlySet<string>>();
/** The kinds of things that a claim speaks about, also once its definitions are spelled out: `A ⊆ B` is about what is in the sets. */
export function sortsOf(p: Problem): ReadonlySet<string> {
  const known = sorted.get(p);
  if (known) return known;
  const out = new Set(p.state.vars.map((x) => x.sort));
  const claim = [p.state.goal, ...p.state.givens.map((g) => g.statement)];
  const about = new Set(claim.flatMap((f) => [...symbolsIn(f)]));
  claim.forEach((f) => addSorts(p.theory, f, out));
  // A definition may use another one. Each is gone through once, so this ends.
  const todo = new Set(p.theory.defs);
  for (let more = true; more; ) {
    more = false;
    for (const d of todo) {
      if (!about.has(d.about)) continue;
      todo.delete(d);
      more = true;
      symbolsIn(d.right).forEach((x) => about.add(x));
      addSorts(p.theory, d.right, out);
    }
  }
  sorted.set(p, out);
  return out;
}
function addSorts(t: Theory, f: Formula, out: Set<string>): Set<string> {
  const term = (x: Tm): void => {
    if (x.tag !== "fn") return;
    const fn = t.fns.get(x.name);
    if (fn) [fn.result, ...fn.args].forEach((s) => out.add(s));
    x.args.forEach(term);
  };
  if (f.tag === "atom") {
    t.preds.get(f.pred)?.args.forEach((s) => out.add(s));
    f.args.forEach(term);
  } else if (f.tag === "eq") {
    out.add(f.sort);
    [f.left, f.right].forEach(term);
  } else if (f.tag === "all" || f.tag === "ex") {
    out.add(f.sort);
    addSorts(t, f.body, out);
  } else if (f.tag === "not") addSorts(t, f.body, out);
  else if (f.tag !== "false") [f.left, f.right].forEach((x) => addSorts(t, x, out));
  return out;
}
/**
 * The earlier results worth offering: those the exercise names, those its
 * proof uses, and of the facts of the theory only those about kinds of things
 * that the claim speaks about.
 */
function relevant(p: Problem, claim: ProofClaim): Problem["lemmas"] {
  const sorts = sortsOf(p);
  const named = new Set(claim.lemmas?.map((l) => l.name));
  const note = (n: ProofNode | null | undefined): void => {
    for (const x of Object.values(n?.args ?? {}).flat()) if (typeof x === "string") named.add(x);
    n?.sub?.forEach(note);
  };
  note(claim.solution);
  return new Map([...p.lemmas].filter(([name, l]) => named.has(name) || [...addSorts(p.theory, l.statement, new Set())].every((x) => sorts.has(x))));
}

const ready = new WeakMap<ProofFamily, (Setup | string)[]>();
export const claimOf = (ex: ProofFamily, stage: number): ProofClaim => ex.stages[stage]?.claim ?? ex;
export function setupOf(ex: ProofFamily, stage: number): Setup | string {
  let all = ready.get(ex);
  if (!all) ready.set(ex, (all = []));
  return (all[stage] ??= ((): Setup | string => {
    const s = setUp(ex, claimOf(ex, stage));
    const blanks = ex.stages[stage]?.blanks;
    if (typeof s === "string" || blanks === undefined || blanks === 0) return s;
    return reportOf(s.problem, stageStart(s, blanks, ex.stages[stage]!.open)).status === "proved" ? `Stage ${stage + 1} starts with a finished proof, so there would be nothing to do in it.` : s;
  })());
}

/** Whether a proof cites one of these results. */
export const cites = (tree: PNode | null, results: ProofClaim["lemmas"] = []): boolean =>
  results.length > 0 && movesOf(tree).some((m) => Object.values(m.node.args).flat().some((x) => results.some((r) => r.name === x)));

const asItWas = new WeakMap<ProofFamily, (Setup | string)[]>();
/** The stage as an answer in an exam has to be read: with the results that the exercise gave when it was begun, if it cites one that is no longer given. */
export function setupFor(ex: ProofFamily, stage: number, tree: PNode | null): Setup | string {
  const claim = claimOf(ex, stage);
  if (!cites(tree, claim.retired)) return setupOf(ex, stage);
  let all = asItWas.get(ex);
  if (!all) asItWas.set(ex, (all = []));
  return (all[stage] ??= setUp(ex, { ...claim, lemmas: [...(claim.lemmas ?? []), ...claim.retired!] }));
}

// ---- fading

/** How many moves a stage leaves to the student. */
export function blankCount(size: number, blanks: number | "all"): number {
  return blanks === "all" ? size : Math.max(0, Math.min(size, Math.floor(blanks)));
}

/** The first `count` moves of a proof in reading order. What comes after them is open. */
export function firstMoves(tree: PNode | null, count: number, mark = false): PNode | null {
  let left = count;
  const go = (n: PNode | null): PNode | null => {
    if (!n || left <= 0) return null;
    left -= 1;
    return { move: n.move, args: n.args, sub: trimSub(n.sub.map(go)), ...(mark ? { given: true as const } : {}) };
  };
  return go(tree);
}

/** The proof a stage starts from: the stored one without its last moves. */
export const stageStart = (s: Setup, blanks: number | "all", open?: ProofStage["open"]): PNode | null => (open ? without(s.solution, open) : firstMoves(s.solution, s.size - blankCount(s.size, blanks), true));
/** The proof with some of its cases taken out, for a stage that leaves just those to the student. */
export function without(tree: PNode, open: NonNullable<ProofStage["open"]>): PNode | null {
  const out = new Set(open.map((p) => p.join(".")));
  const go = (n: PNode | null, at: string): PNode | null => (n && !out.has(at) ? { move: n.move, args: n.args, sub: trimSub(n.sub.map((x, i) => go(x, at ? `${at}.${i}` : String(i)))), given: true as const } : null);
  return go(tree, "");
}

export function stageLabel(size: number, blanks: number | "all", open?: ProofStage["open"]): string {
  const n = blankCount(size, blanks);
  if (n === 0) return "a finished proof to read";
  if (n === size) return "only the statement is given";
  if (open) return `${open.length === 1 ? "one case is" : `${open.length} cases are`} missing, ${n === 1 ? "one step" : `${n} steps`} in all`;
  return n === 1 ? "the last step is missing" : `the last ${n} steps are missing`;
}

/** The report of a proof under construction. */
export const reportOf = (p: Problem, tree: PNode | null): ProofReport => checkProof(p, toCore(tree));
export const solutionMoves = (s: Setup): { path: number[]; node: PNode }[] => movesOf(s.solution);
