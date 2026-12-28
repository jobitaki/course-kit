// Proof states, and the small vocabulary every move is written in.
import { clip } from "../derivation";
import type { ParseResult } from "../lexer";
import { alphaEq, falsum, freshName, largerThan, not, peel, same, substAll, type Formula, type Subst, type Tm } from "./ast";
import { badName, baseName, parseStatement, parseTerm, type Scope } from "./parse";
import { printTerm, showStatement } from "./print";
import type { Fact, Theory } from "./theory";

/** Where a given came from: the problem, an assumption, an induction hypothesis, a premise of a rule, or an earlier step. */
export type Origin = "given" | "assumed" | "hypothesis" | "premise" | "derived";
export interface Given {
  name: string;
  statement: Formula;
  from: Origin;
}
export interface Var {
  name: string;
  sort: string;
  /** For the name of a bound variable that came with a case: the case of an induction, or one without a hypothesis. Only messages use it. */
  binder?: "induction" | "case";
}
/** What is known and what is wanted. The variables stand for things about which nothing else is known. */
export interface ProofState {
  vars: Var[];
  givens: Given[];
  goal: Formula;
  /** Names of givens that were there earlier in the proof and are gone. They are not given to anything else. */
  used?: readonly string[];
  /** Names of variables that were there earlier and are gone, such as one that turned out to be 0. A case split does not call a new thing so. */
  past?: readonly string[];
}

/** Names chosen beforehand for what one case brings in: its new variables and its new givens, in order. */
interface Pins {
  vars: (string | null)[];
  givens: (string | null)[];
  all: ReadonlySet<string>;
}

/** The text a student or an author gives a move. Everything is optional, because a proof is checked while it is being written. */
export type MoveArgs = Readonly<Record<string, unknown>>;

/** One way on from a move: what is left to prove. */
export interface Subgoal {
  state: ProofState;
  /** For one case of several: its short name (a rule, a constructor, "first part"), unique among its siblings. */
  key?: string;
  /** What the case is about whatever its variables are called: the name of a rule or of a constructor. */
  about?: string;
  /** The sentence that opens this case in a written proof. */
  lead?: string;
}
export interface Applied {
  subgoals: Subgoal[];
  /** The move in one or more sentences of a written proof. */
  say: string;
}

export type ProblemKind = "incomplete" | "wrong";
export class MoveError extends Error {
  constructor(
    public kind: ProblemKind,
    public condition: string,
    message: string,
  ) {
    super(message);
  }
}
/** The move cannot be made like this. */
export const wrong = (condition: string, message: string): never => {
  throw new MoveError("wrong", condition, message);
};
/** Something has not been filled in yet. */
export const missing = (message: string): never => {
  throw new MoveError("incomplete", "incomplete", message);
};

/** The most parts that a thing and a statement may have when they are typed in. What a proof makes of them may be larger. */
const MAX_TYPED = { thing: 150, statement: 400 };
export const MAX_STATEMENT = 3000;
/** Whether something typed in is larger than can be worked with quickly. A written-out number counts as one part. */
export const tooLargeToType = (e: Formula | Tm, kind: keyof typeof MAX_TYPED): boolean => parts(e, MAX_TYPED[kind]) > MAX_TYPED[kind];
export const TYPED_TOO_LARGE = (kind: keyof typeof MAX_TYPED): string => `What you typed is too large to work with here: a ${kind} may have at most ${MAX_TYPED[kind]} parts, counting every variable, every constant and every sign that joins things. Try a smaller one.`;
const MAX_GIVENS = 200;
const TOO_LARGE = "The statements have grown too large to work with here. Go back a step and choose a smaller instance.";

/** Everything a move can ask for: the state it starts from, the theory, the facts that may be cited, and what was filled in. */
export class Work {
  readonly names: Set<string>;
  /** See `pinned` in moves.ts. */
  pins: Pins | null = null;
  /**
   * Set when the proof of another case is gone through again here. The names
   * in it were chosen for that case, which may have had other things to name,
   * so one that does not fit gives way to an automatic one. The numbers say how
   * many of the names of each case were names of variables there.
   */
  replay: readonly number[] | null = null;
  constructor(
    readonly theory: Theory,
    readonly lemmas: ReadonlyMap<string, Fact>,
    readonly state: ProofState,
    readonly args: MoveArgs,
    /** The moves that may be used here, so that advice names no other; null for all. */
    readonly allowed: ReadonlySet<string> | null = null,
  ) {
    this.names = new Set(state.vars.map((x) => x.name));
  }

  // ---- showing

  show = (f: Formula): string => `\`${clip(showStatement(this.theory, f))}\``;
  term = (t: Tm): string => `\`${clip(printTerm(this.theory, t))}\``;

  // ---- what was filled in

