// Statements of first-order logic over named sorts, and the operations on them.
//
// A statement talks about things (`Tm`): variables, and function symbols
// applied to things. Which symbols exist is up to a theory (theory.ts). Terms
// of the arithmetic language are things too: `succ t` is the function symbol
// "succ" applied to the variable t.
import { binding, type Part, type Syntax } from "../binding";

export type Tm = { tag: "var"; name: string } | { tag: "fn"; name: string; args: Tm[] };

/** One shape for each of several tags, so that a tag picks out its own case. */
type Each<Tag extends string, Shape> = { [K in Tag]: { tag: K } & Shape }[Tag];
export type Quantified = Each<"all" | "ex", { v: string; sort: string; body: Formula }>;

export type Formula =
  | { tag: "atom"; pred: string; args: Tm[] }
  | { tag: "eq"; sort: string; left: Tm; right: Tm }
  /** The statement that is never true; a contradiction. */
  | { tag: "false" }
  | { tag: "not"; body: Formula }
  | Each<"and" | "or" | "imp" | "iff", { left: Formula; right: Formula }>
  | Quantified;

export type Expr = Tm | Formula;

export const v = (name: string): Tm => ({ tag: "var", name });
export const atom = (pred: string, ...args: Tm[]): Formula => ({ tag: "atom", pred, args });
export const eq = (sort: string, left: Tm, right: Tm): Formula => ({ tag: "eq", sort, left, right });
export const falsum: Formula = { tag: "false" };
export const not = (body: Formula): Formula => ({ tag: "not", body });
export const and = (left: Formula, right: Formula): Formula => ({ tag: "and", left, right });
export const or = (left: Formula, right: Formula): Formula => ({ tag: "or", left, right });
export const imp = (left: Formula, right: Formula): Formula => ({ tag: "imp", left, right });
export const iff = (left: Formula, right: Formula): Formula => ({ tag: "iff", left, right });
export const all = (name: string, sort: string, body: Formula): Formula => ({ tag: "all", v: name, sort, body });
export const ex = (name: string, sort: string, body: Formula): Formula => ({ tag: "ex", v: name, sort, body });

// ---- Natural numbers ---------------------------------------------------------
// Every theory has the sort Nat with constructors "0" and "+1" (the next
// number). `n + 1` IS that constructor applied to n: a sum whose right part is a written-out number is always
// kept in that form, so that the number after n has one way of being written.

export const NAT = "Nat";
/** The constructor that gives the next number. Written `n + 1`, never by this name. */
export const NEXT = "+1";
const ZERO: Tm = { tag: "fn", name: "0", args: [] };

export function numeral(n: number, base: Tm = ZERO): Tm {
  let t = base;
  for (let i = 0; i < n; i++) t = { tag: "fn", name: NEXT, args: [t] };
  return t;
}

/** `t` seen as a number k added to a base that is not itself a successor. */
export function peel(t: Tm): { base: Tm; k: number } {
  let k = 0;
  while (t.tag === "fn" && t.name === NEXT) {
    t = t.args[0]!;
    k++;
  }
  return { base: t, k };
}

/** The number a written-out number stands for, else null. */
export function numeralValue(t: Tm): number | null {
  const { base, k } = peel(t);
  return base.tag === "fn" && base.name === "0" ? k : null;
}

/** A function symbol applied to things, in the standard form described above. */
export function fn(name: string, ...args: Tm[]): Tm {
  if (name === "+" && args.length === 2) {
    const k = numeralValue(args[1]!);
    if (k !== null && k > 0 && numeralValue(args[0]!) === null) return numeral(k, args[0]);
  }
  return { tag: "fn", name, args };
}

// ---- Variables ---------------------------------------------------------------

const SYNTAX: Syntax<Expr> = {
  name: (e) => (e.tag === "var" ? e.name : null),
  variable: v,
  parts(e): Part<Expr>[] {
    switch (e.tag) {
      case "fn":
      case "atom":
        return e.args.map((term) => ({ term }));
      case "eq":
      case "and":
      case "or":
      case "imp":
      case "iff":
        return [{ term: e.left }, { term: e.right }];
      case "not":
        return [{ term: e.body }];
      case "all":
      case "ex":
        return [{ term: e.body, binds: e.v }];
      default:
        return [];
    }
  },
  build(e, parts) {
    const t = (i: number) => parts[i]!.term as Tm;
    const f = (i: number) => parts[i]!.term as Formula;
    switch (e.tag) {
      case "fn":
        return fn(e.name, ...parts.map((p) => p.term as Tm));
      case "atom":
        return { ...e, args: parts.map((p) => p.term as Tm) };
      case "eq":
        return { ...e, left: t(0), right: t(1) };
      case "and":
      case "or":
      case "imp":
      case "iff":
        return { ...e, left: f(0), right: f(1) };
      case "not":
        return { ...e, body: f(0) };
      case "all":
      case "ex":
        return { ...e, v: parts[0]!.binds!, body: f(0) };
      default:
        return e;
    }
  },
  same(a, b) {
    if (a.tag !== b.tag) return false;
    if (a.tag === "fn") return a.name === (b as typeof a).name;
    if (a.tag === "atom") return a.pred === (b as typeof a).pred;
    if (a.tag === "eq" || a.tag === "all" || a.tag === "ex") return a.sort === (b as typeof a).sort;
    return true;
  },
};
const B = binding(SYNTAX);

