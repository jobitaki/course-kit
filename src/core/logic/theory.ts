// A theory says what a statement may talk about: the sorts of things, the
// function symbols, the predicates and relations, and what is known about each
// of them. It is plain data, so a lesson can add its own.
//
// Everything written as a string here is in the same notation a student types.
// The meaning of a theory is its standard model: a sort with constructors
// holds exactly the things its constructors build (and different constructions
// are different things), and a relation given by rules holds exactly when the
// rules derive it. The checker's induction, inversion and "different shapes"
// moves are sound for that reading and no other.
import type { ParseResult } from "../lexer";
import { atom, exactEq, fn, freeVars, NAT, NEXT, not, same, substAll, symbolsIn, v, type Formula, type Tm } from "./ast";
import { baseName, parseStatement, type Scope } from "./parse";
import type { Value } from "./model";
import type { Notation } from "./notation";
import { constructorClash, solve } from "./unify";

export interface FnSpec {
  name: string;
  args?: string[];
  notation?: Notation;
  /** One plain sentence for the reader. */
  summary?: string;
  /** For a constructor: the names its parts get in a proof by cases, one per argument. */
  parts?: string[];
  /**
   * For a constructor such as `λx:T. t`: the places of the name it binds and of
   * the part in which it does. Two things that differ only in that name are
   * one and the same thing, so nothing here takes the name or the body for a
   * part that the thing has.
   */
  binds?: { name: number; body: number };
}
/**
 * An equation that holds only under conditions: equalities, relations and their opposites, about variables of its left
 * side. Where two such equations can be about the same thing, a condition of one must be the plain opposite of a
 * condition of the other (`y = x` and `y ≠ x`), or the function could have two values.
 */
export interface ConditionalSpec {
  equation: string;
  when: string[];
}
export interface FunctionSpec extends FnSpec {
  result: string;
  /** Defining equations, `size(succ t) = size(t) + 1`. Each must be oriented from the thing defined to what it stands for. */
  equations?: (string | ConditionalSpec)[];
  /** Computes the function on values, where equations alone cannot (sets). Used only to look for counterexamples and in tests. */
  compute?(...args: Value[]): Value | undefined;
  /**
   * What a rule concludes with this function may stand in the goal worked out: a rule for `… ⟶ st(b ◁ x)` then also shows
   * `… ⟶ st(1 :: ∅)`, for an empty `b` and 1 for `x`. For functions that build the next state of a system.
   */
  byValue?: true;
}
export interface SortSpec {
  name: string;
  /** "term" and "terms", as in "for every term" and "for all terms". */
  one: string;
  many: string;
  /** Left out for a sort about which nothing is known. */
  constructors?: FnSpec[];
  /** Says that the things of this sort are the finite sets of things of another sort. Used to look for counterexamples. */
  setsOf?: string;
  /** For names, of which there is no end and about which nothing else is known: a few of them, for trying things out. Only such a sort can name bound variables. */
  names?: string[];
  /** Lets numerals be read as things of this sort: the constructor for zero and the one for "the next". */
  numerals?: { zero: string; succ: string };
}
export interface PredicateSpec {
  name: string;
  args?: string[];
  notation?: Notation;
  /** `{0} steps to {1}`. */
  english?: string;
  /** The opposite: `{0} does not step to {1}`. */
  negated?: string;
  summary?: string;
  decide?(...args: Value[]): boolean | undefined;
  /**
   * For a relation that follows the steps of a system: "is reachable", with rules that go from one reachable state to the
   * next, or `s ⟶* w`, with rules that take one step from s and go on. The states can then be looked for step by step from
   * the start. Used only to look for counterexamples. See `runsForward` for the shape its rules must have.
   */
  runs?: boolean;
  /** The places in which an induction on a derivation may have a particular thing, such as the empty context, and keeps it. */
  fixed?: number[];
}
export interface LogicRuleSpec {
  name: string;
  premises?: string[];
  conclusion: string;
  summary?: string;
  section?: string;
  tex?: string;
  /** For a rule picker, like `Rule.feature` and `Rule.kind` in derivation.ts. */
  feature?: string;
  kind?: string;
}
/** A predicate (or equality at a sort) spelled out: `A ⊆ B` means `∀x : Thing. x ∈ A ⇒ x ∈ B`. */
export interface DefSpec {
  name: string;
  statement: string;
  means: string;
  summary?: string;
}
/** Something true that is used without proof. Say why it may be, in `summary`. */
export interface FactSpec {
  name: string;
  statement: string;
  summary?: string;
}

