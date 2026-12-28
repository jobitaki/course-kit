// Untyped arithmetic expressions (textbook, chapter 3).
//
// Larger calculi contain these constructs too. `ArithNode<T>` is one arithmetic
// construct whose subterms belong to a host term type T, and the helpers that
// take a `T extends Tagged` work for any host, so the logic for these
// constructs is written once (see also syntax.ts, eval.ts and rules.ts).
import { HOLE, type Tagged } from "../derivation";

export interface ConstNode {
  tag: "true" | "false" | "zero";
}
export interface UnaryNode<T> {
  tag: "succ" | "pred" | "iszero";
  t: T;
}
export interface IfNode<T> {
  tag: "if";
  guard: T;
  thn: T;
  els: T;
}
/** One arithmetic construct with subterms of the host type T. */
export type ArithNode<T> = ConstNode | UnaryNode<T> | IfNode<T>;

/** A host term seen as an arithmetic construct, or as something else. */
export type InHost<T> = ArithNode<T> | { tag: "(other)" };
/** Every host term type includes the arithmetic constructs over itself; these two casts say so. */
export const asArith = <T extends Tagged>(t: T): InHost<T> => t as unknown as InHost<T>;
export const up = <T>(n: ArithNode<T>): T => n as unknown as T;

const ARITH_TAGS: ReadonlySet<string> = new Set(["true", "false", "zero", "succ", "pred", "iszero", "if"]);

/** The immediate subterms of an arithmetic construct, left to right. */
export function arithChildren<T>(n: ArithNode<T>): T[] {
  if (n.tag === "if") return [n.guard, n.thn, n.els];
  return n.tag === "succ" || n.tag === "pred" || n.tag === "iszero" ? [n.t] : [];
}

/** The same construct with new subterms (as many as `arithChildren` gave). */
export function arithRebuild<T>(n: ArithNode<T>, kids: T[]): ArithNode<T> {
  if (n.tag === "if") return { tag: "if", guard: kids[0]!, thn: kids[1]!, els: kids[2]! };
  return n.tag === "succ" || n.tag === "pred" || n.tag === "iszero" ? { tag: n.tag, t: kids[0]! } : n;
}

export type Term =
  | { tag: "true" }
  | { tag: "false" }
  | { tag: "zero" }
  | { tag: "succ"; t: Term }
  | { tag: "pred"; t: Term }
  | { tag: "iszero"; t: Term }
  | { tag: "if"; guard: Term; thn: Term; els: Term };

export const tru: Term = { tag: "true" };
export const fls: Term = { tag: "false" };
export const zero: Term = { tag: "zero" };
export const succ = (t: Term): Term => ({ tag: "succ", t });
export const pred = (t: Term): Term => ({ tag: "pred", t });
export const iszero = (t: Term): Term => ({ tag: "iszero", t });
export const ite = (guard: Term, thn: Term, els: Term): Term => ({ tag: "if", guard, thn, els });

export function termEq(a: Term, b: Term): boolean {
  if (a.tag !== b.tag) return false;
  switch (a.tag) {
    case "true":
    case "false":
    case "zero":
      return true;
    case "succ":
    case "pred":
    case "iszero":
      return termEq(a.t, (b as typeof a).t);
    case "if": {
      const o = b as typeof a;
      return termEq(a.guard, o.guard) && termEq(a.thn, o.thn) && termEq(a.els, o.els);
    }
  }
}

/** Number of constructors, the measure that shrinks on every evaluation step. */
export function size(t: Term): number {
  // A loop, so no term is too deep for it.
  let n = 0;
  const todo: Term[] = [t];
  while (todo.length) {
    n++;
    for (const k of arithChildren(todo.pop()!)) todo.push(k);
  }
  return n;
}

/** nv ::= 0 | succ nv. (False, not an error, for something that is not a term.) */
export function isNumeric<T extends Tagged>(t: T): boolean {
  let a = asArith(t) as InHost<T> | null | undefined;
  while (a && a.tag === "succ") a = asArith(a.t) as InHost<T> | null | undefined;
  return !!a && a.tag === "zero";
}

/** v ::= true | false | nv. (False, not an error, for something that is not a term.) */
export function isValue(t: Term): boolean {
  return !!t && (t.tag === "true" || t.tag === "false" || isNumeric(t));
}

/** The term with every missing or malformed part replaced by `HOLE`, for printing a half-built term. */
export function repair(t: unknown): Term {
  const x = t as Term | null | undefined;
  if (!x || typeof x !== "object" || !ARITH_TAGS.has(x.tag)) return HOLE as Term;
  return arithRebuild(x, arithChildren(x).map(repair)) as Term;
}

/** How many constructs are nested inside one another at the deepest point. A loop, so no term is too deep for it. */
export function depth(t: Term): number {
  let max = 0;
  const todo: [Term, number][] = [[t, 1]];
  while (todo.length) {
    const [x, d] = todo.pop()!;
    if (d > max) max = d;
    for (const k of arithChildren(x)) todo.push([k, d + 1]);
  }
  return max;
}

/** Whether a value really is a term: every construct known and every part present. Never throws. */
export function wellFormed(t: unknown): t is Term {
  const todo: unknown[] = [t];
  while (todo.length) {
    const x = todo.pop() as Term | null | undefined;
    if (!x || typeof x !== "object" || !ARITH_TAGS.has(x.tag)) return false;
    todo.push(...arithChildren(x));
  }
  return true;
}
