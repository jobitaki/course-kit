// Checks a proof: a tree of moves, each with the proofs of what it leaves to
// show. Works on proofs that are still being written, and never throws,
// whatever it is given.
import { listed, printTerm } from "./print";
import { freeVars, freshName, same, type Formula } from "./ast";
import { broughtIn, MOVES, type Move } from "./moves";
import { badName, parseStatement, type Scope } from "./parse";
import { checkSize, finished, MoveError, Work, type Applied, type MoveArgs, type ProblemKind, type ProofState } from "./state";
import type { Fact, Theory } from "./theory";
import { whyNotIn } from "./transfer";

/** One move, with one entry in `sub` for each state it leaves. `null` is a place where nothing has been chosen yet. */
export interface ProofNode {
  move: string;
  args?: MoveArgs;
  sub?: (ProofNode | null)[];
}
/** Builds a node: `node("induction", { on: "t" }, …)`. */
export const node = (move: string, args?: MoveArgs, ...sub: (ProofNode | null)[]): ProofNode => ({ move, ...(args ? { args } : {}), ...(sub.length ? { sub } : {}) });

export interface ProblemSpec {
  theory: Theory;
  /** The statement to prove. */
  goal: string;
  /** Variables that are already there, with their sorts. */
  vars?: Record<string, string>;
  givens?: { name: string; statement: string }[];
  /**
   * Results proved before this one, which may be cited. The theory's facts are always there. `from` is the theory that a
   * result was proved in, when it is not this one: the problem then opens only if it means the same here (`whyNotIn`).
   */
  lemmas?: { name: string; statement: string; from?: Theory }[];
  /** The ids of the moves that may be used; all of them when left out. */
  moves?: string[];
  /**
   * Whether a state is closed without a move when its goal is already one of
   * the givens, a given is a contradiction, or the goal says that a thing
   * equals itself. True when left out; a first lesson turns it off.
   */
  autoClose?: boolean;
}
export interface Problem {
  theory: Theory;
  state: ProofState;
  lemmas: ReadonlyMap<string, Fact>;
  moves: ReadonlySet<string> | null;
  autoClose: boolean;
}

/** Reads a problem. Fails, with a message for its author, if a part of it cannot be read. Never throws. */
export function openProblem(spec: ProblemSpec): { ok: true; problem: Problem } | { ok: false; message: string } {
  try {
    return readProblem(spec);
  } catch (e) {
    return { ok: false, message: e instanceof MoveError ? e.message : "This is not a problem that can be read." };
  }
}
/** Why a given or a lemma cannot have this name, or null if it can. */
const badLabel = (name: unknown): string | null =>
  typeof name !== "string" || name.trim() === "" || name === "_"
    ? "Every given and lemma needs a name."
    : name === "goal" || name === "everywhere"
      ? `The name \`${name}\` has a meaning of its own here. Choose another.`
      : name !== name.trim() || name.includes(",")
        ? `The name \`${name}\` cannot have a comma in it, or a space at its ends.`
        : null;