export interface TheorySpec {
  id: string;
  title: string;
  /** Start from another theory and add to it. */
  extends?: Theory;
  sorts?: SortSpec[];
  functions?: FunctionSpec[];
  predicates?: PredicateSpec[];
  /**
   * The sort of each variable used in rules, equations, definitions and rule
   * premises, by its name without digits and primes: `{ t: "Term" }` covers t,
   * t1 and t1'.
   */
  metavariables?: Record<string, string>;
  rules?: LogicRuleSpec[];
  defs?: DefSpec[];
  facts?: FactSpec[];
  /**
   * With things that bind names: the rules, functions and predicates whose
   * patterns take such a thing apart (`Γ ⊢ λx:T1. t2 : T1→T2`), and which say
   * the same whatever the bound variable is called. That is the author's word,
   * and inversion rests on it; tests/logicLambda.test.ts tries each of them.
   * It is given for what this theory declares itself and is never taken from
   * the one it extends. A theory that adds rules or definitions on which an
   * inherited promise rests must repeat that promise.
   */
  anyName?: string[];
  /**
   * How it is said that a name `new` has nothing to do with another thing, by
   * the sort of that thing. In an induction the name of a bound variable may be
   * taken to be new to everything that is fixed; see `newNames` in moves.ts.
   * So each statement must be one that nearly every name satisfies: `y ≠ x`, or
   * that y is not in some finite set of names, `y ∉ FV(t)`.
   */
  newNames?: { new: string; to: Record<string, string> };
}

export interface Fn extends FnSpec {
  args: string[];
  result: string;
  notation: Notation;
  constructor_: boolean;
  equations: { left: Tm; right: Tm; when?: Formula[] }[];
  compute?(...args: Value[]): Value | undefined;
  byValue?: true;
}
export interface Pred extends PredicateSpec {
  args: string[];
  notation: Notation;
  /** Names of the rules that define it; empty for a predicate about which only its definitions (or nothing) are known. */
  rules: string[];
}
export interface Sort {
  name: string;
  one: string;
  many: string;
  constructors: Fn[] | null;
  setsOf?: string;
  names?: string[];
  numerals?: { zero: string; succ: string };
}
export interface LogicRule {
  name: string;
  /** The variables of the rule and their sorts. */
  vars: [string, string][];
  premises: Formula[];
  conclusion: Extract<Formula, { tag: "atom" }>;
  /** The variables that stand for the name of a bound variable in the conclusion. */
  binders: string[];
  summary: string;
  section: string;
  tex: string;
  feature: string;
  kind: string;
}
export interface Def {
  name: string;
  /** The predicate it spells out, or `=Sort`. */
  about: string;
  left: Extract<Formula, { tag: "atom" | "eq" }>;
  right: Formula;
  summary: string;
}
export interface Fact {
  name: string;
  statement: Formula;
  summary: string;
}

export interface Theory {
  id: string;
  title: string;
  sorts: ReadonlyMap<string, Sort>;
  fns: ReadonlyMap<string, Fn>;
  preds: ReadonlyMap<string, Pred>;
  rules: ReadonlyMap<string, LogicRule>;
  defs: readonly Def[];
  facts: ReadonlyMap<string, Fact>;
  metavariables: Readonly<Record<string, string>>;
  anyName: ReadonlySet<string>;
  /** By sort: a statement about the variables `fresh` and `other`. */
  newNames: ReadonlyMap<string, { fresh: string; other: string; statement: Formula }>;
}

const NAT_SORT: SortSpec = {
  name: NAT,
  one: "number",
  many: "numbers",
  constructors: [
    { name: "0", notation: { kind: "constant", symbols: ["0"] }, summary: "Zero is a number." },
    { name: NEXT, args: [NAT], notation: { kind: "next" }, parts: ["n"], summary: "If n is a number, so is n + 1." },
  ],
};
const num = (x: Value | undefined): number => (typeof x === "number" ? x : 0);
const NUMBERS: Omit<TheorySpec, "id" | "title"> = {
  sorts: [NAT_SORT],
  metavariables: { n: NAT, m: NAT, k: NAT },
  functions: [
    { name: "+", args: [NAT, NAT], result: NAT, notation: { kind: "infix", symbols: ["+"], prec: 1 }, equations: ["n + 0 = n", "n + (m + 1) = (n + m) + 1"], compute: (a, b) => num(a) + num(b) },
    { name: "*", args: [NAT, NAT], result: NAT, notation: { kind: "infix", symbols: ["·", "*"], prec: 2 }, equations: ["n * 0 = 0", "n * (m + 1) = n * m + n"], compute: (a, b) => num(a) * num(b) },
    { name: "max", args: [NAT, NAT], result: NAT, equations: ["max(0, n) = n", "max(n + 1, 0) = n + 1", "max(n + 1, m + 1) = max(n, m) + 1"], summary: "The larger of two numbers.", compute: (a, b) => Math.max(num(a), num(b)) },
  ],
  predicates: [
    { name: "≤", args: [NAT, NAT], notation: { kind: "infix", symbols: ["≤", "<="] }, english: "{0} is at most {1}", negated: "{0} is not at most {1}", decide: (a, b) => num(a) <= num(b) },
    { name: "<", args: [NAT, NAT], notation: { kind: "infix", symbols: ["<"] }, english: "{0} is less than {1}", negated: "{0} is not less than {1}", decide: (a, b) => num(a) < num(b) },
  ],
  defs: [
    { name: "at most", statement: "n ≤ m", means: "∃k : Nat. n + k = m", summary: "n is at most m when adding some number to n gives m." },
    { name: "less than", statement: "n < m", means: "n + 1 ≤ m", summary: "n is less than m when even n + 1 is at most m." },
  ],
};

