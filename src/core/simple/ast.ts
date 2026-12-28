// The terms of `simple`: the simply typed lambda calculus (textbook, chapter 9)
// over Booleans and numbers, with the extensions of chapter 11 (unit,
// sequencing, ascription, let, pairs, sums, fix) and the references of
// chapter 13. A function names the type of its argument: `λx:Nat. succ x`.
import { isNumeric, type ConstNode, type IfNode, type UnaryNode } from "../arith/ast";
import { binding } from "../binding";
import { HOLE, HOLE_TEXT } from "../derivation";
import { typeEq, wellFormedType, type Type } from "./types";

export type Term =
  | ConstNode
  | UnaryNode<Term>
  | IfNode<Term>
  | { tag: "var"; name: string }
  | { tag: "abs"; param: string; type: Type; body: Term }
  | { tag: "app"; fn: Term; arg: Term }
  /** `unit`, the one value of type Unit. */
  | { tag: "unit" }
  /** `first; second`: run `first` for its effect, then `second`. */
  | { tag: "seq"; first: Term; second: Term }
  /** `t as T`: t, with the claim that its type is T. */
  | { tag: "ascribe"; t: Term; type: Type }
  /** `let name = bound in body`. */
  | { tag: "let"; name: string; bound: Term; body: Term }
  /** `{first, second}`. */
  | { tag: "pair"; first: Term; second: Term }
  /** `t.1` or `t.2`. */
  | { tag: "proj"; t: Term; index: 1 | 2 }
  /** `inl t as T`, where T is the whole sum type `T1+T2`. */
  | { tag: "inl"; t: Term; type: Type }
  | { tag: "inr"; t: Term; type: Type }
  /** `case scrut of inl lname ⇒ lbody | inr rname ⇒ rbody`. */
  | { tag: "case"; scrut: Term; lname: string; lbody: Term; rname: string; rbody: Term }
  | { tag: "fix"; t: Term }
  /** `ref t`: a new reference cell holding t. */
  | { tag: "ref"; t: Term }
  /** `!t`: the present content of a cell. */
  | { tag: "deref"; t: Term }
  /** `target := value`. */
  | { tag: "assign"; target: Term; value: Term }
  /** A store location, such as `l0`. Appears only while a program runs. */
  | { tag: "loc"; name: string };

export const tru: Term = { tag: "true" };
export const fls: Term = { tag: "false" };
export const zero: Term = { tag: "zero" };
export const succ = (t: Term): Term => ({ tag: "succ", t });
export const pred = (t: Term): Term => ({ tag: "pred", t });
export const iszero = (t: Term): Term => ({ tag: "iszero", t });
export const ite = (guard: Term, thn: Term, els: Term): Term => ({ tag: "if", guard, thn, els });
export const v = (name: string): Term => ({ tag: "var", name });
export const lam = (param: string, type: Type, body: Term): Term => ({ tag: "abs", param, type, body });
export const app = (fn: Term, arg: Term): Term => ({ tag: "app", fn, arg });
export const unit: Term = { tag: "unit" };
export const seq = (first: Term, second: Term): Term => ({ tag: "seq", first, second });
export const ascribe = (t: Term, type: Type): Term => ({ tag: "ascribe", t, type });
export const letIn = (name: string, bound: Term, body: Term): Term => ({ tag: "let", name, bound, body });
export const pair = (first: Term, second: Term): Term => ({ tag: "pair", first, second });
export const proj = (t: Term, index: 1 | 2): Term => ({ tag: "proj", t, index });
export const inl = (t: Term, type: Type): Term => ({ tag: "inl", t, type });
export const inr = (t: Term, type: Type): Term => ({ tag: "inr", t, type });
export const caseOf = (scrut: Term, lname: string, lbody: Term, rname: string, rbody: Term): Term => ({ tag: "case", scrut, lname, lbody, rname, rbody });
export const fix = (t: Term): Term => ({ tag: "fix", t });
export const ref = (t: Term): Term => ({ tag: "ref", t });
export const deref = (t: Term): Term => ({ tag: "deref", t });
export const assign = (target: Term, value: Term): Term => ({ tag: "assign", target, value });
export const loc = (name: string): Term => ({ tag: "loc", name });

/**
 * What each construct is made of. `parts` lists the fields that hold subterms,
 * left to right, each with the field that names the variable it binds there,
 * if any. `types` lists fields holding a type, `data` any other fields. A new
 * construct only needs a line here for everything about variables, equality,
 * size and well-formedness to work for it.
 */
interface Shape {
  parts: readonly (readonly [field: string, binder?: string])[];
  types?: readonly string[];
  data?: readonly string[];
}
const one: Shape = { parts: [["t"]] };
const none: Shape = { parts: [] };
const SHAPES: Readonly<Record<Term["tag"], Shape>> = {
  true: none,
  false: none,
  zero: none,
  succ: one,
  pred: one,
  iszero: one,
  if: { parts: [["guard"], ["thn"], ["els"]] },
  var: { parts: [], data: ["name"] },
  abs: { parts: [["body", "param"]], types: ["type"] },
  app: { parts: [["fn"], ["arg"]] },
  unit: none,
  seq: { parts: [["first"], ["second"]] },
  ascribe: { parts: [["t"]], types: ["type"] },
  let: { parts: [["bound"], ["body", "name"]] },
  pair: { parts: [["first"], ["second"]] },
  proj: { parts: [["t"]], data: ["index"] },
  inl: { parts: [["t"]], types: ["type"] },
  inr: { parts: [["t"]], types: ["type"] },
  case: { parts: [["scrut"], ["lbody", "lname"], ["rbody", "rname"]] },
  fix: one,
  ref: one,
  deref: one,
  assign: { parts: [["target"], ["value"]] },
  loc: { parts: [], data: ["name"] },
};
type Fields = Record<string, unknown>;
const fields = (t: Term): Fields => t as unknown as Fields;
const shapeOf = (t: Term): Shape => SHAPES[t.tag];