function readProblem(spec: ProblemSpec): { ok: true; problem: Problem } | { ok: false; message: string } {
  const { theory } = spec;
  const no = (message: string) => ({ ok: false as const, message });
  const vars = Object.entries(spec.vars ?? {}).map(([name, sort]) => ({ name, sort }));
  for (const x of vars) {
    const bad = badName(theory, x.name);
    if (bad) return no(bad);
    if (!theory.sorts.has(x.sort)) return no(`There is no sort called \`${x.sort}\` in this theory.`);
  }
  const scope: Scope = { sortOf: (n) => vars.find((x) => x.name === n)?.sort, names: vars.map((x) => x.name) };
  const lemmas = new Map(theory.facts);
  for (const l of spec.lemmas ?? []) {
    const bad = badLabel(l.name);
    if (bad) return no(bad);
    const r = parseStatement(theory, l.statement);
    if (!r.ok) return no(`${l.name}: ${r.message}`);
    const strange = l.from && l.from !== theory ? whyNotIn(l.from, theory, l.statement) : null;
    if (strange) return no(`The result \`${l.name}\` may not be used here. ${strange}`);
    if (lemmas.has(l.name)) return no(`The name \`${l.name}\` is used for two results.`);
    lemmas.set(l.name, { name: l.name, statement: r.value, summary: "" });
  }
  const givens: ProofState["givens"] = [];
  for (const g of spec.givens ?? []) {
    const bad = badLabel(g.name);
    if (bad) return no(bad);
    const r = parseStatement(theory, g.statement, scope);
    if (!r.ok) return no(`${g.name}: ${r.message}`);
    if (lemmas.has(g.name) || givens.some((x) => x.name === g.name)) return no(`The name \`${g.name}\` is used twice.`);
    givens.push({ name: g.name, statement: r.value, from: "given" });
  }
  const goal = parseStatement(theory, spec.goal, scope);
  if (!goal.ok) return no(`The goal: ${goal.message}`);
  // A result that says what is to be proved would prove it by itself.
  const whole = vars.reduceRight<Formula>((f, x) => ({ tag: "all", v: x.name, sort: x.sort, body: f }), givens.reduceRight<Formula>((f, g) => ({ tag: "imp", left: g.statement, right: f }), goal.value));
  for (const l of lemmas.values()) if (same(l.statement, goal.value) || same(l.statement, whole)) return no(`The result \`${l.name}\` says exactly what is to be proved here.`);
  const unknown = spec.moves?.find((m) => !MOVES.has(m) && m !== SIMILAR);
  if (unknown !== undefined) return no(`There is no move called \`${unknown}\`.`);
  return { ok: true, problem: { theory, state: checkSize({ vars, givens, goal: goal.value }), lemmas, moves: spec.moves ? new Set(spec.moves) : null, autoClose: spec.autoClose ?? true } };
}

/** The move that repeats the proof of an earlier case. It is not in `MOVES`, because it is about the proof and not about a state. */
export const SIMILAR = "similar";
/** How to offer it. */
export const SIMILAR_MOVE: Pick<Move, "id" | "title" | "summary" | "fields" | "works"> = {
  id: SIMILAR,
  works: "want",
  title: "Just like an earlier case",
  summary: "Use the proof of a case you have finished again here. The checker goes through it with what this case knows.",
  fields: [{ name: "to", kind: "choice", label: "Which case" }],
};

export interface StepProblem {
  /** "incomplete": something is still to be filled in. "wrong": what is there does not work. */
  kind: ProblemKind;
  condition: string;
  /** One or two plain sentences for the student. */
  message: string;
}
/** One place in a proof: the state there, and what has been done about it. */
export interface Step {
  /** Child indexes from the root of the proof to this place. */
  path: number[];
  state: ProofState;
  /** For one of several cases: its short name. */
  key?: string;
  /** For a case about a rule or a constructor: its name, which stays the same whatever the variables are called. */
  about?: string;
  /** For one of several cases: the sentence that opens it. */
  lead?: string;
  /** The move chosen, or "" if none is. */
  move: string;
  /** "done" says that this move is right, not that everything below it is. */
  status: "done" | "open" | "wrong";
  /** Closed without a move (see `ProblemSpec.autoClose`). */
  auto?: boolean;
  problem?: StepProblem;
  /** The move as a sentence of a written proof. */
  say: string;
  sub: Step[];
  /** For "similar": the case whose proof is repeated. */
  like?: string;
}
export interface ProofReport {
  /** "proved": every place is closed. "wrong": some move does not work. "unfinished": nothing is wrong, and something is still open. */
  status: "proved" | "unfinished" | "wrong";
  /** How many moves the proof has. */
  nodes: number;
  root: Step;
  /** Every place, in reading order. */
  steps: Step[];
  /** The places still to be worked on, in reading order. */
  open: Step[];
  /** The first thing that is wrong, or else the first place that is unfinished. */
  problem: (StepProblem & { path: number[]; move: string }) | null;
}

const MAX_NODES = 2000;
const MAX_DEPTH = 200;