export class TheoryError extends Error {}

const BUILT = ["sorts", "fns", "preds", "rules", "defs", "facts", "metavariables", "anyName", "newNames"] as const satisfies readonly (keyof Theory)[];
type Missing = Exclude<keyof Theory, "id" | "title" | (typeof BUILT)[number]>;

/**
 * A theory that is built the first time something of it is looked at. The course has some thirty of them, and reading them all
 * takes about a third of a second on a tablet, while a page needs one or two. A mistake in the description shows at that time;
 * the tests look at every theory there is.
 */
export function lazyTheory(spec: TheorySpec): Theory {
  const theory = { id: spec.id, title: spec.title };
  const build = (): Theory => {
    const built = createTheory(spec);
    for (const k of BUILT) Object.defineProperty(theory, k, { value: built[k], enumerable: true, configurable: true });
    return built;
  };
  for (const k of BUILT) Object.defineProperty(theory, k, { get: () => build()[k], enumerable: true, configurable: true });
  const whole: [Missing] extends [never] ? typeof theory : never = theory;
  return whole as Theory;
}
/** Whether a theory has been built yet. For tests. */
export const isBuilt = (t: Theory): boolean => !Object.getOwnPropertyDescriptor(t, "sorts")?.get;

/**
 * Builds a theory from its description. A mistake in a description is a
 * mistake of the author, so this throws a `TheoryError` that names it; it
 * runs when the page loads and in tests, never on something a student typed.
 */
