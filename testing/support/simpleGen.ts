// Generators and helpers for the tests of `simple`: arbitrary terms, a
// type-directed generator of well-typed terms and stores for the whole
// language, and an independent reference typechecker.
import * as fc from "fast-check";
import * as S from "../../src/core/simple/index.ts";
import type { Ctx, Store, StoreTyping, StepDeriv, Term, Type } from "../../src/core/simple/index.ts";
import { Choices, choicesArb } from "./choices";

export const NAMES = ["x", "y", "z", "f", "x'", "y'"] as const;
export const nameArb = fc.constantFrom(...NAMES);
const LOCS = ["l0", "l1", "l2"] as const;

/** Any type. */
export const typeArb: fc.Arbitrary<Type> = fc.letrec<{ t: Type }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 3, depthSize: "small" },
    fc.constantFrom<Type>(S.Bool, S.Nat, S.Unit),
    fc.tuple(tie("t"), tie("t")).map(([a, b]) => S.arrow(a, b)),
    fc.tuple(tie("t"), tie("t")).map(([a, b]) => S.prod(a, b)),
    fc.tuple(tie("t"), tie("t")).map(([a, b]) => S.sum(a, b)),
    tie("t").map(S.refTo),
  ),
})).t;

/** Any term, typable or not, closed or not, of the whole language (locations included). */
export const termArb: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => {
  const t = tie("t");
  const two = fc.tuple(t, t);
  return {
    t: fc.oneof(
      { maxDepth: 6, depthSize: "small" },
      fc.constantFrom<Term>(S.tru, S.fls, S.zero, S.unit),
      nameArb.map(S.v),
      fc.constantFrom(...LOCS).map(S.loc),
      t.map(S.succ),
      t.map(S.pred),
      t.map(S.iszero),
      fc.tuple(t, t, t).map(([g, a, b]) => S.ite(g, a, b)),
      fc.tuple(nameArb, typeArb, t).map(([x, ty, b]) => S.lam(x, ty, b)),
      two.map(([a, b]) => S.app(a, b)),
      two.map(([a, b]) => S.seq(a, b)),
      fc.tuple(t, typeArb).map(([a, ty]) => S.ascribe(a, ty)),
      fc.tuple(nameArb, t, t).map(([x, a, b]) => S.letIn(x, a, b)),
      two.map(([a, b]) => S.pair(a, b)),
      fc.tuple(t, fc.constantFrom<1 | 2>(1, 2)).map(([a, i]) => S.proj(a, i)),
      fc.tuple(t, typeArb).map(([a, ty]) => S.inl(a, ty)),
      fc.tuple(t, typeArb).map(([a, ty]) => S.inr(a, ty)),
      fc.tuple(t, nameArb, t, nameArb, t).map(([s, x, a, y, b]) => S.caseOf(s, x, a, y, b)),
      t.map(S.fix),
      t.map(S.ref),
      t.map(S.deref),
      two.map(([a, b]) => S.assign(a, b)),
    ),
  };
}).t;

/** Any term of chapter 9 only: Booleans, numbers and functions. */
export const coreTermArb: fc.Arbitrary<Term> = fc.letrec<{ t: Term }>((tie) => ({
  t: fc.oneof(
    { maxDepth: 6, depthSize: "small" },
    fc.constantFrom<Term>(S.tru, S.fls, S.zero),
    nameArb.map(S.v),
    tie("t").map(S.succ),
    tie("t").map(S.pred),
    tie("t").map(S.iszero),
    fc.tuple(tie("t"), tie("t"), tie("t")).map(([g, a, b]) => S.ite(g, a, b)),
    fc.tuple(nameArb, typeArb, tie("t")).map(([x, ty, b]) => S.lam(x, ty, b)),
    fc.tuple(tie("t"), tie("t")).map(([a, b]) => S.app(a, b)),
  ),
})).t;

export const ctxArb: fc.Arbitrary<Ctx> = fc.array(fc.record({ name: nameArb, type: typeArb }), { maxLength: 4 });
export const sigmaArb: fc.Arbitrary<StoreTyping> = fc
  .array(typeArb, { maxLength: 3 })
  .map((types) => types.map((type, i) => ({ loc: LOCS[i]!, type })));

// ---- Type-directed generation of well-typed terms -------------------------