const problem = (kind: ProblemKind, condition: string, message: string): StepProblem => ({ kind, condition, message });
const TOO_LARGE = problem("wrong", "too-large", "This proof is too large to check here.");
const UNREADABLE = problem("wrong", "unreadable", "This proof cannot be read.");
const BLANK = problem("incomplete", "incomplete", "Nothing has been chosen here yet. Pick a move.");

/** A plain copy of the arguments, so that reading them later cannot go wrong. */
function copyArgs(args: unknown): MoveArgs {
  if (!args || typeof args !== "object") return {};
  return Object.fromEntries(Object.entries(args).slice(0, 100).map(([k, x]): [string, unknown] => [k, Array.isArray(x) ? Array.from(x.slice(0, 100), (y: unknown) => (Array.isArray(y) ? [...y.slice(0, 100)] : y)) : x]));
}

/** Runs one move on a state. Never throws. */
export function applyMove(p: Problem, state: ProofState, move: string, args: MoveArgs = {}): Applied | StepProblem {
  return run(p, state, move, args, null);
}
function run(p: Problem, state: ProofState, move: string, args: MoveArgs | undefined, replay: readonly number[] | null): Applied | StepProblem {
  const m = MOVES.get(move);
  if (!m) return problem("wrong", "unknown-move", `There is no move called \`${String(move).slice(0, 40)}\`.`);
  if (p.moves && !p.moves.has(move)) return problem("wrong", "move-not-allowed", `"${m.title}" is not available in this exercise.`);
  let copy: MoveArgs;
  try {
    copy = copyArgs(args);
  } catch {
    return UNREADABLE;
  }
  try {
    const w = new Work(p.theory, p.lemmas, state, copy, p.moves);
    w.replay = replay;
    const r = m.apply(w);
    return { ...r, subgoals: r.subgoals.map((g) => ({ ...g, state: remember(state, g.state) })) };
  } catch (e) {
    if (e instanceof MoveError) return problem(e.kind, e.condition, e.message);
    if (e instanceof RangeError) return TOO_LARGE;
    return problem("wrong", "internal-error", "The checker itself went wrong on this move. That is a fault in this tool, not in your work.");
  }
}

/** Notes which names have been used up, so that no later step uses one of them for something else. */
function remember(before: ProofState, after: ProofState): ProofState {
  const gone = [...(before.used ?? []), ...before.givens.map((g) => g.name)].filter((n) => !after.givens.some((g) => g.name === n));
  const letters = [...(before.past ?? []), ...before.vars.map((x) => x.name)].filter((n) => !after.vars.some((x) => x.name === n));
  const { used: _, past: _past, ...rest } = after;
  return { ...rest, ...(gone.length ? { used: [...new Set(gone)] } : {}), ...(letters.length ? { past: [...new Set(letters)] } : {}) };
}

/**
 * The arguments of a move with the names of all it brings in written out (see
 * `Move.pins`), so that a later change to an earlier step cannot rename them.
 * Names already chosen stay; the others keep away from `avoid`, such as the
 * names that steps further down use for something else. A move without `pins`,
 * or one that does not work, gives its arguments back unchanged.
 */
export function pinNames(p: Problem, state: ProofState, move: string, args: MoveArgs = {}, avoid: ReadonlySet<string> = new Set()): MoveArgs {
  const how = MOVES.get(move)?.pins;
  const r = how ? applyMove(p, state, move, args) : null;
  if (!r || "condition" in r) return args;
  const w = new Work(p.theory, p.lemmas, state, copyArgs(args));
  const chosen = how === "list" ? [w.list("names")] : w.caseNames();
  const names = r.subgoals.map((g, i) => {
    const { vars, givens } = broughtIn(state, g.state);
    const taken = new Set([...g.state.vars.map((x) => x.name), ...g.state.givens.map((x) => x.name), ...(g.state.used ?? []), ...state.vars.map((x) => x.name), ...p.lemmas.keys(), ...avoid]);
    return [...vars, ...givens].map((name) => {
      if (chosen[i]?.includes(name) || !avoid.has(name)) return name;
      const other = freshName(name, taken);
      taken.add(other);
      return other;
    });
  });
  const out = { ...args, names: how === "list" ? names[0] : names.map((x) => x.join(", ")) };
  return "condition" in applyMove(p, state, move, out) ? args : out;
}