export function createTheory(spec: TheorySpec): Theory {
  const base = spec.extends;
  const sorts = new Map(base?.sorts);
  const fns = new Map(base?.fns);
  const preds = new Map(base?.preds);
  const rules = new Map(base?.rules);
  const defs: Def[] = [...(base?.defs ?? [])];
  const facts = new Map(base?.facts);
  const metavariables: Record<string, string> = { ...base?.metavariables };
  const anyName = new Set(base?.anyName);
  const promised = new Set(spec.anyName);
  /** The promises that something in this theory needed. */
  const needed = new Set<string>();
  const newNames = new Map(base?.newNames);
  const theory: Theory = { id: spec.id, title: spec.title, sorts, fns, preds, rules, defs, facts, metavariables, anyName, newNames };
  const bad = (message: string): never => {
    throw new TheoryError(`Theory ${spec.id}: ${message}`);
  };
  const names = new Set<string>([...fns.keys(), ...preds.keys(), ...rules.keys()]);
  const claim = (name: string) => {
    if (names.has(name)) bad(`the name ${name} is used twice.`);
    names.add(name);
  };

  const add = (part: Omit<TheorySpec, "id" | "title">) => {
    for (const s of part.sorts ?? []) {
      if (sorts.has(s.name)) bad(`the sort ${s.name} is declared twice.`);
      const constructors = s.constructors?.map((c): Fn => {
        claim(c.name);
        const f: Fn = { ...c, args: c.args ?? [], result: s.name, notation: c.notation ?? { kind: "call" }, constructor_: true, equations: [] };
        fns.set(c.name, f);
        return f;
      });
      if (constructors && s.names) bad(`${s.name} has both names and constructors. Names have no parts, and there is no end of them.`);
      sorts.set(s.name, { name: s.name, one: s.one, many: s.many, constructors: constructors ?? null, ...(s.setsOf ? { setsOf: s.setsOf } : {}), ...(s.names ? { names: s.names } : {}), ...(s.numerals ? { numerals: s.numerals } : {}) });
    }
    const knownSort = (name: string, where: string) => sorts.has(name) || bad(`${where} mentions the unknown sort ${name}.`);
    for (const s of part.sorts ?? [])
      for (const c of sorts.get(s.name)!.constructors ?? []) {
        c.args.forEach((a) => knownSort(a, c.name));
        if (!c.binds) continue;
        // `λx:T. t` may be written with another name only because there is always one more.
        const named = c.args[c.binds.name];
        if (named === undefined || c.args[c.binds.body] === undefined || c.binds.name === c.binds.body) return bad(`${c.name} binds a name, but does not have the places it says.`);
        if (!sorts.get(named)!.names) bad(`${c.name} binds a ${named}, but that is not a sort with \`names\`. There must be no end of names for bound variables.`);
      }
    // Every sort must have something in it: what can be built from the sorts that have something already.
    const filled = new Set([...sorts.values()].filter((s) => !s.constructors).map((s) => s.name));
    for (let before = -1; before < filled.size; ) {
      before = filled.size;
      for (const s of sorts.values()) if (s.constructors?.some((c) => c.args.every((a) => filled.has(a)))) filled.add(s.name);
    }
    for (const s of part.sorts ?? []) if (!filled.has(s.name)) bad(`no constructor of ${s.name} can come first, so nothing would be of that sort.`);
    for (const [name, sort] of Object.entries(part.metavariables ?? {})) {
      knownSort(sort, `the variable ${name}`);
      metavariables[name] = sort;
    }
    for (const { equations: _, ...f } of part.functions ?? []) {
      claim(f.name);
      [...(f.args ?? []), f.result].forEach((a) => knownSort(a, f.name));
      fns.set(f.name, { ...f, args: f.args ?? [], notation: f.notation ?? { kind: "call" }, constructor_: false, equations: [] });
    }
    for (const p of part.predicates ?? []) {
      claim(p.name);
      (p.args ?? []).forEach((a) => knownSort(a, p.name));
      preds.set(p.name, { ...p, args: p.args ?? [], notation: p.notation ?? { kind: "call" }, rules: [] });
    }

    // From here on the declarations are statements, read with the theory as it stands.
    const read = <T>(r: ParseResult<T>, text: string): T => (r.ok ? r.value : bad(`cannot read "${text}": ${r.message}`));
    const scope: Scope = { sortOf: (name) => metavariables[baseName(name)] };
    const statement = (text: string) => read(parseStatement(theory, text, scope), text);
    const linear = (e: Tm | Formula, text: string) => {
      const seen = new Set<string>();
      const visit = (t: Tm) => {
        if (t.tag === "fn") return t.args.forEach(visit);
        if (seen.has(t.name)) bad(`"${text}" uses ${t.name} twice on its left side.`);
        seen.add(t.name);
      };
      if (e.tag === "var" || e.tag === "fn") visit(e);
      else if (e.tag === "eq") [e.left, e.right].forEach(visit);
      else if (e.tag === "atom") e.args.forEach(visit);
      return seen;
    };
    const closed = (e: Tm | Formula, by: Set<string>, text: string) => {
      for (const x of freeVars(e)) if (!by.has(x)) bad(`"${text}" mentions ${x} on its right side only.`);
    };

    // Where shapes tell things apart, a function or predicate is explained by the shape of what it is about: each left side
    // is a pattern of variables and constructors, and no two of them speak about the same thing. `f(n + m) = n` would give
    // f(0 + 1) and f(1 + 0) different values. Things without constructors (sets) have no shape; there the author must say
    // with `compute` or `decide` what is meant, and tests compare that with the equations.
    const shapeless = (sort: string, computed: unknown) => !!computed && !sorts.get(sort)!.constructors;
    const patterns = (args: Tm[], of: string[], computed: unknown, text: string) => {
      const visit = (t: Tm): void => {
        if (t.tag === "var") return;
        if (!fns.get(t.name)!.constructor_) bad(`the left side of "${text}" uses ${t.name}, which is not a constructor. Use only variables and constructors there.`);
        t.args.forEach(visit);
      };
      args.forEach((a, i) => shapeless(of[i]!, computed) || visit(a));
    };

    // A pattern that takes a thing with a bound variable apart gives that variable a name, though the thing has no name of its own for it.
    const bindersIn = (args: Tm[]): string[] =>
      args.flatMap((t): string[] => {
        if (t.tag === "var") return [];
        const at = fns.get(t.name)?.binds;
        const x = at && t.args[at.name]!;
        return [...(x?.tag === "var" ? [x.name] : []), ...bindersIn(t.args)];
      });
    // Only what this theory itself promises counts: a promise for something else of the same name says nothing here.
    const sameForAnyName = (name: string, args: Tm[]) => {
      if (!bindersIn(args).length) return;
      needed.add(name);
      if (!promised.has(name)) bad(`${name} is about a thing with a bound variable. If it says the same whatever that variable is called, list it in \`anyName\`; if not, it has no meaning.`);
    };

    // An equation set defines a function when no two equations speak about the same thing, every call the
    // function makes to itself is on a smaller thing, and it uses nothing defined after it.
    const order = [...fns.keys()];
    const wellDefined = (f: Fn) => {
      const calls: boolean[][] = [];
      // Arguments without constructors (sets) cannot be told apart by shape; `compute` then says what the function is.
      const shapes = !f.args.some((a) => shapeless(a, f.compute));
      f.equations.forEach((e, i) => {
        const left = (e.left as Extract<Tm, { tag: "fn" }>).args;
        const visit = (t: Tm) => {
          if (t.tag !== "fn") return;
          if (t.name === f.name) calls.push(left.map((l, j) => strictlyInside(t.args[j]!, l)));
          else if (order.indexOf(t.name) > order.indexOf(f.name)) bad(`${f.name} uses ${t.name}, which is declared after it.`);
          t.args.forEach(visit);
        };
        visit(e.right);
        e.when?.forEach((f) => thingsIn(f).forEach(visit));
        for (const o of shapes || e.when ? f.equations.slice(0, i) : []) if (!constructorClash(theory, e.left, o.left) && !exclusive(theory, e, o)) bad(`two equations of ${f.name} speak about the same thing.${e.when && o.when ? " One of them must have a condition that is the opposite of a condition of the other, such as `y = x` and `y ≠ x`." : ""}`);
      });
      if (calls.length && !f.args.some((_, j) => calls.every((c) => c[j]))) bad(`${f.name} calls itself on something that is not smaller.`);
    };
    for (const f of part.functions ?? []) {
      const target = fns.get(f.name)!;
      for (const given of f.equations ?? []) {
        const { equation: text, when } = typeof given === "string" ? { equation: given, when: undefined } : given;
        const e = statement(text);
        if (e.tag !== "eq" || e.left.tag !== "fn" || e.left.name !== f.name) return bad(`"${text}" does not define ${f.name}.`);
        const known = linear(e.left, text);
        closed(e.right, known, text);
        patterns(e.left.args, target.args, target.compute, text);
        sameForAnyName(f.name, e.left.args);
        const conditions = when?.map((c) => {
          const read = statement(c);
          closed(read, known, c);
          return read;
        });
        target.equations.push({ left: e.left, right: e.right, ...(conditions ? { when: conditions } : {}) });
      }
      wellDefined(target);
    }
    for (const r of part.rules ?? []) {
      if (rules.has(r.name)) bad(`the rule ${r.name} is declared twice.`);
      claim(r.name);
      const conclusion = statement(r.conclusion);
      if (conclusion.tag !== "atom") return bad(`the rule ${r.name} must conclude a relation.`);
      const premises = (r.premises ?? []).map(statement);
      sameForAnyName(r.name, conclusion.args);
      const vars = new Set([conclusion, ...premises].flatMap((x) => [...freeVars(x)]));
      rules.set(r.name, {
        name: r.name,
        vars: [...vars].map((x): [string, string] => [x, scope.sortOf(x)!]),
        premises,
        conclusion,
        binders: bindersIn(conclusion.args),
        summary: r.summary ?? "",
        section: r.section ?? "",
        tex: r.tex ?? "",
        feature: r.feature ?? "core",
        kind: r.kind ?? (premises.length ? "inference" : "axiom"),
      });
      inheritedStays(conclusion.pred, `the rule ${r.name}`);
      promiseStays(conclusion.pred, `the rule ${r.name}`);
      preds.get(conclusion.pred)!.rules.push(r.name);
    }
    for (const d of part.defs ?? []) {
      const left = statement(d.statement);
      if (left.tag !== "atom" && left.tag !== "eq") return bad(`the definition ${d.name} must be about a predicate or an equality.`);
      const right = statement(d.means);
      closed(right, linear(left, d.statement), d.means);
      if (left.tag === "atom") {
        const p = preds.get(left.pred)!;
        patterns(left.args, p.args, p.decide, d.statement);
        sameForAnyName(left.pred, left.args);
        // An inherited fact was true of the predicate as it was.
        inheritedStays(left.pred, `the definition ${d.name}`);
        promiseStays(left.pred, `the definition ${d.name}`);
      } else {
        if (sorts.get(left.sort)!.constructors) bad(`the definition ${d.name} says when two things of ${left.sort} are equal, but their constructors settle that already.`);
        if (left.left.tag !== "var" || left.right.tag !== "var") bad(`the definition ${d.name} must be about any two things of ${left.sort}.`);
        inheritedStays(`=${left.sort}`, `the definition ${d.name}`);
        promiseStays(`=${left.sort}`, `the definition ${d.name}`);
      }
      defs.push({ name: d.name, about: left.tag === "eq" ? `=${left.sort}` : left.pred, left, right, summary: d.summary ?? "" });
    }
    for (const f of part.facts ?? []) {
      if (facts.has(f.name)) bad(`the fact ${f.name} is declared twice.`);
      const s = statement(f.statement);
      if (freeVars(s).size) bad(`the fact ${f.name} has a variable that is not introduced.`);
      facts.set(f.name, { name: f.name, statement: s, summary: f.summary ?? "" });
    }
    for (const [sort, text] of Object.entries(part.newNames?.to ?? {})) {
      const s = statement(text);
      const fresh = part.newNames!.new;
      const others = [...freeVars(s)].filter((x) => x !== fresh);
      if (!freeVars(s).has(fresh) || others.length !== 1 || scope.sortOf(others[0]!) !== sort) return bad(`"${text}" does not say of ${fresh} that it is new to one thing of the sort ${sort}.`);
      const named = scope.sortOf(fresh)!;
      if (!sorts.get(named)!.names) return bad(`${fresh} is a ${named}, but that is not a sort with \`names\`. There must be no end of names for one of them to be new.`);
      if (!saysNew(theory, s, fresh, named)) return bad(`"${text}" is not something that nearly every name ${fresh} satisfies. Say that ${fresh} differs from a name (\`y ≠ x\`), or that it is not in a finite set of names (\`y ∉ FV(t)\`).`);
      newNames.set(sort, { fresh, other: others[0]!, statement: s });
    }
  };

  // A new rule makes a relation hold more often, and a definition settles what was open. A fact that the theory took over
  // from its base may then be false: "nothing steps to 0" stays true only as long as no rule for steps is added.
  const settled = new Map<string, string>();
  for (const f of base?.facts.values() ?? []) for (const x of restsOn(base!, symbolsIn(f.statement))) if (!settled.has(x)) settled.set(x, f.name);
  const inheritedStays = (about: string, what: string) => {
    if (settled.has(about)) bad(`${what} would change what ${about.replace(/^=/, "= on ")} means, and the inherited fact ${settled.get(about)} depends on that. Start from a theory without that fact.`);
  };

  // The same for what was promised about the names of bound variables. That T-Abs says the same for every name is true
  // because no rule for types looks at more of a context than the binding that counts. One more rule may change that.
  const promises = new Map<string, Set<string>>();
  for (const name of base?.anyName ?? []) {
    const rule = base!.rules.get(name);
    const from: (Formula | Tm)[] = [...(base!.fns.get(name)?.equations ?? []).flatMap((e) => [e.right, ...(e.when ?? [])]), ...base!.defs.filter((d) => d.about === name).map((d) => d.right)];
    if (rule) {
      // Only what is said of the name or of the body can change with the name.
      const inside = new Set(underBinders(base!, rule.conclusion.args).flatMap((t) => [...freeVars(t)]));
      from.push(...[...rule.premises, ...rule.conclusion.args].filter((e) => [...freeVars(e)].some((x) => inside.has(x))));
    }
    promises.set(name, restsOn(base!, new Set(from.flatMap((e) => [...symbolsIn(e)]))));
  }
  const promiseStays = (about: string, what: string) => {
    for (const [name, on] of promises) {
      if (!on.has(about)) continue;
      needed.add(name);
      if (!promised.has(name)) bad(`${what} changes what ${about.replace(/^=/, "= on ")} means, and the promise that ${name} says the same whatever the bound variable is called rests on that. If it still does, list ${name} in \`anyName\` again.`);
    }
  };

  // `preds` holds shared objects of the base theory: copy those this theory may add rules to.
  for (const [name, p] of preds) preds.set(name, { ...p, rules: [...p.rules] });
  spec.anyName?.forEach((x) => anyName.add(x));
  if (!base) add(NUMBERS);
  add(spec);
  for (const x of promised) if (!needed.has(x)) bad(`\`anyName\` lists ${x}, but nothing here that is called so takes a thing with a bound variable apart.`);

  // The conditions of an equation must have an answer before the function has. `f(x) = 1` when P(x) and `f(x) = 0` when not,
  // with P(x) defined as f(x) = 0, would make 0 = 1. What f gives for smaller things may be used, as on a right side.
  for (const f of fns.values()) {
    const from = new Set(f.equations.flatMap((e) => (e.when ?? []).flatMap((c) => [...symbolsIn(c)])).filter((x) => x !== f.name));
    if (restsOn(theory, from).has(f.name)) bad(`the conditions in the equations of ${f.name} rest on ${f.name} itself.`);
  }

  // What makes "exactly what the rules derive" meaningful: a rule may only ask
  // for relations to hold, never for one not to, and a relation has either
  // rules or definitions.
  for (const r of rules.values()) {
    for (const p of r.premises) {
      // That two names differ is settled before any rule is used, so it may be asked for as well.
      const apart = p.tag === "not" && p.body.tag === "eq" && !!sorts.get(p.body.sort)!.names;
      if (p.tag !== "atom" && p.tag !== "eq" && !apart) bad(`the rule ${r.name} has a premise that is not a plain relation or equality.`);
      if (p.tag === "eq" && defs.some((d) => d.about === `=${p.sort}`) && restsOn(theory, new Set([`=${p.sort}`])).has(r.conclusion.pred)) bad(`the rule ${r.name} asks for two things of ${p.sort} to be equal, and what that means rests on ${r.conclusion.pred} itself.`);
      if (p.tag === "atom" && preds.get(p.pred)!.rules.length === 0 && defs.some((d) => d.about === p.pred) && !["≤", "<"].includes(p.pred)) bad(`the rule ${r.name} uses ${p.pred}, which is spelled out by a definition.`);
    }
  }
  // A search follows the steps and would have to agree with what is computed. Nothing makes sure that it does.
  for (const p of preds.values()) if (p.runs && p.decide) bad(`${p.name} has both \`runs\` and \`decide\`. Leave one of them out.`);
  for (const p of preds.values()) if (p.runs && !runsForward(p, [...rules.values()])) bad(`${p.name} is marked with \`runs\`, but its rules do not go from state to state. See \`runs\` for what they have to look like.`);
  // A definition may only use what was there before it, so that spelling out always ends.
  const mentions = (e: Formula, out: string[] = []): string[] => {
    if (e.tag === "atom") out.push(e.pred);
    else if (e.tag === "eq") out.push(`=${e.sort}`);
    else if (e.tag === "not" || e.tag === "all" || e.tag === "ex") mentions(e.body, out);
    else if (e.tag !== "false") {
      mentions(e.left, out);
      mentions(e.right, out);
    }
    return out;
  };
  defs.forEach((d, i) => {
    if (d.left.tag === "atom" && preds.get(d.left.pred)!.rules.length) bad(`${d.left.pred} has both rules and a definition.`);
    for (const m of mentions(d.right)) {
      const later = defs.slice(i).some((o) => o.about === m);
      const recursive = m === d.about && d.left.tag === "atom" && d.left.args.some((a) => a.tag === "fn");
      if (later && !recursive) bad(`the definition ${d.name} uses ${m}, which is defined by it or after it.`);
    }
    // Two definitions of one predicate must be about things of different shapes. Predicates with `decide` over things
    // without shapes (being in a union, being in the empty set) are the exception, as for functions above.
    const p = d.left.tag === "atom" ? preds.get(d.left.pred) : undefined;
    const told = !!p?.decide && p.args.some((a) => !sorts.get(a)!.constructors);
    for (const o of defs.slice(0, i))
      if (o.about === d.about && (told ? exactEq(o.left, d.left) : d.left.tag === "eq" || !constructorClash(theory, asThing(o.left as Call), asThing(d.left)))) bad(`the definitions ${o.name} and ${d.name} speak about the same thing.`);
  });
  // A definition may mention its own predicate only for something smaller, in the same place each time.
  for (const p of preds.values()) {
    const calls = defs.flatMap((d) => (d.left.tag === "atom" && d.left.pred === p.name ? selfCalls(d.left, d.right) : []));
    if (calls.length && !p.args.some((_, j) => calls.every((c) => c[j]))) bad(`the definition of ${p.name} uses ${p.name} itself for something that is not smaller.`);
  }
  return theory;
}