export function someType(c: Choices, depth: number): Type {
  const k = c.pick(depth > 0 ? 8 : 3);
  const sub = () => someType(c, depth - 1);
  return k === 0 ? S.Nat : k === 1 ? S.Bool : k === 2 ? S.Unit : k === 3 ? S.prod(sub(), sub()) : k === 4 ? S.sum(sub(), sub()) : k === 5 ? S.refTo(sub()) : S.arrow(sub(), sub());
}
/** A type every one of whose values can be written without a store location. */
function storableType(c: Choices, depth: number): Type {
  const k = c.pick(depth > 0 ? 6 : 3);
  const sub = () => storableType(c, depth - 1);
  return k === 0 ? S.Nat : k === 1 ? S.Bool : k === 2 ? S.Unit : k === 3 ? S.prod(sub(), sub()) : k === 4 ? S.sum(sub(), sub()) : S.arrow(someType(c, 1), someType(c, 1));
}

export interface GenOptions {
  /** The store typing in force: locations may be used at the types it lists. */
  sigma?: StoreTyping;
  /**
   * How many times the generator may go wrong on purpose: build a subterm of
   * some other type than the one wanted, or give a `let` or `case` variable
   * another type than its own. The result then usually has no type under the
   * standard rules; the search for terms that a broken rule wrongly accepts
   * starts from such near misses.
   */
  slips?: { left: number };
}

/**
 * Builds a term that has type `ty` in `ctx`, by construction: each option is
 * the conclusion of a typing rule whose premises are built the same way.
 * Option 0 is the smallest term of the type.
 */
export function wellTyped(c: Choices, ctx: Ctx, ty: Type, depth: number, g: GenOptions = {}): Term {
  const slip = () => !!g.slips && g.slips.left > 0 && c.pick(10) === 1 && g.slips.left-- > 0;
  const sub = (want: Type, inCtx: Ctx = ctx) => wellTyped(c, inCtx, slip() ? someType(c, 1) : want, depth - 1, g);
  const bind = (inCtx: Ctx, name: string, type: Type) => S.extend(inCtx, name, slip() ? someType(c, 1) : type);
  const name = () => c.of(NAMES);
  const fn = (): Term => {
    if (ty.tag !== "Arrow") throw new Error("unreachable");
    const x = name();
    return S.lam(x, ty.from, wellTyped(c, S.extend(ctx, x, ty.from), ty.to, depth - 1, g));
  };
  const leaf = (): Term => {
    switch (ty.tag) {
      case "Nat":
        return S.zero;
      case "Bool":
        return c.of([S.tru, S.fls]);
      case "Unit":
        return S.unit;
      case "Arrow":
        return fn();
      case "Prod":
        return S.pair(wellTyped(c, ctx, ty.first, 0, g), wellTyped(c, ctx, ty.second, 0, g));
      case "Sum":
        return c.pick(2) === 0 ? S.inl(wellTyped(c, ctx, ty.left, 0, g), ty) : S.inr(wellTyped(c, ctx, ty.right, 0, g), ty);
      case "Ref":
        return S.ref(wellTyped(c, ctx, ty.of, 0, g));
    }
  };
  const options: (() => Term)[] = [leaf];
  // T-Var: every variable whose visible binding has this type. T-Loc: every location holding this type.
  for (const x of new Set(ctx.map((b) => b.name))) if (S.typeEq(S.lookup(ctx, x)!, ty)) options.push(() => S.v(x));
  if (ty.tag === "Ref") for (const cell of g.sigma ?? []) if (S.typeEq(cell.type, ty.of)) options.push(() => S.loc(cell.loc));
  if (depth > 0) {
    options.push(
      () => S.ite(sub(S.Bool), sub(ty), sub(ty)),
      () => {
        const arg = someType(c, 1);
        return S.app(sub(S.arrow(arg, ty)), sub(arg));
      },
      () => S.seq(sub(S.Unit), sub(ty)),
      () => S.ascribe(sub(ty), ty),
      () => {
        const x = name();
        const bound = someType(c, 1);
        return S.letIn(x, sub(bound), sub(ty, bind(ctx, x, bound)));
      },
      () => {
        const other = someType(c, 1);
        return c.pick(2) === 0 ? S.proj(sub(S.prod(ty, other)), 1) : S.proj(sub(S.prod(other, ty)), 2);
      },
      () => {
        const whole = S.sum(someType(c, 1), someType(c, 1)) as Type & { tag: "Sum" };
        const x = name();
        const y = name();
        return S.caseOf(sub(whole), x, sub(ty, bind(ctx, x, whole.left)), y, sub(ty, bind(ctx, y, whole.right)));
      },
      () => S.fix(sub(S.arrow(ty, ty))),
      () => S.deref(sub(S.refTo(ty))),
    );
    if (ty.tag === "Nat") options.push(() => S.succ(sub(S.Nat)), () => S.pred(sub(S.Nat)));
    if (ty.tag === "Bool") options.push(() => S.iszero(sub(S.Nat)));
    if (ty.tag === "Arrow") options.push(fn);
    if (ty.tag === "Prod") options.push(() => S.pair(sub(ty.first), sub(ty.second)));
    if (ty.tag === "Sum") options.push(() => S.inl(sub(ty.left), ty), () => S.inr(sub(ty.right), ty));
    if (ty.tag === "Ref") options.push(() => S.ref(sub(ty.of)));
    if (ty.tag === "Unit")
      options.push(() => {
        const kept = someType(c, 1);
        return S.assign(sub(S.refTo(kept)), sub(kept));
      });
  }
  return c.of(options)();
}

