// The pure untyped lambda calculus (textbook, chapter 5), with named variables.
import { binding } from "../binding";
import { HOLE, HOLE_TEXT, type Tagged } from "../derivation";

export type Term =
  | { tag: "var"; name: string }
  | { tag: "abs"; param: string; body: Term }
  | { tag: "app"; fn: Term; arg: Term };

export const v = (name: string): Term => ({ tag: "var", name });
export const lam = (param: string, body: Term): Term => ({ tag: "abs", param, body });
export const app = (fn: Term, arg: Term): Term => ({ tag: "app", fn, arg });

/**
 * A term of any calculus that includes variables, functions and applications,
 * seen as one of those three or as something else. A host's function may carry
 * more (a type for its variable); the shared logic does not look at it.
 */
export type InHost<T> =
  | { tag: "var"; name: string }
  | { tag: "abs"; param: string; body: T }
  | { tag: "app"; fn: T; arg: T }
  | { tag: "(other)" };
export const asLambda = <T extends Tagged>(t: T): InHost<T> => t as unknown as InHost<T>;

// Variables and binding are handled by the code every calculus shares.
const B = binding<Term>({
  name: (t) => (t.tag === "var" ? t.name : null),
  variable: v,
  parts: (t) => (t.tag === "abs" ? [{ term: t.body, binds: t.param }] : t.tag === "app" ? [{ term: t.fn }, { term: t.arg }] : []),
  build: (t, p) => (t.tag === "abs" ? lam(p[0]!.binds!, p[0]!.term) : t.tag === "app" ? app(p[0]!.term, p[1]!.term) : t),
  same: (a, b) => a.tag === b.tag,
});

/** Exact structural equality: bound names must match too. */
export const termEq: (a: Term, b: Term) => boolean = B.termEq;

/** Equality up to renaming of bound variables (§5.3: terms are identified up to this). */
export const alphaEq: (a: Term, b: Term, ea?: string[], eb?: string[]) => boolean = B.alphaEq;

export const freeVars: (t: Term, bound?: string[], out?: Set<string>) => Set<string> = B.freeVars;

export const isClosed = (t: Term): boolean => freeVars(t).size === 0;

/** v ::= λx.t. (False, not an error, for something that is not a term.) */
export const isValue = (t: Term): boolean => !!t && t.tag === "abs";

/** The term with every missing or malformed part replaced by `HOLE` (a missing name by `?`), for printing a half-built term. */
export function repair(t: unknown): Term {
  const x = t as Term | null | undefined;
  const name = (n: unknown) => (typeof n === "string" ? n : HOLE_TEXT);
  if (!x || typeof x !== "object") return HOLE as Term;
  if (x.tag === "var") return v(name(x.name));
  if (x.tag === "abs") return lam(name(x.param), repair(x.body));
  if (x.tag === "app") return app(repair(x.fn), repair(x.arg));
  return HOLE as Term;
}

export const size: (t: Term) => number = B.size;

/** How many constructs are nested inside one another at the deepest point. */
export const depth: (t: Term) => number = B.depth;

/** Whether a value really is a term: every construct known and every part present. Never throws. */
export function wellFormed(t: unknown): t is Term {
  const todo: unknown[] = [t];
  while (todo.length) {
    const x = todo.pop() as Term | null | undefined;
    if (!x || typeof x !== "object") return false;
    if (x.tag === "var") {
      if (typeof x.name !== "string") return false;
    } else if (x.tag === "abs") {
      if (typeof x.param !== "string") return false;
      todo.push(x.body);
    } else if (x.tag === "app") todo.push(x.fn, x.arg);
    else return false;
  }
  return true;
}

/**
 * Capture-avoiding substitution [x ↦ s]t (§5.3). A binder that would capture a
 * free variable of s is renamed first by adding primes.
 */
export const subst: (x: string, s: Term, t: Term) => Term = B.subst;