/**
 * Whether the rules of a relation can be followed from state to state. No rule
 * asks for the relation twice. With one place, that is all. With two, a rule
 * that asks for it (`r ⟶* w`) has the same plain variable in the second place
 * of its conclusion (`s ⟶* w`), and nothing else in the rule is about it.
 */
function runsForward(p: Pred, rules: readonly LogicRule[]): boolean {
  const own = rules.filter((r) => r.conclusion.pred === p.name);
  if (!own.length || p.args.length < 1 || p.args.length > 2) return false;
  return own.every((r) => {
    const again = r.premises.filter((x): x is Call => x.tag === "atom" && x.pred === p.name);
    if (!again.length) return true;
    if (again.length > 1) return false;
    if (p.args.length === 1) return true;
    const [[from, to], [next, end]] = [r.conclusion.args, again[0]!.args] as [Tm[], Tm[]] as [[Tm, Tm], [Tm, Tm]];
    return to.tag === "var" && end.tag === "var" && to.name === end.name && ![from, next, ...r.premises.filter((x) => x !== again[0])].some((e) => freeVars(e).has(to.name));
  });
}

/** Every symbol that the meaning of these rests on, through rules, definitions and equations. They are among them. */
function restsOn(theory: Theory, from: ReadonlySet<string>): Set<string> {
  const seen = new Set<string>();
  const todo = [...from];
  for (let x = todo.pop(); x !== undefined; x = todo.pop()) {
    if (seen.has(x)) continue;
    seen.add(x);
    const about: (Formula | Tm)[] = [
      ...(theory.preds.get(x)?.rules ?? []).flatMap((r) => [...theory.rules.get(r)!.premises, ...theory.rules.get(r)!.conclusion.args]),
      ...theory.defs.filter((d) => d.about === x).map((d) => d.right),
      ...(theory.fns.get(x)?.equations ?? []).flatMap((e) => [e.right, ...(e.when ?? [])]),
    ];
    for (const e of about) todo.push(...symbolsIn(e));
  }
  return seen;
}