/** Checks a proof, also one that is half-written or is not a proof at all. Never throws. */
export function checkProof(p: Problem, proof: ProofNode | null | undefined): ProofReport {
  let nodes = 0;
  let visits = 0;
  /** For each step with cases: how many of the names of a case are names of variables, where the step was written. */
  const written = new Map<Step, number[]>();

  /** `again` is for a proof gone through once more: the step it repeats. */
  const visit = (n: ProofNode | null | undefined, at: Pick<Step, "path" | "state" | "key" | "about" | "lead">, siblings: { nodes: (ProofNode | null | undefined)[]; steps: Step[] }, again: { of: Step | undefined } | null = null): Step => {
    const move = typeof n?.move === "string" ? n.move : "";
    const place = { ...at, move, say: "", sub: [] };
    const stop = (problem: StepProblem): Step => ({ ...place, status: problem.kind === "wrong" ? "wrong" : "open", problem });
    if (++visits > MAX_NODES || at.path.length > MAX_DEPTH) return stop(TOO_LARGE);
    if (!n || move === "") {
      const why = p.autoClose ? finished(at.state) : null;
      return why ? { ...place, status: "done", auto: true, say: why } : stop(BLANK);
    }
    nodes++;
    if (move === SIMILAR) {
      if (p.moves && !p.moves.has(SIMILAR)) return stop(problem("wrong", "move-not-allowed", "Repeating an earlier case is not available in this exercise."));
      const typed = n.args && typeof n.args === "object" ? (n.args as Record<string, unknown>).to : undefined;
      const wanted = typeof typed === "number" ? String(typed) : typed;
      if (typeof wanted !== "string" || wanted === "") return stop(problem("incomplete", "incomplete", "Say which earlier case this one is like."));
      // The key as printed, else the name of the rule or constructor, else the number of the case, counted from 1.
      let i = siblings.steps.findIndex((s) => s.key === wanted);
      if (i < 0) i = siblings.steps.findIndex((s) => s.about === wanted);
      if (i < 0 && /^[1-9][0-9]?$/.test(wanted) && Number(wanted) <= siblings.steps.length) i = Number(wanted) - 1;
      if (i < 0) return stop(problem("wrong", "no-such-case", `There is no earlier case called ${wanted.slice(0, 40)}. A case can only be like one that comes before it.`));
      const original = siblings.steps[i]!;
      const to = original.key ?? wanted;
      if (!all(original, (s) => s.status === "done")) return stop(problem("incomplete", "similar-unfinished", `The proof of the case ${to} is not complete yet. Finish it first.`));
      const before = nodes;
      const copy = visit(siblings.nodes[i], at, { nodes: siblings.nodes.slice(0, i), steps: siblings.steps.slice(0, i) }, { of: original });
      nodes = before;
      const trouble = first(copy, (s) => s.status !== "done");
      if (trouble) return stop(problem("wrong", "not-similar", `${at.key === undefined ? "This place" : `Case ${p.theory.rules.has(at.key) ? at.key : `\`${at.key}\``}`} needs its own proof: ${whyUnlike(p, trouble, siblings.nodes[i], at.path.length, to)}`));
      return { ...place, status: "done", like: to, say: `The steps that proved the case ${to} prove this one too${hypothesesUsed(copy)}.` };
    }
    const places = again?.of && written.get(again.of);
    const r = run(p, at.state, move, n.args, again ? (places ?? []) : null);
    if ("condition" in r) return stop(r);
    const kids = Array.isArray(n.sub) ? n.sub.slice(0, MAX_NODES) : [];
    if (kids.slice(r.subgoals.length).some((k) => k)) {
      return stop(problem("wrong", "extra-steps", r.subgoals.length === 0 ? "This move already finishes the proof here, but there are more moves after it. Remove them." : `This move leaves ${r.subgoals.length === 1 ? "one thing" : `${r.subgoals.length} things`} to show, but there are more proofs after it. Remove the extra ones.`));
    }
    const sub: Step[] = [];
    r.subgoals.forEach((g, i) => sub.push(visit(kids[i], { path: [...at.path, i], ...g }, { nodes: kids, steps: sub }, again && { of: again.of?.sub[i] })));
    const step: Step = { ...place, status: "done", say: r.say, sub };
    if (MOVES.get(move)?.pins) written.set(step, places ?? r.subgoals.map((g) => broughtIn(at.state, g.state).vars.length));
    return step;
  };

  const start = { path: [], state: p.state };
  let root: Step;
  try {
    root = visit(proof, start, { nodes: [], steps: [] });
  } catch (e) {
    // Only something that is not a plain stored proof gets here.
    root = { ...start, move: "", say: "", sub: [], status: "wrong", problem: e instanceof RangeError ? TOO_LARGE : UNREADABLE };
  }
  const steps: Step[] = [];
  const list = (s: Step): void => {
    steps.push(s);
    s.sub.forEach(list);
  };
  list(root);
  const bad = steps.find((s) => s.status === "wrong") ?? steps.find((s) => s.status === "open");
  return {
    status: !bad ? "proved" : bad.status === "wrong" ? "wrong" : "unfinished",
    nodes,
    root,
    steps,
    open: steps.filter((s) => s.status !== "done"),
    problem: bad ? { ...bad.problem!, path: bad.path, move: bad.move } : null,
  };
}