/** A closed value of a storable type, for a store cell. Functions in it may use the locations of `sigma`. */
function valueOf(c: Choices, ty: Type, sigma: StoreTyping): Term {
  switch (ty.tag) {
    case "Nat":
      return [S.zero, S.succ(S.zero), S.succ(S.succ(S.zero))][c.pick(3)]!;
    case "Bool":
      return c.of([S.tru, S.fls]);
    case "Unit":
      return S.unit;
    case "Prod":
      return S.pair(valueOf(c, ty.first, sigma), valueOf(c, ty.second, sigma));
    case "Sum":
      return c.pick(2) === 0 ? S.inl(valueOf(c, ty.left, sigma), ty) : S.inr(valueOf(c, ty.right, sigma), ty);
    case "Arrow": {
      const x = c.of(NAMES);
      return S.lam(x, ty.from, wellTyped(c, [{ name: x, type: ty.from }], ty.to, 2, { sigma }));
    }
    case "Ref": {
      // By construction (see `state`) a cell of the wanted type exists.
      const cell = sigma.find((s) => S.typeEq(s.type, ty.of))!;
      return S.loc(cell.loc);
    }
  }
}

export interface Typed {
  ctx: Ctx;
  ty: Type;
  t: Term;
}
/** A closed well-typed term with a well-typed store to run it in. */
export interface State {
  sigma: StoreTyping;
  store: Store;
  ty: Type;
  t: Term;
}

/** A store typing, a store that fits it, and a closed term that has a type under it. */
function state(c: Choices, cells: number, depth: number): State {
  const sigma: { loc: string; type: Type }[] = [];
  for (let i = 0; i < cells; i++) {
    // A cell holds a storable value, or a reference to an earlier cell.
    const earlier = sigma.length && c.pick(3) === 1 ? sigma[c.pick(sigma.length)]! : null;
    sigma.push({ loc: `l${i}`, type: earlier ? S.refTo(earlier.type) : storableType(c, 1) });
  }
  const store = sigma.map((cell) => ({ loc: cell.loc, value: valueOf(c, cell.type, sigma) }));
  const ty = someType(c, 2);
  return { sigma, store, ty, t: wellTyped(c, [], ty, depth, { sigma }) };
}

/** Closed well-typed terms of the whole language, to be run from the empty store. */
export const closedArb: fc.Arbitrary<Typed> = choicesArb.map((nums) => {
  const c = new Choices(nums);
  const ty = someType(c, 2);
  return { ctx: [], ty, t: wellTyped(c, [], ty, 5) };
});
/** Well-typed terms in a random context, which they may use. */
export const openArb: fc.Arbitrary<Typed> = fc.tuple(choicesArb, ctxArb).map(([nums, ctx]) => {
  const c = new Choices(nums);
  const ty = someType(c, 2);
  return { ctx, ty, t: wellTyped(c, ctx, ty, 5) };
});
/** Closed well-typed terms together with a well-typed store of up to three cells that they may use. */
export const stateArb: fc.Arbitrary<State> = fc.tuple(choicesArb, fc.nat(3)).map(([nums, cells]) => state(new Choices(nums), cells, 4));
/** Closed terms built by the same generator but allowed to go wrong once or twice (see `GenOptions.slips`). */
export const nearMissArb: fc.Arbitrary<Term> = fc.tuple(choicesArb, fc.constantFrom(1, 2)).map(([nums, slips]) => {
  const c = new Choices(nums);
  return wellTyped(c, [], someType(c, 1), 3, { slips: { left: slips } });
});