/** Whether two equations can never both hold of one thing, because a condition of one denies a condition of the other. */
function exclusive(theory: Theory, a: Fn["equations"][number], b: Fn["equations"][number]): boolean {
  const apart = <E extends Formula | Tm>(e: E, mark: string): E => substAll(new Map([...freeVars(e)].map((x): [string, Tm] => [x, v(x + mark)])), e);
  // Where both are about `λy:T. t`, one name can be taken for both: that is what `anyName` promises of the function.
  const args = (t: Tm, mark: string) => (t.tag === "fn" ? t.args.map((x) => apart(x, mark)) : []);
  const to = args(b.left, "#b");
  const s = solve(theory, args(a.left, "#a").map((x, i): [Tm, Tm] => [x, to[i]!]), () => 1, () => true);
  if (!s.ok) return true;
  const turned = (f: Formula): Formula => (f.tag === "eq" ? { ...f, left: f.right, right: f.left } : f.tag === "not" ? not(turned(f.body)) : f);
  const denies = (f: Formula, g: Formula) => same(f, not(g)) || same(turned(f), not(g));
  const [cs, ds] = [(a.when ?? []).map((c) => substAll(s.subst, apart(c, "#a"))), (b.when ?? []).map((c) => substAll(s.subst, apart(c, "#b")))];
  return cs.some((c) => ds.some((d) => denies(c, d) || denies(d, c)));
}

