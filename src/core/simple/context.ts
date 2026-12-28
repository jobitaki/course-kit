// Contexts and stores: the lists that sit beside a term in a judgment.
//
// A CONTEXT, written Γ, lists the variables in scope with the type of each.
// A STORE, written μ, is the memory of a running program: a table from
// locations (`l0`, `l1`, …) to the value kept at each. A STORE TYPING, written
// Σ, lists for each location the type of value kept there.
//
// Contexts and shadowing. A context is an ordered list and a name may occur
// more than once; the rightmost binding is the one in force, as when
// `λx:Bool. λx:Nat. x` reuses a name. Two contexts are treated as THE SAME
// when they give the same type to every variable (`ctxEq`): the order of
// different names and any hidden earlier binding make no difference to what
// can be typed, so a student may write `x:Nat` where the rule literally
// produces `x:Bool, x:Nat`. Dropping a binding that is still visible is a
// different context, even if the term does not use that variable.
//
// Stores and store typings are compared the same way: as tables, whatever the
// order of their entries. Two stores are the same when they have the same
// locations and hold, at each, the same value up to the names of bound
// variables.
import { alphaEq, wellFormed, type Term } from "./ast";
import { typeEq, wellFormedType, type Type } from "./types";

export interface Binding {
  name: string;
  type: Type;
}
/** Γ: the variables in scope, oldest first. A later binding of a name hides an earlier one. */
export type Ctx = readonly Binding[];

export const extend = (ctx: Ctx, name: string, type: Type): Ctx => [...ctx, { name, type }];

/** The type the context gives to a variable, or null if the variable is not in it. */
export function lookup(ctx: Ctx, name: string): Type | null {
  for (let i = ctx.length - 1; i >= 0; i--) if (ctx[i]!.name === name) return ctx[i]!.type;
  return null;
}

/** Whether two contexts give the same type to every variable (see the note at the top). */
export function ctxEq(a: Ctx, b: Ctx): boolean {
  const agree = (x: Ctx, y: Ctx) =>
    x.every((bind) => {
      const s = lookup(x, bind.name)!;
      const t = lookup(y, bind.name);
      return t !== null && typeEq(s, t);
    });
  return agree(a, b) && agree(b, a);
}

export const isCtx = (c: unknown): c is Ctx => Array.isArray(c) && c.every((b) => !!b && typeof b.name === "string" && wellFormedType(b.type));

/** One entry of a store: the value kept at a location. */
export interface Cell {
  loc: string;
  value: Term;
}
/** μ: what is kept at each location, oldest location first. */
export type Store = readonly Cell[];

export function storeLookup(store: Store, loc: string): Term | null {
  for (let i = store.length - 1; i >= 0; i--) if (store[i]!.loc === loc) return store[i]!.value;
  return null;
}

/** The store with `value` at `loc`: replaced in place if the location exists, added at the end if not. */
export function storeSet(store: Store, loc: string, value: Term): Store {
  return storeLookup(store, loc) === null ? [...store, { loc, value }] : store.map((c) => (c.loc === loc ? { loc, value } : c));
}

/** The location a new cell gets: `l0`, `l1`, … with the smallest number not yet in the store. */
export function freshLoc(store: Store): string {
  // The answer is at most the number of cells, so only the numbers up to there need marking.
  const used = new Uint8Array(store.length + 1);
  for (const c of store) {
    const m = /^l(0|[1-9][0-9]*)$/.exec(c.loc);
    if (m && m[1]!.length <= 9 && Number(m[1]) < used.length) used[Number(m[1])] = 1;
  }
  let n = 0;
  while (used[n]) n++;
  return `l${n}`;
}

/** Whether two stores have the same locations and hold the same value at each, up to the names of bound variables. */
export function storeEq(a: Store, b: Store): boolean {
  const agree = (x: Store, y: Store) =>
    x.every((cell) => {
      const other = storeLookup(y, cell.loc);
      return other !== null && alphaEq(storeLookup(x, cell.loc)!, other);
    });
  return agree(a, b) && agree(b, a);
}

/** The first location a store or store typing lists more than once, or null. Never throws. */
export function repeatedLocation(list: unknown): string | null {
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  for (const c of list) {
    const loc = c?.loc;
    if (typeof loc !== "string") continue;
    if (seen.has(loc)) return loc;
    seen.add(loc);
  }
  return null;
}

/** Whether a value really is a store: a list of cells, each a location with a term, no location listed twice. */
export const isStore = (s: unknown): s is Store =>
  Array.isArray(s) && s.every((c) => !!c && typeof c.loc === "string" && wellFormed(c.value)) && repeatedLocation(s) === null;

/** One entry of a store typing: the type of value kept at a location. */
export interface CellType {
  loc: string;
  type: Type;
}
/** Σ: the type of value kept at each location. */
export type StoreTyping = readonly CellType[];

export function storeTypingLookup(sigma: StoreTyping, loc: string): Type | null {
  for (let i = sigma.length - 1; i >= 0; i--) if (sigma[i]!.loc === loc) return sigma[i]!.type;
  return null;
}

/** Whether two store typings list the same locations with the same types. */
export function storeTypingEq(a: StoreTyping, b: StoreTyping): boolean {
  const agree = (x: StoreTyping, y: StoreTyping) =>
    x.every((cell) => {
      const other = storeTypingLookup(y, cell.loc);
      return other !== null && typeEq(storeTypingLookup(x, cell.loc)!, other);
    });
  return agree(a, b) && agree(b, a);
}

export const isStoreTyping = (s: unknown): s is StoreTyping =>
  Array.isArray(s) && s.every((c) => !!c && typeof c.loc === "string" && wellFormedType(c.type)) && repeatedLocation(s) === null;

/** What a typing rule sees to the left of the `⊢`: the context and the store typing. */
export interface Env {
  ctx: Ctx;
  sigma: StoreTyping;
}
