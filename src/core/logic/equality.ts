// What follows from known equalities: equal things may be swapped anywhere,
// and two things built by the same constructor are equal only when their parts
// are ("congruence closure", with constructors).
import { alphaEq, type Formula, type Tm } from "./ast";
import type { Theory } from "./theory";

const MAX_THINGS = 250;

export interface NamedStatement {
  name: string;
  statement: Formula;
}

class Classes {
  private things: Tm[] = [];
  private parent: number[] = [];
  /** Two things with different constructors ended up equal, so the equalities contradict each other. */
  clash = false;
  constructor(private theory: Theory) {}

  /** The place of a thing in the list, adding it and its parts. */
  id(t: Tm): number {
    if (t.tag === "fn") t.args.forEach((a) => this.id(a));
    let i = this.things.findIndex((x) => alphaEq(x, t));
    if (i < 0) {
      i = this.things.push(t) - 1;
      this.parent.push(i);
    }
    return i;
  }
  get count(): number {
    return this.things.length;
  }
  root(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i]!;
    return i;
  }
  equal = (a: Tm, b: Tm): boolean => this.clash || this.root(this.id(a)) === this.root(this.id(b));
  join(i: number, j: number): boolean {
    const [a, b] = [this.root(i), this.root(j)];
    if (a === b) return false;
    this.parent[a] = b;
    return true;
  }
  close(): void {
    const apps = this.things.flatMap((t, i) => (t.tag === "fn" ? [{ i, name: t.name, args: t.args.map((a) => this.id(a)), built: this.theory.fns.get(t.name)?.constructor_ === true, binds: this.theory.fns.get(t.name)?.binds }] : []));
    for (let changed = true; changed && !this.clash; ) {
      changed = false;
      for (const [n, a] of apps.entries()) {
        for (const b of apps.slice(0, n)) {
          const together = this.root(a.i) === this.root(b.i);
          if (a.name === b.name) {
            if (!together && a.args.every((x, k) => this.root(x) === this.root(b.args[k]!))) changed = this.join(a.i, b.i) || changed;
            else if (together && a.built) {
              // `λx:T. t` and `λy:S. u` can be equal with other names and bodies; their types cannot differ.
              const renamed = a.binds && this.root(a.args[a.binds.name]!) !== this.root(b.args[a.binds.name]!) ? a.binds : undefined;
              a.args.forEach((x, k) => (changed = (k !== renamed?.name && k !== renamed?.body && this.join(x, b.args[k]!)) || changed));
            }
          } else if (together && a.built && b.built) this.clash = true;
        }
      }
    }
  }
}

/** `x ≠ y` between names. Such facts are used here too; for other things the moves on "not" are the way. */
export const namesDiffer = (theory: Theory, f: Formula): f is Extract<Formula, { tag: "not" }> & { body: Extract<Formula, { tag: "eq" }> } => f.tag === "not" && f.body.tag === "eq" && !!theory.sorts.get(f.body.sort)?.names;

function entails(theory: Theory, facts: Formula[], goal: Formula): boolean {
  // `x ≠ y` follows when `x = y` would be impossible.
  if (namesDiffer(theory, goal)) return entails(theory, [...facts, goal.body], { tag: "false" });
  const c = new Classes(theory);
  const differ = facts.filter((f) => namesDiffer(theory, f)).map((f) => f.body);
  for (const e of differ) [e.left, e.right].forEach((t) => c.id(t));
  const equations = facts.filter((f) => f.tag === "eq");
  for (const e of equations) c.join(c.id(e.left), c.id(e.right));
  const sides = goal.tag === "eq" ? [goal.left, goal.right] : goal.tag === "atom" ? goal.args : [];
  sides.forEach((t) => c.id(t));
  const alike = goal.tag === "atom" ? facts.filter((f) => f.tag === "atom" && f.pred === goal.pred) : [];
  alike.forEach((f) => (f as Extract<Formula, { tag: "atom" }>).args.forEach((t) => c.id(t)));
  if (c.count > MAX_THINGS) return false;
  c.close();
  if (differ.some((e) => c.equal(e.left, e.right))) c.clash = true;
  if (goal.tag === "eq") return c.equal(goal.left, goal.right);
  if (goal.tag === "false") return c.clash;
  return c.clash || alike.some((f) => f.tag === "atom" && goal.tag === "atom" && f.args.every((t, i) => c.equal(t, goal.args[i]!)));
}

/**
 * Whether the goal (an equality, a relation, or a contradiction) follows from
 * the facts by swapping equals for equals. If so, `used` names facts that are
 * enough, with none to spare.
 */
export function followsByEquality(theory: Theory, facts: NamedStatement[], goal: Formula): { ok: true; used: string[] } | { ok: false } {
  if (goal.tag !== "eq" && goal.tag !== "atom" && goal.tag !== "false" && !namesDiffer(theory, goal)) return { ok: false };
  const usable = facts.filter((f) => f.statement.tag === "eq" || f.statement.tag === "atom" || namesDiffer(theory, f.statement)).slice(-60);
  if (!entails(theory, usable.map((f) => f.statement), goal)) return { ok: false };
  let needed = usable;
  for (const f of usable) {
    const fewer = needed.filter((x) => x !== f);
    if (entails(theory, fewer.map((x) => x.statement), goal)) needed = fewer;
  }
  return { ok: true, used: needed.map((f) => f.name) };
}