// ---- An independent, direct typechecker to compare against -----------------

const same = (a: Type, b: Type) => JSON.stringify(a) === JSON.stringify(b);

export function reference(ctx: Map<string, Type>, sigma: Map<string, Type>, t: Term): Type | null {
  const of = (x: Term, inCtx = ctx) => reference(inCtx, sigma, x);
  const withVar = (x: string, ty: Type) => new Map(ctx).set(x, ty);
  switch (t.tag) {
    case "true":
    case "false":
      return S.Bool;
    case "zero":
      return S.Nat;
    case "unit":
      return S.Unit;
    case "succ":
    case "pred":
      return of(t.t)?.tag === "Nat" ? S.Nat : null;
    case "iszero":
      return of(t.t)?.tag === "Nat" ? S.Bool : null;
    case "if": {
      const a = of(t.thn);
      const b = of(t.els);
      return of(t.guard)?.tag === "Bool" && a && b && same(a, b) ? a : null;
    }
    case "var":
      return ctx.get(t.name) ?? null;
    case "loc": {
      const kept = sigma.get(t.name);
      return kept ? { tag: "Ref", of: kept } : null;
    }
    case "abs": {
      const body = of(t.body, withVar(t.param, t.type));
      return body && { tag: "Arrow", from: t.type, to: body };
    }
    case "app": {
      const f = of(t.fn);
      const a = of(t.arg);
      return f?.tag === "Arrow" && a && same(f.from, a) ? f.to : null;
    }
    case "seq": {
      const a = of(t.first);
      const b = of(t.second);
      return a?.tag === "Unit" ? b : null;
    }
    case "ascribe": {
      const a = of(t.t);
      return a && same(a, t.type) ? t.type : null;
    }
    case "let": {
      const a = of(t.bound);
      return a && of(t.body, withVar(t.name, a));
    }
    case "pair": {
      const a = of(t.first);
      const b = of(t.second);
      return a && b && { tag: "Prod", first: a, second: b };
    }
    case "proj": {
      const a = of(t.t);
      return a?.tag === "Prod" ? (t.index === 1 ? a.first : a.second) : null;
    }
    case "inl":
    case "inr": {
      const a = of(t.t);
      if (!a || t.type.tag !== "Sum") return null;
      return same(a, t.tag === "inl" ? t.type.left : t.type.right) ? t.type : null;
    }
    case "case": {
      const s = of(t.scrut);
      if (s?.tag !== "Sum") return null;
      const a = of(t.lbody, withVar(t.lname, s.left));
      const b = of(t.rbody, withVar(t.rname, s.right));
      return a && b && same(a, b) ? a : null;
    }
    case "fix": {
      const a = of(t.t);
      return a?.tag === "Arrow" && same(a.from, a.to) ? a.from : null;
    }
    case "ref": {
      const a = of(t.t);
      return a && { tag: "Ref", of: a };
    }
    case "deref": {
      const a = of(t.t);
      return a?.tag === "Ref" ? a.of : null;
    }
    case "assign": {
      const a = of(t.target);
      const b = of(t.value);
      return a?.tag === "Ref" && b && same(a.of, b) ? S.Unit : null;
    }
  }
}
export const asMap = (ctx: Ctx) => new Map(ctx.map((b) => [b.name, b.type]));
export const sigmaMap = (sigma: StoreTyping) => new Map(sigma.map((c) => [c.loc, c.type]));

// ---- Small helpers --------------------------------------------------------