/** The immediate subterms of a term, left to right. */
export const children = (t: Term): Term[] => shapeOf(t).parts.map(([f]) => fields(t)[f] as Term);

/** The same construct with new subterms (as many as `children` gave). */
export function withChildren(t: Term, kids: readonly Term[]): Term {
  const copy = { ...fields(t) };
  shapeOf(t).parts.forEach(([f], i) => (copy[f] = kids[i]));
  return copy as unknown as Term;
}

// Everything about variables follows from the description above.
const B = binding<Term>({
  name: (t) => (t.tag === "var" ? t.name : null),
  variable: v,
  parts: (t) => shapeOf(t).parts.map(([f, binder]) => (binder ? { term: fields(t)[f] as Term, binds: fields(t)[binder] as string } : { term: fields(t)[f] as Term })),
  build(t, parts) {
    const copy = { ...fields(t) };
    shapeOf(t).parts.forEach(([f, binder], i) => {
      copy[f] = parts[i]!.term;
      if (binder) copy[binder] = parts[i]!.binds;
    });
    return copy as unknown as Term;
  },
  same(a, b) {
    if (a.tag !== b.tag) return false;
    const s = shapeOf(a);
    return (
      (s.types ?? []).every((f) => typeEq(fields(a)[f] as Type, fields(b)[f] as Type)) && (s.data ?? []).every((f) => fields(a)[f] === fields(b)[f])
    );
  },
});

/** Exact equality: the names of bound variables must match too. */
export const termEq: (a: Term, b: Term) => boolean = B.termEq;

/**
 * Equality up to renaming of bound variables: `λx:Nat. x` and `λy:Nat. y` are
 * the same function. The type written on a variable is not a name and must match.
 */
export const alphaEq: (a: Term, b: Term) => boolean = (a, b) => B.alphaEq(a, b);

/** The variables a term uses without introducing them itself. */
export const freeVars: (t: Term) => Set<string> = (t) => B.freeVars(t);
export const isClosed = (t: Term): boolean => freeVars(t).size === 0;

/** Number of constructors. */
export const size: (t: Term) => number = B.size;
/** How many constructs are nested inside one another at the deepest point. */
export const depth: (t: Term) => number = B.depth;

/**
 * [x ↦ s]t: t with s in place of every free x. A bound variable of t that
 * would capture a free variable of s is renamed first by adding primes.
 */
export const subst: (x: string, s: Term, t: Term) => Term = B.subst;

export { isNumeric };

/**
 * Values, the finished answers:
 *   v ::= true | false | nv | λx:T. t | unit | {v, v} | inl v as T | inr v as T | l
 * (A loop rather than a recursion, so that no term is too deep for it.)
 */
export function isValue(t: Term): boolean {
  const todo = [t];
  while (todo.length) {
    const x = todo.pop()!;
    // Something that is not a term is not a value (and not an error).
    if (!x || typeof x !== "object") return false;
    switch (x.tag) {
      case "abs":
      case "true":
      case "false":
      case "unit":
      case "loc":
        break;
      case "pair":
        todo.push(x.first, x.second);
        break;
      case "inl":
      case "inr":
        todo.push(x.t);
        break;
      default:
        if (!isNumeric(x)) return false;
    }
  }
  return true;
}

/**
 * The term with every missing or malformed part replaced by `HOLE` (a missing
 * name by `?`), for printing a half-built term. Types are left as they are:
 * `printType` copes with a malformed one.
 */
export function repair(t: unknown): Term {
  const x = t as Term | null | undefined;
  if (!x || typeof x !== "object" || typeof x.tag !== "string" || !Object.hasOwn(SHAPES, x.tag)) return HOLE as Term;
  const s = shapeOf(x);
  const copy = { ...fields(x) };
  for (const [part, binder] of s.parts) {
    copy[part] = repair(copy[part]);
    if (binder && typeof copy[binder] !== "string") copy[binder] = HOLE_TEXT;
  }
  for (const k of s.data ?? []) if (x.tag === "proj" ? x.index !== 1 && x.index !== 2 : typeof copy[k] !== "string") copy[k] = HOLE_TEXT;
  return copy as unknown as Term;
}

/** The store locations a term mentions. */
export function locations(t: Term): Set<string> {
  const out = new Set<string>();
  const todo = [t];
  while (todo.length) {
    const x = todo.pop()!;
    if (x.tag === "loc") out.add(x.name);
    else todo.push(...children(x));
  }
  return out;
}

/** Whether a value really is a term: every construct known and every part present and of the right kind. Never throws. */
export function wellFormed(t: unknown): t is Term {
  const todo: unknown[] = [t];
  while (todo.length) {
    const x = todo.pop() as Term | null | undefined;
    if (!x || typeof x !== "object" || typeof x.tag !== "string" || !Object.hasOwn(SHAPES, x.tag)) return false;
    const s = shapeOf(x);
    const f = fields(x);
    for (const [part, binder] of s.parts) {
      if (binder && typeof f[binder] !== "string") return false;
      todo.push(f[part]);
    }
    if (!(s.types ?? []).every((k) => wellFormedType(f[k]))) return false;
    if (x.tag === "proj" ? x.index !== 1 && x.index !== 2 : !(s.data ?? []).every((k) => typeof f[k] === "string")) return false;
  }
  return true;
}