/** The names and the bodies of the functions `λx:T. t` in a pattern. */
function underBinders(theory: Theory, args: readonly Tm[]): Tm[] {
  return args.flatMap((t): Tm[] => {
    if (t.tag === "var") return [];
    const at = theory.fns.get(t.name)?.binds;
    return [...(at ? [t.args[at.name]!, t.args[at.body]!] : []), ...underBinders(theory, t.args)];
  });
}

/**
 * Whether a statement is true of every name `fresh` but finitely many,
 * whatever else it is about: it differs from one name, or it is not in a set
 * of names. That the relation is "being in a set" is tried on small sets.
 */
function saysNew(theory: Theory, f: Formula, fresh: string, sort: string): boolean {
  if (f.tag !== "not") return false;
  const isFresh = (t: Tm) => t.tag === "var" && t.name === fresh;
  if (f.body.tag === "eq") return f.body.sort === sort && f.body.left.tag === "var" && f.body.right.tag === "var" && isFresh(f.body.left) !== isFresh(f.body.right);
  if (f.body.tag !== "atom" || f.body.args.length !== 2) return false;
  const [x, set] = f.body.args as [Tm, Tm];
  const p = theory.preds.get(f.body.pred)!;
  if (!isFresh(x) || freeVars(set).has(fresh) || theory.sorts.get(p.args[1]!)?.setsOf !== sort) return false;
  const isIn = (y: string, ...ys: string[]) => p.decide?.(y, { set: ys });
  return isIn("x") === false && isIn("x", "x") === true && isIn("x", "y") === false && isIn("x", "x", "y") === true;
}

