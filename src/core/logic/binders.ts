// Values with bound variables, for trying statements out in small worlds
// (model.ts): one way of writing a term for all the terms that differ only in
// the names of their bound variables, and substitution on them. No move calls
// anything here; the tests compare it with core/simple.
import { fn, v, type Tm } from "./ast";
import type { Value } from "./model";
import type { Theory } from "./theory";

type Built = { c: string; args: Value[] };
const isBuilt = (x: Value): x is Built => typeof x === "object" && "c" in x;
/** The names given to bound variables. No name that is read can start like this. */
const MARK = "%";
/** The names they have while the others are being numbered. */
const OPEN = "~";
const bindsOf = (theory: Theory, x: Built) => theory.fns.get(x.c)?.binds;

/** Every name in a value, free or bound. */
function names(x: Value, out = new Set<string>()): Set<string> {
  if (typeof x === "string") out.add(x);
  else if (isBuilt(x)) x.args.forEach((a) => names(a, out));
  return out;
}
/** Calls the free `from` by a name that occurs nowhere in the value. */
function rename(theory: Theory, x: Value, from: string, to: string): Value {
  if (typeof x === "string") return x === from ? to : x;
  if (!isBuilt(x)) return x;
  const at = bindsOf(theory, x);
  const hidden = at && x.args[at.name] === from;
  return { c: x.c, args: x.args.map((y, i) => (i === at?.name || (i === at?.body && hidden) ? y : rename(theory, y, from, to))) };
}

/**
 * What a constructor builds, with every bound variable (if it binds one)
 * called by a number that depends on nothing but the term: the smallest above
 * the numbers bound inside it that is not free there. So two values are the
 * same term exactly when they are equal.
 */
export function build(theory: Theory, c: string, args: Value[]): Value {
  return theory.fns.get(c)?.binds ? canonical(theory, { c, args }, 0) : { c, args };
}
function canonical(theory: Theory, x: Value, level: number): Value {
  if (!isBuilt(x)) return x;
  const at = bindsOf(theory, x);
  if (!at) return { c: x.c, args: x.args.map((a) => canonical(theory, a, level)) };
  // The variables of the λs around this one are not yet numbered, and so do not count as free names.
  const open = `${OPEN}${level}`;
  const body = canonical(theory, rename(theory, x.args[at.body]!, x.args[at.name] as string, open), level + 1);
  const free = freeIn(theory, body);
  let n = 1 + Math.max(0, ...[...names(body)].filter((y) => y.startsWith(MARK) && !free.has(y)).map((y) => Number(y.slice(1))));
  while (free.has(`${MARK}${n}`)) n++;
  return { c: x.c, args: x.args.map((a, i) => (i === at.name ? `${MARK}${n}` : i === at.body ? rename(theory, body, open, `${MARK}${n}`) : canonical(theory, a, level))) };
}

/** The names that occur free. */
export function freeIn(theory: Theory, x: Value, out = new Set<string>()): Set<string> {
  if (typeof x === "string") out.add(x);
  else if (isBuilt(x)) {
    const at = bindsOf(theory, x);
    x.args.forEach((a, i) => {
      if (i === at?.name) return;
      const inner = freeIn(theory, a);
      if (i === at?.body) inner.delete(x.args[at.name] as string);
      inner.forEach((y) => out.add(y));
    });
  }
  return out;
}

/** `[x ↦ s]t`. A variable is a name wrapped by the constructor called `variable`. */
export function substitute(theory: Theory, variable: string, x: string, s: Value, t: Value): Value {
  if (!isBuilt(t)) return t;
  if (t.c === variable) return t.args[0] === x ? s : t;
  const at = bindsOf(theory, t);
  if (!at) return { c: t.c, args: t.args.map((a) => substitute(theory, variable, x, s, a)) };
  // A new name for the bound variable first, so that it is neither x nor free in s.
  const bound = t.args[at.name] as string;
  const taken = new Set([x, ...names(s), ...names(t)]);
  let n = 1;
  while (taken.has(`${MARK}${n}`)) n++;
  const fresh = `${MARK}${n}`;
  return build(theory, t.c, t.args.map((a, i) => (i === at.name ? fresh : i === at.body ? substitute(theory, variable, x, s, rename(theory, a, bound, fresh)) : a)));
}

/** A value as a thing to be shown: the bound variables get names that a reader would give them. */
export function shown(theory: Theory, x: Value, thing: (x: Value) => Tm): Tm {
  const pretty = [...theory.sorts.values()].find((s) => s.names)?.names ?? [];
  const go = (x: Value): Tm => {
    if (typeof x === "string") return v(x);
    if (!isBuilt(x)) return thing(x);
    const at = bindsOf(theory, x);
    if (!at) return fn(x.c, ...x.args.map(go));
    const bound = x.args[at.name] as string;
    const taken = names(x.args[at.body]!);
    let name = pretty.find((n) => !taken.has(n)) ?? bound;
    for (let i = 1; name === bound || taken.has(name); i++) name = `${pretty[0] ?? "x"}${i}`;
    return fn(x.c, ...x.args.map((a, i) => (i === at.name ? v(name) : go(i === at.body ? rename(theory, a, bound, name) : a))));
  };
  return go(x);
}