const need = <T,>(what: string, r: { ok: true; value: T } | { ok: false; message: string }): T => {
  if (!r.ok) throw new Error(`${what}: ${r.message}`);
  return r.value;
};
export const p = (s: string): Term => need(s, S.parse(s));
/** Parses a term that may mention store locations (`l0`, `l1`, …). */
export const pl = (s: string): Term => need(s, S.parse(s, { locations: true }));
export const pt = (s: string): Type => need(s, S.parseType(s));
export const pc = (s: string): Ctx => need(s, S.parseContext(s));
export const ps = (s: string): Store => need(s, S.parseStore(s));
export const pst = (s: string): StoreTyping => need(s, S.parseStoreTyping(s));

/** A type different from the given one. `deep` changes only a part of a compound type. */
export function other(ty: Type, deep = false): Type {
  if (deep) {
    switch (ty.tag) {
      case "Arrow":
        return S.arrow(other(ty.from), ty.to);
      case "Prod":
        return S.prod(ty.first, other(ty.second));
      case "Sum":
        return S.sum(other(ty.left), ty.right);
      case "Ref":
        return S.refTo(other(ty.of));
    }
  }
  return ty.tag === "Nat" ? S.Bool : S.Nat;
}

/** Replaces the subterm at preorder index `at` with `by`. */
export function replaceAt(t: Term, at: number, by: Term): Term {
  if (at === 0) return by;
  let skip = at - 1;
  return S.withChildren(
    t,
    S.children(t).map((k) => {
      const n = S.size(k);
      const out = skip >= 0 && skip < n ? replaceAt(k, skip, by) : k;
      skip -= n;
      return out;
    }),
  );
}

export function nodes(d: { premises: unknown[] }, path: number[] = []): number[][] {
  return [path, ...d.premises.flatMap((q, i) => nodes(q as { premises: unknown[] }, [...path, i]))];
}
export function alterAt<D extends { premises: D[] }>(d: D, path: number[], f: (n: D) => D): D {
  if (path.length === 0) return f(d);
  return { ...d, premises: d.premises.map((q, i) => (i === path[0] ? alterAt(q, path.slice(1), f) : q)) };
}

/**
 * The store typing after a step (textbook, Theorem 13.5.3 asks for some Σ' that
 * contains Σ): every old entry is kept, and a location the step created gets
 * the type of the value that was put in it.
 */
export function typingAfter(sigma: StoreTyping, d: StepDeriv): StoreTyping {
  let out = sigma;
  for (const cell of d.conclusion.storeTo ?? []) {
    if (S.storeTypingLookup(out, cell.loc)) continue;
    const r = S.typeOf([], cell.value, { storeTyping: out });
    if (!r.ok) throw new Error(`the value put in the new cell ${cell.loc} has no type: ${r.message}`);
    out = [...out, { loc: cell.loc, type: r.type }];
  }
  return out;
}

/**
 * Near misses made from a well-typed closed term: the same term with one
 * subterm swapped for a small closed term, usually of another type. A broken
 * typing rule accepts some of these; the search for counterexamples to a
 * variant uses them.
 */
const FILLERS = ["true", "0", "unit", "λx:Nat. x", "{0, true}", "ref 0", "inl 0 as Nat+Bool", "pred 0", "ref true"];
export function mutants(t: Term, seed: number): Term[] {
  const n = S.size(t);
  const fillers = FILLERS.map(p);
  const out = [0, 1, 2].map((k) => replaceAt(t, (seed * 7 + k * 3) % n, fillers[(seed + k * 4) % fillers.length]!));
  // Also: a subterm swapped for a variable that is in scope there, whatever its type.
  for (let at = 1; at < n; at++) {
    const names = scopeAt(t, at);
    if (names.length) out.push(replaceAt(t, at, S.v(names[(seed + at) % names.length]!)));
  }
  return out;
}
/** The variables bound around the subterm at preorder index `at`. */
function scopeAt(t: Term, at: number, bound: string[] = []): string[] {
  if (at === 0) return bound;
  let skip = at - 1;
  const kids = S.children(t);
  for (let i = 0; i < kids.length; i++) {
    const n = S.size(kids[i]!);
    if (skip < n) {
      const name = t.tag === "abs" ? t.param : t.tag === "let" && i === 1 ? t.name : t.tag === "case" && i === 1 ? t.lname : t.tag === "case" && i === 2 ? t.rname : null;
      return scopeAt(kids[i]!, skip, name ? [...bound, name] : bound);
    }
    skip -= n;
  }
  return bound;
}
