// Relations given by rules: which rules could have given a fact, and what a
// proof by induction on a derivation has to show.
import { v, same, substAll, freshName, type Formula, type Tm } from "./ast";
import { solve } from "./unify";
import type { LogicRule, Theory } from "./theory";

export type Atom = Extract<Formula, { tag: "atom" }>;

/** A rule with its variables renamed by `name`, so that they are different from any others around. */
export function renamed(r: LogicRule, name: (v: string) => string): { vars: [string, string][]; premises: Formula[]; conclusion: Atom } {
  const by = new Map(r.vars.map(([x]): [string, Tm] => [x, v(name(x))]));
  return {
    vars: r.vars.map(([x, sort]) => [name(x), sort]),
    premises: r.premises.map((p) => substAll(by, p)),
    conclusion: substAll(by, r.conclusion) as Atom,
  };
}

/** The rules that define a relation; none for one that is not given by rules. */
export const rulesOf = (theory: Theory, pred: string): LogicRule[] => (theory.preds.get(pred)?.rules ?? []).map((n) => theory.rules.get(n)!);

const DEPTH = 3;

/**
 * Whether it can be seen from shapes alone that a fact never holds, whatever
 * its variables stand for: no rule has a conclusion of that shape, or each
 * rule that has needs a premise that itself can never hold.
 */
export function neverHolds(theory: Theory, f: Formula, level = 0): boolean {
  if (f.tag === "eq") return !solve(theory, [[f.left, f.right]], () => 1).ok;
  if (f.tag === "not" && f.body.tag === "eq") return same(f.body.left, f.body.right);
  if (f.tag !== "atom" || level >= DEPTH) return f.tag === "false";
  const rules = rulesOf(theory, f.pred);
  return (
    rules.length > 0 &&
    rules.every((rule) => {
      const r = renamed(rule, (x) => `?${level}${x}`);
      const own = new Set(rule.binders.map((x) => `?${level}${x}`));
      const s = solve(theory, r.conclusion.args.map((a, i): [Tm, Tm] => [a, f.args[i]!]), () => 1, (x) => own.has(x));
      return !s.ok || r.premises.some((p) => neverHolds(theory, substAll(s.subst, p), level + 1));
    })
  );
}

export interface RuleCase {
  rule: LogicRule;
  /** What each variable of the state that is now known more precisely stands for. */
  subst: Map<string, Tm>;
  /** The things the rule is about that are new, with their sorts. */
  fresh: { name: string; sort: string }[];
  premises: Formula[];
  /** Equations that could not be solved by shape. */
  equations: Formula[];
  /** Those of the new things that name a bound variable of something that had no written name for it. */
  binders: string[];
}
/** A rule whose conclusion has the right shape, and a premise of it that can never hold. */
export interface BarredCase extends RuleCase {
  needs: Formula;
}

/**
 * Every way a fact can have been concluded, given that its variables stand for
 * unknown things. A rule with a conclusion of another shape is listed in
 * `impossible`. One whose shape fits, but which needs something that can
 * never hold, is in `barred`.
 */
export function waysToConclude(theory: Theory, f: Atom, vars: { name: string; sort: string }[]): { cases: RuleCase[]; barred: BarredCase[]; impossible: string[] } {
  const cases: RuleCase[] = [];
  const barred: BarredCase[] = [];
  const impossible: string[] = [];
  const place = new Map(vars.map((x, i) => [x.name, i]));
  // The rule's own variables are replaced first, then the newest variable of the state.
  const rank = (name: string) => (name.startsWith("?") ? 2 : place.has(name) ? 1 + place.get(name)! / 10_000 : 0);
  const sorts = theory.preds.get(f.pred)!.args;
  for (const rule of rulesOf(theory, f.pred)) {
    const r = renamed(rule, (x) => `?${x}`);
    const s = solve(theory, r.conclusion.args.map((a, i): [Tm, Tm] => [a, f.args[i]!]), rank, (x) => rule.binders.includes(x.slice(1)) && x.startsWith("?"));
    if (!s.ok) {
      impossible.push(rule.name);
      continue;
    }
    const needs = r.premises.find((p) => neverHolds(theory, substAll(s.subst, p)));
    // A variable that goes away here keeps its name to itself, or "t1' is succ t1'" could be read.
    const taken = new Set(vars.map((x) => x.name));
    const names = new Map<string, Tm>();
    const fresh: { name: string; sort: string }[] = [];
    for (const [x, sort] of r.vars) {
      if (s.subst.has(x)) continue;
      const name = freshName(x.slice(1), taken);
      taken.add(name);
      fresh.push({ name, sort });
      names.set(x, v(name));
    }
    const settle = <E extends Formula | Tm>(e: E): E => substAll(names, substAll(s.subst, e));
    const way: RuleCase = {
      rule,
      subst: new Map([...s.subst].filter(([x]) => place.has(x)).map(([x, t]) => [x, substAll(names, t)])),
      fresh,
      binders: rule.binders.flatMap((x) => {
        const name = names.get(`?${x}`);
        return name?.tag === "var" ? [name.name] : [];
      }),
      premises: r.premises.map(settle),
      equations: s.rest.map(([a, b]): Formula => ({ tag: "eq", sort: sortOf(theory, a, b, vars, r.vars) ?? sorts[0]!, left: settle(a), right: settle(b) })),
    };
    if (needs) barred.push({ ...way, needs: settle(needs) });
    else cases.push(way);
  }
  return { cases, barred, impossible };
}

function sortOf(theory: Theory, a: Tm, b: Tm, vars: { name: string; sort: string }[], more: [string, string][]): string | undefined {
  for (const t of [a, b]) {
    const s = t.tag === "fn" ? theory.fns.get(t.name)?.result : (vars.find((x) => x.name === t.name)?.sort ?? more.find(([x]) => x === t.name)?.[1]);
    if (s) return s;
  }
  return undefined;
}