export const freeVars = (e: Expr): Set<string> => B.freeVars(e);
export const depth = (e: Expr): number => B.depth(e);
/** Equality up to the names of bound variables. */
export const alphaEq = (a: Expr, b: Expr): boolean => B.alphaEq(a, b);
/** Exact equality, bound names included. */
export const exactEq = (a: Expr, b: Expr): boolean => B.termEq(a, b);

/** Whether `e` has more than `limit` parts. Looks at no more than that many, however large `e` is. */
export function largerThan(e: Expr, limit: number): boolean {
  let n = 0;
  const todo: Expr[] = [e];
  while (todo.length) {
    if (++n > limit) return true;
    for (const p of SYNTAX.parts(todo.pop()!)) todo.push(p.term);
  }
  return false;
}

/** Substitution for one variable. A bound variable that would capture something is renamed first. */
export const subst = <E extends Expr>(name: string, by: Tm, e: E): E => B.subst(name, by, e) as E;

export type Subst = ReadonlyMap<string, Tm>;

/**
 * Substitution for several variables at the same time: what is put in is not
 * itself substituted into. Goes through names that no source text can contain.
 */
export function substAll<E extends Expr>(s: Subst, e: E): E {
  const free = freeVars(e);
  const used = [...s].filter(([name, by]) => free.has(name) && !(by.tag === "var" && by.name === name));
  if (used.length === 0) return e;
  if (used.length === 1) return subst(used[0]![0], used[0]![1], e);
  let out: Expr = e;
  used.forEach(([name], i) => (out = B.subst(name, v(`#${i}`), out)));
  used.forEach(([, by], i) => (out = B.subst(`#${i}`, by, out)));
  return out as E;
}

/** Rebuilds an expression bottom-up, changing things (`Tm`) and atoms on the way. */
export function mapExpr(e: Expr, change: (e: Expr) => Expr): Expr {
  const parts = SYNTAX.parts(e);
  return change(parts.length ? SYNTAX.build(e, parts.map((p) => ({ ...p, term: mapExpr(p.term, change) }))) : e);
}

/** Adds up sums of two written-out numbers, which substitution may or may not have done on the way. */
const addUp = <E extends Expr>(e: E): E =>
  mapExpr(e, (x) => {
    if (x.tag !== "fn" || x.name !== "+" || x.args.length !== 2) return x;
    const [a, b] = [numeralValue(x.args[0]!), numeralValue(x.args[1]!)];
    return a !== null && b !== null ? numeral(a + b) : x;
  }) as E;

/** Whether two statements (or things) say the same: equal up to bound names and up to sums of written-out numbers. */
export const same = (a: Expr, b: Expr): boolean => alphaEq(a, b) || alphaEq(addUp(a), addUp(b));

/**
 * Replaces every occurrence of the thing `from` by `to`. An occurrence that
 * involves a variable bound around it is a different thing and is left alone;
 * a bound variable that would capture part of `to` is renamed.
 */
export function replaceAll<E extends Expr>(e: E, from: Tm, to: Tm): { result: E; count: number } {
  const fvFrom = freeVars(from);
  const fvTo = freeVars(to);
  let count = 0;
  const go = (e: Expr): Expr => {
    if ((e.tag === "var" || e.tag === "fn") && alphaEq(e, from)) {
      count++;
      return to;
    }
    if (e.tag === "all" || e.tag === "ex") {
      if (fvFrom.has(e.v)) return e;
      if (!fvTo.has(e.v)) return { ...e, body: go(e.body) as Formula };
      const name = freshName(e.v, new Set([...fvTo, ...fvFrom, ...freeVars(e.body)]));
      return { ...e, v: name, body: go(subst(e.v, v(name), e.body)) as Formula };
    }
    const parts = SYNTAX.parts(e);
    return parts.length ? SYNTAX.build(e, parts.map((p) => ({ term: go(p.term) }))) : e;
  };
  return { result: go(e) as E, count };
}

/** The names of the function symbols and predicates used somewhere in a statement; `=Sort` for an equality. */
export function symbolsIn(e: Expr, out = new Set<string>()): Set<string> {
  if (e.tag === "fn") out.add(e.name);
  else if (e.tag === "atom") out.add(e.pred);
  else if (e.tag === "eq") out.add(`=${e.sort}`);
  for (const p of SYNTAX.parts(e)) symbolsIn(p.term, out);
  return out;
}

/** Every name bound somewhere in a statement. */
export function boundNames(e: Expr, out = new Set<string>()): Set<string> {
  for (const p of SYNTAX.parts(e)) {
    if (p.binds !== undefined) out.add(p.binds);
    boundNames(p.term, out);
  }
  return out;
}

/** `base` if it is free, else the next one like it: t1 gives t2, t3 and so on; x gives x', x''. */
export function freshName(base: string, taken: { has(name: string): boolean }): string {
  if (!taken.has(base)) return base;
  const m = /^(.*?)([0-9]+)$/.exec(base);
  if (m) {
    for (let i = Number(m[2]) + 1; ; i++) if (!taken.has(m[1]! + i)) return m[1]! + i;
  }
  let name = base;
  while (taken.has(name)) name += "'";
  return name;
}

/** The immediate parts of a chain of one connective: `A ∧ (B ∧ C)` and `(A ∧ B) ∧ C` both give A, B, C. */
export function flatten(tag: "and" | "or", f: Formula): Formula[] {
  return f.tag === tag ? [...flatten(tag, f.left), ...flatten(tag, f.right)] : [f];
}