  text(field: string): string | null {
    const x = Object.hasOwn(this.args, field) ? this.args[field] : undefined;
    return typeof x === "string" && x.trim() !== "" ? x.trim() : null;
  }
  /** A list, given as an array or as one text with commas. Blank entries are null. */
  list(field: string): (string | null)[] {
    const x = Object.hasOwn(this.args, field) ? this.args[field] : undefined;
    return entries(Array.isArray(x) ? x.slice(0, 100) : typeof x === "string" ? x : []);
  }
  /** The names chosen for each of several cases: an array with one text for each case, or one text with `;` between the cases. */
  caseNames(): (string | null)[][] {
    const x = Object.hasOwn(this.args, "names") ? this.args.names : undefined;
    const cases: unknown[] = Array.isArray(x) ? x.slice(0, 100) : typeof x === "string" ? x.split(";") : [];
    return cases.map((c) => entries(Array.isArray(c) ? c.slice(0, 100) : typeof c === "string" ? c : []));
  }
  flag(field: string): boolean {
    return Object.hasOwn(this.args, field) && this.args[field] === true;
  }

  // ---- reading

  scope(extra: [string, string][] = []): Scope {
    const sorts = new Map([...this.state.vars.map((x): [string, string] => [x.name, x.sort]), ...extra]);
    return { sortOf: (n) => sorts.get(n), names: [...sorts.keys()] };
  }
  private read<T>(r: ParseResult<T>, text: string): T {
    return r.ok ? r.value : wrong("unreadable", `\`${clip(text, 60)}\` cannot be read. ${r.message}${/[.!?]$/.test(r.message) ? "" : "."}`);
  }
  readTerm(text: string, sort: string, extra?: [string, string][]): Tm {
    const t = this.read(parseTerm(this.theory, text, sort, this.scope(extra)), text);
    return tooLargeToType(t, "thing") ? wrong("too-large", TYPED_TOO_LARGE("thing")) : t;
  }
  readStatement(text: string): Formula {
    const f = this.read(parseStatement(this.theory, text, this.scope()), text);
    return tooLargeToType(f, "statement") ? wrong("too-large", TYPED_TOO_LARGE("statement")) : f;
  }

  // ---- what is known

  /** The given (or citable fact) of this name. */
  known(name: string | null, ask = "Choose which fact to use."): Given & { cited: boolean } {
    if (name === null) return missing(ask);
    const g = this.state.givens.find((g) => g.name === name);
    if (g) return { ...g, cited: false };
    const l = this.lemmas.get(name);
    if (l) return { name, statement: l.statement, from: "derived", cited: true };
    return wrong("unknown-given", `Nothing called \`${clip(name, 40)}\` is known at this point. ${this.state.givens.length ? `What you know here is ${this.state.givens.map((g) => `\`${g.name}\``).join(", ")}.` : "You know nothing here yet."}`);
  }
  given(field = "given", ask?: string): Given {
    const g = this.known(this.text(field), ask);
    return g.cited ? wrong("not-a-given", `\`${g.name}\` is a fact proved earlier. Cite it first, and then work with what it gives you.`) : g;
  }
  sortOf(name: string): string | undefined {
    return this.state.vars.find((x) => x.name === name)?.sort;
  }

  // ---- names

  /** The name typed (or pinned) for a new variable, checked, or a fresh one like `base`. One chosen here also keeps away from `avoid`. */
  newVar(typed: string | null | undefined, base: string, taken: ReadonlySet<string> = this.names, avoid?: ReadonlySet<string>): string {
    typed ??= this.pins?.vars.shift();
    if (this.replay && typed != null && taken.has(typed)) typed = null;
    if (typed == null) {
      const has = (n: string) => taken.has(n) || !!avoid?.has(n) || !!this.pins?.all.has(n);
      // x, y and z are easier to tell apart than x and x'.
      const other = [...this.theory.sorts.values()].find((s) => s.names?.includes(baseName(base)))?.names!.find((n) => !has(n));
      return has(base) && other ? other : freshName(badName(this.theory, base) ? "x" : base, { has });
    }
    const problem = badName(this.theory, typed);
    if (problem) wrong("bad-name", problem);
    if (taken.has(typed)) wrong("not-fresh", `\`${typed}\` is already in use here, and something is already known about it. An arbitrary thing needs a new name, such as \`${freshName(typed, taken)}\`.`);
    return typed;
  }