const all = (s: Step, test: (s: Step) => boolean): boolean => test(s) && s.sub.every((x) => all(x, test));
function first(s: Step, test: (s: Step) => boolean): Step | null {
  if (test(s)) return s;
  for (const x of s.sub) {
    const r = first(x, test);
    if (r) return r;
  }
  return null;
}
/** Where a repeated proof uses an induction hypothesis, which the case it is like may not have had at all. */
function hypothesesUsed(copy: Step): string {
  const names = new Set<string>();
  const known = copy.state.givens.filter((g) => g.from === "hypothesis").map((g) => g.name);
  first(copy, (s) => {
    for (const m of s.say.matchAll(/the induction hypothesis ([^\s,.]+)/gi)) if (known.includes(m[1]!)) names.add(m[1]!);
    return false;
  });
  return names.size ? `, here using the induction ${names.size > 1 ? "hypotheses" : "hypothesis"} ${listed([...names])}` : "";
}
/** Why the proof of one case does not carry over to another, in as few words as say it. */
function whyUnlike(p: Problem, trouble: Step, original: ProofNode | null | undefined, depth: number, to: string): string {
  const { condition, message } = trouble.problem!;
  if (condition === "incomplete") return `like ${to}, it leaves something open: ${sentence(trouble)}`;
  const node = trouble.path.slice(depth).reduce<ProofNode | null | undefined>((n, i) => n?.sub?.[i], original);
  const name = trouble.move === "rule" ? node?.args?.rule : undefined;
  const rule = typeof name === "string" ? p.theory.rules.get(name) : undefined;
  if (condition === "conclusion-differs" && rule) {
    const shapes = rule.conclusion.args.filter((t) => t.tag === "fn");
    if (shapes.length) return `${rule.name} is only about ${listed(shapes.map((t) => `\`${printTerm(p.theory, t)}\``))}.`;
  }
  return `the proof of ${to} does not work here. ${message}`;
}
const sentence = (s: Step): string => (s.key ? `the part called ${s.key}.` : "there is still something to show.");

/** The moves whose shape fits a state. It does not say which of them help. */
export function movesThatFit(p: Problem, state: ProofState): Move[] {
  const w = new Work(p.theory, p.lemmas, state, {}, p.moves);
  return [...MOVES.values()].filter((m) => (!p.moves || p.moves.has(m.id)) && m.fits(w));
}

/** Whether every variable of a state is declared; the checker keeps this true. */
export function wellScoped(s: ProofState): boolean {
  const known = new Set(s.vars.map((x) => x.name));
  return known.size === s.vars.length && [s.goal, ...s.givens.map((g): Formula => g.statement)].every((f) => [...freeVars(f)].every((x) => known.has(x)));
}
