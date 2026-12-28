// Comparing the shapes of things: solving equations between them, and
// matching a general statement against a particular one.
//
// The solver relies on what constructors mean (theory.ts): two things built by
// different constructors are different, two built by the same one are equal
// only when their parts are, and nothing is a proper part of itself. Function
// symbols that are not constructors (size, +, ∪) have none of these
// properties, so an equation about one is never solved, only kept.
import { freeVars, same, substAll, type Expr, type Subst, type Tm } from "./ast";
import type { Theory } from "./theory";

export type Solution =
  /** Every solution of the equations agrees with `subst`, and also satisfies the equations in `rest`. */
  | { ok: true; subst: Map<string, Tm>; rest: [Tm, Tm][] }
  /** There is no solution: the two things can never be equal. */
  | { ok: false; left: Tm; right: Tm; why: "shape" | "inside" };

/** `@a` names an element of a small example world (model.ts); two of them are the same only if spelled the same. */
const isConstructor = (theory: Theory, t: Tm): t is Extract<Tm, { tag: "fn" }> => t.tag === "fn" && (t.name.startsWith("@") || theory.fns.get(t.name)?.constructor_ === true);

/** Whether `x` occurs in `t` below constructors only (then x = t has no solution, unless t is x itself). */
function builtAround(theory: Theory, x: string, t: Tm): boolean {
  return isConstructor(theory, t) && t.args.some((a) => (a.tag === "var" ? a.name === x : builtAround(theory, x, a)));
}

/**
 * Solves equations for the variables that `solvable` accepts. Between two such
 * variables the one `solvable` ranks higher is replaced by the other.
 *
 * Two things that bind a name (`λx:T. t`) are equal when they are the same up
 * to that name. So the names and the bodies need not be equal, and only if the
 * names are the same are the bodies. `choosable` accepts variables that stand
 * for the name in a rule: a rule that says the same for every name of the
 * bound variable (`TheorySpec.anyName`) may be read with the name at hand.
 */
export function solve(theory: Theory, equations: [Tm, Tm][], solvable: (name: string) => number, choosable: (name: string) => boolean = () => false): Solution {
  const subst = new Map<string, Tm>();
  let todo = [...equations];
  let rest: [Tm, Tm][] = [];
  const bind = (name: string, t: Tm) => {
    const one: Subst = new Map([[name, t]]);
    for (const [k, x] of subst) subst.set(k, substAll(one, x));
    subst.set(name, t);
    // What was put aside may be solvable now.
    todo.push(...rest);
    rest = [];
  };
  while (todo.length) {
    const [a0, b0] = todo.pop()!;
    const a = substAll(subst, a0);
    const b = substAll(subst, b0);
    if (same(a, b)) continue;
    const ra = a.tag === "var" ? solvable(a.name) : 0;
    const rb = b.tag === "var" ? solvable(b.name) : 0;
    const [x, t] = ra >= rb ? [a, b] : [b, a];
    if (x.tag === "var" && Math.max(ra, rb) > 0) {
      if (!freeVars(t).has(x.name)) bind(x.name, t);
      else if (builtAround(theory, x.name, t)) return { ok: false, left: a, right: b, why: "inside" };
      else rest.push([a, b]);
      continue;
    }
    if (isConstructor(theory, a) && isConstructor(theory, b)) {
      if (a.name !== b.name) return { ok: false, left: a, right: b, why: "shape" };
      const at = theory.fns.get(a.name)?.binds;
      if (at) {
        const [x, y] = [a.args[at.name]!, b.args[at.name]!];
        const choice = [[x, y] as const, [y, x] as const].find(([p]) => p.tag === "var" && solvable(p.name) > 0 && choosable(p.name));
        if (choice && !same(x, y)) bind((choice[0] as Extract<Tm, { tag: "var" }>).name, choice[1]);
        else if (!same(x, y)) {
          a.args.forEach((x, i) => i !== at.name && i !== at.body && todo.push([x, b.args[i]!]));
          rest.push([a, b]);
          continue;
        }
      }
      // Anything the choice of a name settled is put in when these are taken up again.
      a.args.forEach((x, i) => todo.push([x, b.args[i]!]));
      continue;
    }
    // A variable that may not be solved for can still make an equation impossible.
    if ((a.tag === "var" && builtAround(theory, a.name, b)) || (b.tag === "var" && builtAround(theory, b.name, a))) return { ok: false, left: a, right: b, why: "inside" };
    rest.push([a, b]);
  }
  return { ok: true, subst, rest };
}

/** Whether no choice of the variables of the two (taken to be different variables) makes them equal by their shapes alone. */
export function constructorClash(theory: Theory, a: Tm, b: Tm): boolean {
  const apart = (t: Tm, mark: string) => substAll(new Map([...freeVars(t)].map((x): [string, Tm] => [x, { tag: "var", name: x + mark }])), t);
  const [x, y] = [apart(a, "#a"), apart(b, "#b")];
  if (x.tag !== "fn" || y.tag !== "fn" || x.name !== y.name) return !solve(theory, [[x, y]], () => 1).ok;
  return x.args.some((p, i) => !solve(theory, [[p, y.args[i]!]], () => 1).ok) || !solve(theory, x.args.map((p, i): [Tm, Tm] => [p, y.args[i]!]), () => 1).ok;
}

/**
 * Finds what the variables in `holes` must stand for so that `pattern` becomes
 * `target`, adding to `found`. False if there is no way. What is found for a
 * hole never mentions a variable bound in the target. The caller still
 * compares the filled-in pattern with the target, so nothing rests on this.
 */
export function match(pattern: Expr, target: Expr, holes: ReadonlySet<string>, found: Map<string, Tm>): boolean {
  const go = (p: Expr, t: Expr, bp: string[], bt: string[]): boolean => {
    if (p.tag === "var" && !bp.includes(p.name) && holes.has(p.name)) {
      if (t.tag !== "var" && t.tag !== "fn") return false;
      for (const x of freeVars(t)) if (bt.includes(x)) return false;
      const already = found.get(p.name);
      if (already) return same(already, t);
      found.set(p.name, t);
      return true;
    }
    if (p.tag !== t.tag) return false;
    switch (p.tag) {
      case "var": {
        const i = bp.lastIndexOf(p.name);
        const j = bt.lastIndexOf((t as typeof p).name);
        return i === j && (i !== -1 || p.name === (t as typeof p).name);
      }
      case "fn":
      case "atom": {
        const o = t as typeof p;
        const name = p.tag === "fn" ? p.name === (o as typeof p).name : p.pred === (o as unknown as typeof p).pred;
        return name && p.args.length === o.args.length && p.args.every((a, i) => go(a, o.args[i]!, bp, bt));
      }
      case "eq":
        return p.sort === (t as typeof p).sort && go(p.left, (t as typeof p).left, bp, bt) && go(p.right, (t as typeof p).right, bp, bt);
      case "false":
        return true;
      case "not":
        return go(p.body, (t as typeof p).body, bp, bt);
      case "all":
      case "ex":
        return p.sort === (t as typeof p).sort && go(p.body, (t as typeof p).body, [...bp, p.v], [...bt, (t as typeof p).v]);
      default:
        return go(p.left, (t as typeof p).left, bp, bt) && go(p.right, (t as typeof p).right, bp, bt);
    }
  };
  return go(pattern, target, [], []);
}