/** A relation between things seen as one thing, to compare shapes. */
const asThing = (a: Call): Tm => ({ tag: "fn", name: a.pred, args: a.args });
type Call = Extract<Formula, { tag: "atom" }>;
/** For each place where a definition uses its own predicate: which of the arguments are proper parts of the ones defined. */
function selfCalls(left: Call, right: Formula, bound: readonly string[] = []): boolean[][] {
  switch (right.tag) {
    case "atom":
      // A name bound on the way is not the variable of the left side, even if it is spelled the same.
      return right.pred === left.pred ? [left.args.map((l, j) => strictlyInside(right.args[j]!, l) && ![...freeVars(right.args[j]!)].some((x) => bound.includes(x)))] : [];
    case "eq":
    case "false":
      return [];
    case "not":
      return selfCalls(left, right.body, bound);
    case "all":
    case "ex":
      return selfCalls(left, right.body, [...bound, right.v]);
    default:
      return [...selfCalls(left, right.left, bound), ...selfCalls(left, right.right, bound)];
  }
}

/** The outermost things a statement speaks about. */
function thingsIn(f: Formula): Tm[] {
  if (f.tag === "atom") return f.args;
  if (f.tag === "eq") return [f.left, f.right];
  if (f.tag === "false") return [];
  return "body" in f ? thingsIn(f.body) : [...thingsIn(f.left), ...thingsIn(f.right)];
}

/** Whether `t` is a proper part of `whole`. */
function strictlyInside(t: Tm, whole: Tm): boolean {
  return whole.tag === "fn" && whole.args.some((a) => exactEq(a, t) || strictlyInside(t, a));
}

/** The general form `c(t1, …)` of what a constructor builds, over the given names. */
export const built = (c: Fn, names: string[]): Tm => fn(c.name, ...names.map(v));
export const general = (p: Pred, names: string[]): Formula => atom(p.name, ...names.map(v));