  /** The state with changes made to it. */
  state_(change: Partial<ProofState>): ProofState {
    return checkSize({ ...this.state, ...change });
  }
  /**
   * Adds what is newly known, naming what has no name yet. Nothing is added
   * twice: what was known already is in `added` under its old name, but not in `fresh`.
   */
  adding(state: ProofState, facts: { name?: string | null; base?: string; statement: Formula; from: Origin }[]): { state: ProofState; added: Given[]; fresh: Given[] } {
    const givens = [...state.givens];
    const added: Given[] = [];
    const fresh: Given[] = [];
    for (const f of facts) {
      const twin = f.name == null ? givens.find((g) => same(g.statement, f.statement)) : undefined;
      if (twin) {
        added.push(twin);
        continue;
      }
      // A name keeps its meaning all the way down: one that was given earlier is not given again, even if what it named is gone.
      const now = (n: string) => givens.some((g) => g.name === n) || this.lemmas.has(n);
      const earlier = (n: string) => this.state.givens.some((g) => g.name === n) || !!this.state.used?.includes(n);
      let typed = f.name ?? this.pins?.givens.shift();
      if (this.replay && typed != null && (now(typed) || earlier(typed))) typed = null;
      if (typed != null) {
        const bad = badGivenName(typed);
        if (bad) wrong("bad-name", bad);
        if (now(typed)) wrong("name-in-use", `The name \`${typed}\` is already used for something you know. Choose another.`);
        if (earlier(typed)) wrong("name-in-use", `The name \`${typed}\` stood for something else earlier in this proof. Choose another, so that it is clear which one is meant.`);
      }
      const g: Given = { name: typed ?? freshName(f.base ?? "h1", { has: (n) => now(n) || earlier(n) || !!this.pins?.all.has(n) }), statement: f.statement, from: f.from };
      givens.push(g);
      added.push(g);
      fresh.push(g);
    }
    return { state: checkSize({ ...state, givens }), added, fresh };
  }
  /** Names and shows new givens in a sentence: "h1: `…` and h2: `…`". */
  describe(gs: Given[]): string {
    const items = gs.map((g) => `${g.name}: ${this.show(g.statement)}`);
    return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  }
}

/** Why something known may not have this name, or null if it may. */
function badGivenName(name: string): string | null {
  if (name === "goal" || name === "everywhere") return `\`${name}\` has a meaning of its own here. Choose another name.`;
  return /^[A-Za-z][A-Za-z0-9_' -]{0,23}$/.test(name) ? null : `\`${clip(name, 40)}\` cannot be used as a name. Use a letter, and then letters or digits.`;
}

/** The entries of a list, or of one text with commas. A blank or `_` is null. */
const entries = (x: unknown[] | string): (string | null)[] =>
  (typeof x === "string" ? (x.trim() === "" ? [] : splitTop(x)) : x).map((s) => (typeof s === "string" && s.trim() !== "" && s.trim() !== "_" ? s.trim() : null));

/** Splits at commas that are not inside parentheses or braces. */
export function splitTop(text: string): string[] {
  const out = [""];
  let level = 0;
  for (const ch of text.slice(0, 10_000)) {
    if (ch === "(" || ch === "{") level++;
    if (ch === ")" || ch === "}") level--;
    if (ch === "," && level <= 0) out.push("");
    else out[out.length - 1] += ch;
  }
  return out;
}

/** How many parts something has, a number counted as one; no more than just above `limit` is counted. */
function parts(e: Formula | Tm, limit: number): number {
  let n = 0;
  const todo: (Formula | Tm)[] = [e];
  for (let x = todo.pop(); x !== undefined && n <= limit; x = todo.pop()) {
    n++;
    if (x.tag === "fn" || x.tag === "atom") todo.push(...(x.tag === "fn" ? [peel(x).base] : [x]).flatMap((y) => ("args" in y ? y.args : [])));
    else if ("body" in x) todo.push(x.body);
    else if ("left" in x) todo.push(x.left, x.right);
  }
  return n;
}

export function checkSize(s: ProofState): ProofState {
  if (s.givens.length > MAX_GIVENS || largerThan(s.goal, MAX_STATEMENT) || s.givens.some((g) => largerThan(g.statement, MAX_STATEMENT))) wrong("too-large", TOO_LARGE);
  return s;
}

/** The state with things put in for variables; `drop` removes the variables that are gone. */
export function substState(s: ProofState, by: Subst): ProofState {
  return {
    ...s,
    vars: s.vars.filter((x) => !by.has(x.name)),
    givens: s.givens.map((g) => ({ ...g, statement: substAll(by, g.statement) })),
    goal: substAll(by, s.goal),
  };
}

/** `x ≠ y` read as `y ≠ x`, which says the same. */
export const otherWay = (f: Formula): Formula | null => (f.tag === "not" && f.body.tag === "eq" ? not({ ...f.body, left: f.body.right, right: f.body.left }) : null);
/** Whether a statement says that a thing differs from itself, which nothing does. */
export const differsFromItself = (f: Formula): boolean => f.tag === "not" && f.body.tag === "eq" && same(f.body.left, f.body.right);

/**
 * Why nothing is left to show, if that can be read off at once: the goal is a
 * given, a given is impossible (⊥, or `x ≠ x`), or the goal says that a thing
 * equals itself.
 */
export function finished(s: ProofState): string | null {
  const g = s.givens.find((g) => alphaEq(g.statement, falsum)) ?? s.givens.find((g) => same(g.statement, s.goal));
  if (g) return g.statement.tag === "false" && s.goal.tag !== "false" ? `This is impossible, by ${g.name}, so there is nothing left to show here.` : `This is exactly ${g.name}.`;
  if (s.goal.tag === "eq" && same(s.goal.left, s.goal.right)) return "Both sides are the same.";
  const odd = s.givens.find((g) => differsFromItself(g.statement));
  return odd ? `${odd.name} says that something differs from itself. That is impossible, so there is nothing left to show here.` : null;
}
