// Truth in small worlds: works out whether a statement holds for particular
// things, checks a proposed counterexample, and looks for one.
//
// A world fixes what the theory leaves open: which things an abstract sort
// has, and which of them an abstract predicate holds of. Everything else (the
// terms, their sizes, which steps to which) is worked out from the theory's
// equations and rules. Some statements speak about endlessly many things; the
// answer is then `null`, "cannot tell", unless the rules themselves narrow the
// search down (there are only finitely many t' that a given t steps to).
import { freeVars, NAT, NEXT, not, numeral, numeralValue, peel, substAll, symbolsIn, v, type Formula, type Quantified, type Tm } from "./ast";
import { baseName, parseStatement, parseTerm, type Scope } from "./parse";
import { listed, printStatement, printTerm } from "./print";
import { renamed, rulesOf, type Atom } from "./relations";
import type { LogicRule, Theory } from "./theory";
import { build, shown } from "./binders";
import { tooLargeToType, TYPED_TOO_LARGE } from "./state";
import { match, solve } from "./unify";

/** A particular thing: a number, a named element of an abstract sort, something built by constructors, or a finite set. */
export type Value = number | string | { c: string; args: Value[] } | { set: Value[] };
export type Env = Readonly<Record<string, Value>>;
export type Truth = boolean | null;

export const valueKey = (x: Value): string =>
  typeof x === "number" ? String(x) : typeof x === "string" ? `@${x}` : "set" in x ? `{${x.set.map(valueKey).join(",")}}` : x.args.length ? `${x.c}(${x.args.map(valueKey).join(",")})` : x.c;
/** The same for a thing with variables in it. A number is written as one, so its size does not matter. */
const termKey = (t: Tm): string => {
  const { base, k } = peel(t);
  const own = base.tag === "var" ? base.name : base.args.length ? `${base.name}(${base.args.map(termKey).join(",")})` : base.name;
  return k ? `${own}+${k}` : own;
};
/** The set with these elements, each once, in a fixed order. */
export function setOf(items: Value[]): Value {
  const by = new Map(items.map((x) => [valueKey(x), x]));
  return { set: [...by.keys()].sort().map((k) => by.get(k)!) };
}
export const elements = (x: Value | undefined): Value[] => (typeof x === "object" && "set" in x ? x.set : []);

const MAX_STEPS = 3000;
const MAX_VALUE = 5000;
/** To be compared with a rule or an equation, a number is written out as that many steps. Beyond this one the machine could run out of room for it. */
const MAX_WRITTEN_OUT = 1000;
const tooLong = (x: Value | undefined): boolean => (typeof x === "number" ? x > MAX_WRITTEN_OUT : typeof x === "object" && ("c" in x ? x.args : x.set).some(tooLong));
/**
 * How much one question may cost before the answer becomes "cannot tell",
 * counted in steps of about a microsecond and not in time, so that an answer
 * is the same on every machine. Everything a question sets off draws on it.
 */
const MAX_WORK = 150_000;
export interface Budget {
  left: number;
}
const MAX_REMEMBERED = 20_000;
/** The most states that are followed from one start, and the most starts whose states are kept. */
const MAX_FOLLOWED = 400;
/** The most signs that a fact about steps may have in a search backwards. */
const MAX_GOAL = 5000;
const MAX_RUNS_REMEMBERED = 500;
/** The most numbers tried one by one to settle a question about all of them. */
const MAX_TRIED = 1000;

const inRange = (x: Value | undefined): Value | undefined => (typeof x === "number" && !Number.isSafeInteger(x) ? undefined : x);

export class World {
  private sizes = new Map<string, { values: Value[]; all: boolean }>();
  private relations: Map<string, Set<string>> | null = null;
  private opaque = new Map<string, Value>();
  /** Answers worked out before, for facts about particular things. */
  private answers = new Map<string, boolean>();
  /** What defined functions give for particular things. Without it `fan(n + 1) = fan(n) + fan(n)` takes twice as long for every step. */
  private results = new Map<string, Value>();
  /** The states that a relation with `runs` leads to, by the relation and where it starts. */
  private followed = new Map<string, { values: Value[]; keys: Set<string>; all: boolean }>();
  private solutions = new Map<string, { found: Map<string, Tm>[]; all: boolean }>();
  private counter = 0;
  /** The things of this world by their names, for a statement that speaks of one of them: `∀x. Likes(ann, x)`. */
  readonly named: Readonly<Record<string, Value>>;
  private budget: Budget = { left: MAX_WORK };
  /** Whether there are steps to follow in this theory: only then is the size of the states counted. */
  private readonly grows: boolean;
  /** Whether a statement is being worked out. Looking up single facts from outside is not counted. */
  private asked = false;

  constructor(
    readonly theory: Theory,
    /** The elements of each abstract sort. */
    readonly elements: Readonly<Record<string, string[]>> = {},
    /** What each abstract predicate holds of, by the keys of its arguments joined with "|". */
    readonly holds: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
    /** What each abstract function gives, in the same way. */
    readonly gives: ReadonlyMap<string, ReadonlyMap<string, Value>> = new Map(),
    /** About how many things to look at of a sort that has endlessly many. */
    readonly limit = 120,
  ) {
    this.named = Object.fromEntries(Object.values(elements).flatMap((xs) => xs.map((x) => [x, x])));
    this.grows = [...theory.preds.values()].some((p) => p.runs);
  }
  /** What a variable stands for: what was put in for it, or else the thing of this world with that name. */
  private meant(name: string, env: Env): Value | undefined {
    return Object.hasOwn(env, name) ? env[name] : Object.hasOwn(this.named, name) ? this.named[name] : undefined;
  }
  /** The things that a statement can name, for reading it. */
  scope(): Scope {
    const sorts = new Map(Object.entries(this.elements).flatMap(([sort, xs]) => xs.map((x): [string, string] => [x, sort])));
    return { sortOf: (n) => sorts.get(n), names: [...sorts.keys()] };
  }

  /** Things of a sort, small ones first. `all` says that there are no others. */
  things(sort: string): { values: Value[]; all: boolean } {
    let r = this.sizes.get(sort);
    if (!r) this.sizes.set(sort, (r = this.enumerate(sort)));
    return r;
  }
  private enumerate(sort: string): { values: Value[]; all: boolean } {
    const s = this.theory.sorts.get(sort);
    if (this.elements[sort]) return { values: this.elements[sort], all: true };
    if (sort === NAT) return { values: Array.from({ length: Math.min(this.limit, 8) }, (_, i) => i), all: false };
    if (s?.setsOf) {
      const of = this.things(s.setsOf);
      const base = of.values.slice(0, 4);
      const values = Array.from({ length: 2 ** base.length }, (_, bits) => setOf(base.filter((_, i) => bits & (1 << i)))).sort((a, b) => elements(a).length - elements(b).length);
      return { values, all: of.all && of.values.length <= 4 };
    }
    if (s?.names) return { values: s.names, all: false };
    if (!s?.constructors) return { values: [], all: false };
    // A state made of numbers, `state(1, 4)`: those with the smallest sums. Taking each number from the same few would leave
    // out every state in which one of them is a little larger, and those are the ones that break a limit.
    const [only] = s.constructors;
    if (only && s.constructors.length === 1 && only.args.length > 1 && !only.binds && only.args.every((a) => a === NAT)) {
      const values: Value[] = [];
      for (const args of bySum(only.args.length)) {
        if (values.length >= this.limit) break;
        values.push(build(this.theory, only.name, args));
      }
      return { values, all: false };
    }
    // A state with other parts, `st(1 :: ∅, 0, up)`: in the same way, by what its parts cost together.
    if (only && s.constructors.length === 1 && only.args.length > 1 && !only.binds && !only.args.includes(sort)) return this.records(only.name, only.args);
    // Built up by size, so that small things come first.
    const bySize: Value[][] = [[]];
    const values: Value[] = [];
    const seen = new Set<string>();
    const recursive = s.constructors.some((c) => c.args.length > 0);
    // Of the things of one size, those with most parts come first: they are few, and the most telling.
    const constructors = [...s.constructors].sort((a, b) => b.args.length - a.args.length);
    for (let n = 1; n < 12 && values.length < this.limit; n++) {
      const now: Value[] = [];
      for (const c of constructors) {
        const fill = (i: number, left: number, args: Value[]): void => {
          if (values.length + now.length >= this.limit) return;
          if (i === c.args.length) {
            if (left > 0) return;
            const x = build(this.theory, c.name, args);
            // Two that differ only in the name of a bound variable are the same thing.
            if (c.binds && seen.has(valueKey(x))) return;
            if (c.binds) seen.add(valueKey(x));
            now.push(x);
            return;
          }
          const own = c.args[i] === sort;
          if (!own) for (const x of this.things(c.args[i]!).values.slice(0, 6)) fill(i + 1, left, [...args, x]);
          else for (let k = 1; k <= left; k++) for (const x of bySize[k] ?? []) fill(i + 1, left - k, [...args, x]);
        };
        fill(0, n - 1, []);
      }
      bySize.push(now);
      values.push(...now);
      if (!recursive) break;
    }
    return { values, all: !recursive };
  }

  /**
   * The things that a constructor builds from parts of other sorts, those with small parts first. What a part costs is
   * its size, and one more for each thing of the same size that comes before it: so a queue of three is tried long
   * before all queues of two are. All of them only if every part has an end and there was room for every choice.
   */
  private records(name: string, args: string[]): { values: Value[]; all: boolean } {
    const most = 2 * this.limit;
    const parts = args.map((a) => {
      const { values, all } = this.things(a);
      const before = new Map<number, number>();
      const priced = values.map((x) => {
        const size = all ? 0 : sizeOf(x);
        const n = before.get(size) ?? 0;
        before.set(size, n + 1);
        return { x, cost: size + n };
      });
      return { priced, all };
    });
    const dearest = parts.reduce((n, p) => n + Math.max(0, ...p.priced.map((x) => x.cost)), 0);
    const values: Value[] = [];
    let cut = false;
    const fill = (i: number, left: number, sofar: Value[]): void => {
      if (values.length >= most) {
        cut = true;
        return;
      }
      if (i === parts.length) {
        if (left === 0) values.push(build(this.theory, name, sofar));
        return;
      }
      for (const { x, cost } of parts[i]!.priced) if (cost <= left) fill(i + 1, left - cost, [...sofar, x]);
    };
    for (let cost = 0; cost <= dearest && !cut; cost++) fill(0, cost, []);
    return { values, all: !cut && parts.every((p) => p.all) };
  }

  // ---- things

  /** A value written as a closed thing, for the rules to match against. */
  asTerm(x: Value): Tm {
    if (typeof x === "number") return numeral(x);
    if (typeof x === "object" && "c" in x) return { tag: "fn", name: x.c, args: x.args.map((a) => this.asTerm(a)) };
    const name = `@${valueKey(x)}`;
    this.opaque.set(name, x);
    return { tag: "fn", name, args: [] };
  }
  /** The value of a thing, or undefined when it has a variable without a value or is not worked out by the theory. */
  value(t: Tm, env: Env = {}, fuel = { left: MAX_VALUE }): Value | undefined {
    this.pay(1);
    if (--fuel.left < 0) return undefined;
    if (t.tag === "var") return this.meant(t.name, env);
    const known = this.opaque.get(t.name);
    if (known !== undefined) return known;
    const n = numeralValue(t);
    if (n !== null) return n;
    const args: Value[] = [];
    for (const a of t.args) {
      const x = this.value(a, env, fuel);
      if (x === undefined) return undefined;
      args.push(x);
    }
    if (t.name === NEXT) return typeof args[0] === "number" ? inRange(args[0] + 1) : undefined;
    const f = this.theory.fns.get(t.name);
    if (!f) return undefined;
    if (f.constructor_) return build(this.theory, t.name, args);
    // Past what a number of this machine holds exactly, an answer would be a guess.
    if (f.compute) return inRange(f.compute(...args));
    const key = `${t.name} ${args.map(valueKey).join("|")}`;
    const before = this.results.get(key);
    if (before !== undefined) return before;
    if (args.some(tooLong)) return undefined;
    const plain: Tm = { tag: "fn", name: t.name, args: args.map((a) => this.asTerm(a)) };
    for (const e of f.equations) {
      const found = new Map<string, Tm>();
      if (!e.when && match(e.left, plain, freeVars(e.left), found)) {
        const x = this.value(substAll(found, e.right), {}, fuel);
        if (this.results.size > MAX_REMEMBERED) this.results.clear();
        if (x !== undefined) this.results.set(key, x);
        return x;
      }
    }
    return this.gives.get(t.name)?.get(args.map(valueKey).join("|"));
  }

  // ---- relations

  /** Whether a predicate holds of particular things. */
  related(pred: string, args: Value[]): Truth {
    const key = `${pred} ${args.map(valueKey).join("|")}`;
    const known = this.answers.get(key);
    if (known !== undefined) return known;
    const t = this.decide(pred, args);
    if (this.answers.size > MAX_REMEMBERED) this.answers.clear();
    // "Cannot tell" may only mean that this question had grown too long.
    if (t !== null) this.answers.set(key, t);
    return t;
  }
  private decide(pred: string, args: Value[]): Truth {
    const p = this.theory.preds.get(pred);
    if (!p) return null;
    this.pay(args.length);
    const own = p.decide?.(...args);
    if (own !== undefined) return own;
    if (args.some(tooLong)) return null;
    if (p.rules.length) {
      const table = this.tables()?.get(pred);
      if (table) return table.has(args.map(valueKey).join("|"));
      if (p.runs) {
        const { keys, all } = this.follow(pred, args.length > 1 ? args[0]! : null);
        const there = keys.has(valueKey(args[args.length - 1]!));
        if (there || all) return there;
      }
      const r = this.derive([{ tag: "atom", pred, args: args.map((a) => this.asTerm(a)) }]);
      return r.found.length ? true : r.all ? false : null;
    }
    const plain: Formula = { tag: "atom", pred, args: args.map((a) => this.asTerm(a)) };
    for (const d of this.theory.defs) {
      const found = new Map<string, Tm>();
      if (match(d.left, plain, freeVars(d.left), found)) return this.truth(substAll(found, d.right));
    }
    const table = this.holds.get(pred);
    return table ? table.has(args.map(valueKey).join("|")) : null;
  }

  /**
   * All relations of a world with finitely many things, worked out from below:
   * what the rules give from nothing, then what they give from that, until
   * nothing new comes. Null if some rule speaks about endlessly many things.
   */
  private tables(): Map<string, Set<string>> | null {
    if (this.relations) return this.relations.size ? this.relations : null;
    this.relations = new Map();
    const rules = [...this.theory.rules.values()];
    if (rules.length === 0 || !rules.every((r) => r.vars.every(([, s]) => this.things(s).all) && r.vars.reduce((n, [, s]) => n * this.things(s).values.length, 1) <= 300)) return null;
    const tables = new Map(rules.map((r) => [r.conclusion.pred, new Set<string>()]));
    for (let changed = true; changed; ) {
      changed = false;
      for (const r of rules) {
        const fill = (i: number, env: Record<string, Value>): void => {
          if (i < r.vars.length) return this.things(r.vars[i]![1]).values.forEach((x) => fill(i + 1, { ...env, [r.vars[i]![0]]: x }));
          const yes = r.premises.every((p) => {
            if (p.tag === "atom" && tables.has(p.pred)) return tables.get(p.pred)!.has(this.keyOf(p, env));
            return this.truth(p, env) === true;
          });
          const key = yes ? this.keyOf(r.conclusion, env) : "";
          const table = tables.get(r.conclusion.pred)!;
          if (yes && !table.has(key)) {
            table.add(key);
            changed = true;
          }
        };
        fill(0, {});
      }
    }
    return (this.relations = tables);
  }
  private keyOf = (a: Atom, env: Env): string => a.args.map((t) => valueKey(this.value(t, env)!)).join("|");

  /**
   * The states that a relation with `runs` leads to: every reachable state, or (with two places) every w with
   * `start ⟶* w`. They are looked for step by step, the nearest first, and each is looked at only once, so this comes to
   * an end wherever there are finitely many. Whatever is among them the rules do derive. `all` says that there are no
   * others: then every step from every one of them has been followed to a particular state, and none led out.
   */
  private follow(pred: string, start: Value | null): { values: Value[]; keys: Set<string>; all: boolean } {
    const key = `${pred} ${start === null ? "" : valueKey(start)}`;
    const before = this.followed.get(key);
    if (before) return before;
    const rules = rulesOf(this.theory, pred);
    const again = (r: LogicRule) => r.premises.find((p): p is Atom => p.tag === "atom" && p.pred === pred);
    const out = new Map<string, Value>();
    let all = true;
    /** What `to` can be when the other premises of a rule hold and `from` is x. */
    const through = (rule: LogicRule, from: Tm | null, x: Value | null, to: Tm): Value[] => {
      if (tooLong(x ?? undefined)) {
        all = false;
        return [];
      }
      this.pay(3 + (x === null ? 0 : writtenOut(x) / 4));
      const mark = `?${this.counter++}_`;
      const name = new Map(rule.vars.map(([y]): [string, Tm] => [y, v(mark + y)]));
      const s = solve(this.theory, from && x !== null ? [[substAll(name, from), this.asTerm(x)]] : [], () => 1);
      if (!s.ok) return [];
      const fits = this.agree(s.rest.map(([a, b]) => [substAll(s.subst, a), substAll(s.subst, b)]));
      if (fits !== true) {
        if (fits === null) all = false;
        return [];
      }
      const put = <E extends Formula | Tm>(e: E): E => substAll(s.subst, substAll(name, e));
      const others = this.derive(rule.premises.filter((p) => p !== again(rule)).map(put));
      if (!others.all) all = false;
      return others.found.flatMap((found) => {
        const y = this.value(substAll(found, put(to)));
        if (y !== undefined) return [y];
        // Something in it may be anything at all, or has no value here.
        all = false;
        return [];
      });
    };
    const enough = (n: number): boolean => {
      if (n <= MAX_FOLLOWED && !(this.asked && this.budget.left < 0)) return false;
      all = false;
      return true;
    };
    if (start === null) {
      const add = (xs: Value[]) => xs.forEach((x) => out.set(valueKey(x), x));
      for (const r of rules) if (!again(r)) add(through(r, null, null, r.conclusion.args[0]!));
      // A map goes on to what is added while it is gone through.
      for (const x of out.values()) {
        if (enough(out.size)) break;
        for (const r of rules) if (again(r)) add(through(r, again(r)!.args[0]!, x, r.conclusion.args[0]!));
      }
    } else {
      const places = new Map([[valueKey(start), start]]);
      for (const x of places.values()) {
        if (enough(places.size)) break;
        for (const r of rules) {
          const [from, to] = r.conclusion.args as [Tm, Tm];
          const on = again(r);
          for (const y of through(r, from, x, on ? on.args[0]! : to)) (on ? places : out).set(valueKey(y), y);
        }
      }
    }
    const r = { values: [...out.values()], keys: new Set(out.keys()), all };
    if (this.followed.size > MAX_RUNS_REMEMBERED) this.followed.clear();
    // Cut short by the budget of this question, the answer is of no use to the next.
    if (!this.spent()) this.followed.set(key, r);
    return r;
  }

  /** Finds every way to make facts hold by using the rules backwards. Variables in them are what is looked for. */
  derive(facts: Formula[]): { found: Map<string, Tm>[]; all: boolean } {
    const wanted = new Set(facts.flatMap((f) => [...freeVars(f)]));
    const found: Map<string, Tm>[] = [];
    let all = true;
    let steps = 0;
    // A search that goes on for ever must leave most of the time for trying small things.
    const least = this.budget.left - MAX_WORK / 8;
    const go = (goals: Formula[], so: Map<string, Tm>, depth: number): void => {
      if (found.length > 50 || ++steps > MAX_STEPS || depth > 60 || (this.asked && this.budget.left < Math.max(0, least))) {
        all = false;
        return;
      }
      const goal = goals[0];
      if (goal && this.grows) {
        // Backwards through steps that add up numbers a state can double with each of them.
        const size = partsOf(goal, MAX_GOAL);
        this.pay(size);
        if (size > MAX_GOAL) {
          all = false;
          return;
        }
      }
      if (!goal) {
        found.push(new Map([...wanted].map((x) => [x, so.get(x) ?? v(x)])));
        return;
      }
      const rules: LogicRule[] = goal.tag === "atom" ? rulesOf(this.theory, goal.pred) : [];
      if (goal.tag !== "atom" || rules.length === 0) {
        const t = freeVars(goal).size ? null : this.truth(goal);
        if (t === null) all = false;
        if (t === true) go(goals.slice(1), so, depth);
        return;
      }
      for (const rule of rules) {
        this.pay(3);
        const mark = `?${this.counter++}_`;
        const r = renamed(rule, (x) => mark + x);
        const s = solve(this.theory, r.conclusion.args.map((a, i): [Tm, Tm] => [a, goal.args[i]!]), () => 1, (x) => x.startsWith(mark) && rule.binders.includes(x.slice(mark.length)));
        if (!s.ok) continue;
        const fits = this.agree(s.rest.map(([a, b]) => [substAll(s.subst, a), substAll(s.subst, b)]));
        if (fits === false) continue;
        if (fits === null) {
          all = false;
          continue;
        }
        // What is put in goes into everything still to be shown, and the things in it grow on the way down.
        this.pay((r.premises.length + goals.length + so.size) * (4 + depth));
        const next = new Map([...so].map(([k, t]): [string, Tm] => [k, substAll(s.subst, t)]));
        for (const x of wanted) if (!next.has(x) && s.subst.has(x)) next.set(x, s.subst.get(x)!);
        go([...r.premises, ...goals.slice(1)].map((g) => substAll(s.subst, g)), next, depth + 1);
      }
    };
    go(facts, new Map(), 0);
    return { found, all };
  }

  /**
   * Whether equations that shapes alone do not settle hold, such as
   * `[x ↦ true]x = true` after a step by E-AppAbs. Where both sides are
   * particular things their values say so, exactly. Null if a variable is left
   * in one, or if one has no value here.
   */
  private agree(rest: [Tm, Tm][]): Truth {
    let sure = true;
    for (const [a, b] of rest) {
      const closed = !freeVars(a).size && !freeVars(b).size;
      const [x, y] = closed ? [this.value(a), this.value(b)] : [];
      if (x === undefined || y === undefined) sure = false;
      else if (valueKey(x) !== valueKey(y)) return false;
    }
    return sure ? true : null;
  }

  // ---- statements

  /** Starts a new question: the work of earlier ones no longer counts. Several worlds can share one budget. */
  fresh(budget: Budget = { left: MAX_WORK }): this {
    this.budget = budget;
    return this;
  }
  private pay(n: number): void {
    if (this.asked) this.budget.left -= n;
  }
  private spent = (): boolean => this.asked && this.budget.left < 0;

  /** Whether a statement holds when its variables stand for the given things. */
  truth(f: Formula, env: Env = {}): Truth {
    return this.asking(() => this.decideIn(f, env));
  }
  private asking<T>(run: () => T): T {
    const before = this.asked;
    this.asked = true;
    try {
      return run();
    } finally {
      this.asked = before;
    }
  }
  private decideIn(f: Formula, env: Env): Truth {
    if (--this.budget.left < 0) return null;
    switch (f.tag) {
      case "false":
        return false;
      case "atom": {
        const args = f.args.map((t) => this.value(t, env));
        return args.includes(undefined) ? null : this.related(f.pred, args as Value[]);
      }
      case "eq": {
        const [a, b] = [this.value(f.left, env), this.value(f.right, env)];
        return a === undefined || b === undefined ? null : valueKey(a) === valueKey(b);
      }
      case "not":
        return opposite(this.truth(f.body, env));
      case "and": {
        const a = this.truth(f.left, env);
        if (a === false) return false;
        const b = this.truth(f.right, env);
        return b === false ? false : a === null || b === null ? null : true;
      }
      case "or":
        return opposite(this.truth({ tag: "and", left: not(f.left), right: not(f.right) }, env));
      case "imp":
        return opposite(this.truth({ tag: "and", left: f.left, right: not(f.right) }, env));
      case "iff": {
        const [a, b] = [this.truth(f.left, env), this.truth(f.right, env)];
        return a === null || b === null ? null : a === b;
      }
      case "all":
        return opposite(this.search(f, env).truth);
      case "ex":
        return this.search(f, env).truth;
    }
  }

  /**
   * For `∃x. A`, looks for an x with A; for `∀x. A`, for an x without. `truth`
   * says whether there is one.
   */
  search(f: Quantified, env: Env): { truth: Truth; value?: Value } {
    const wanted = f.tag === "ex" ? f.body : not(f.body);
    return this.asking(() => this.lookFor(f, wanted, env));
  }
  private lookFor(f: Quantified, wanted: Formula, env: Env): { truth: Truth; value?: Value } {
    const { values, all } = this.candidates(f.v, f.sort, wanted, env);
    let unsure = !all;
    for (const x of values) {
      if (this.spent()) return { truth: null };
      const t = this.truth(wanted, { ...env, [f.v]: x });
      if (t === true) return { truth: true, value: x };
      if (t === null) unsure = true;
    }
    return { truth: unsure ? null : false };
  }

  /** The things worth trying for `x`: those that a fact in `f` about x allows, or else the small things of its sort. */
  private candidates(x: string, sort: string, f: Formula, env: Env): { values: Value[]; all: boolean } {
    const domain = this.things(sort);
    if (domain.all) return domain;
    const guesses: Value[] = [];
    const outer: Record<string, Value> = { ...this.named, ...env };
    delete outer[x];
    for (const c of needed(f, true, new Set())) {
      const { fact, hidden } = c;
      // Under another quantifier for the same name, x is not the x that is looked for.
      if (hidden.has(x) || !freeVars(fact).has(x)) continue;
      const visible = Object.fromEntries(Object.entries(outer).filter(([k]) => !hidden.has(k)));
      if (fact.tag === "eq") {
        const other = fact.left.tag === "var" && fact.left.name === x ? fact.right : fact.right.tag === "var" && fact.right.name === x ? fact.left : null;
        const y = other && this.value(other, visible);
        if (y !== null && y !== undefined) return { values: [y], all: true };
        continue;
      }
      if (fact.tag === "atom" && this.theory.preds.get(fact.pred)?.runs) {
        const known = this.alongRuns(x, fact, visible);
        if (known?.all) return known;
        if (known) guesses.push(...known.values);
      }
      if (fact.tag !== "atom" || rulesOf(this.theory, fact.pred).length === 0 || !fact.args.some((a) => freeVars(a).size > 0)) continue;
      // Only worth it when something else about the fact is known.
      if (fact.args.every((a) => a.tag === "var" && !(a.name in visible)) || [...freeVars(fact)].some((y) => tooLong(visible[y]))) continue;
      const put = new Map([...freeVars(fact)].map((y): [string, Tm] => [y, y in visible ? this.asTerm(visible[y]!) : v(`?${y}`)]));
      const asked = substAll(put, fact);
      const key = [(asked as Atom).pred, ...(asked as Atom).args.map(termKey)].join(" ");
      let r = this.solutions.get(key);
      if (!r) {
        r = this.derive([asked]);
        if (this.solutions.size > MAX_REMEMBERED) this.solutions.clear();
        // Cut short by the budget of this question, the answer is of no use to the next.
        if (!this.spent()) this.solutions.set(key, r);
      }
      const values = r.found.map((s) => this.value(s.get(`?${x}`)!));
      const known = values.filter((y) => y !== undefined);
      if (r.all && known.length === values.length) return { values: distinct(known), all: true };
      // Not all of them, but better guesses than small things in general.
      guesses.push(...known.slice(0, 10));
    }
    if (sort === NAT) {
      const last = this.lastNumberThatMatters(x, f, outer);
      if (last !== null) return { values: Array.from({ length: last + 1 }, (_, i) => i), all: true };
    }
    return guesses.length ? { values: distinct([...guesses, ...domain.values]), all: false } : domain;
  }

  /** What `x` can be in a fact such as `st(x, b) is reachable` or `st(2, 0) ⟶* x`, by following the steps. Null when it is not known where they start. */
  private alongRuns(x: string, fact: Atom, env: Env): { values: Value[]; all: boolean } | null {
    const start = fact.args.length > 1 ? this.value(fact.args[0]!, env) : null;
    if (start === undefined || tooLong(start ?? undefined) || [...freeVars(fact)].some((y) => tooLong(env[y]))) return null;
    const { values, all } = this.follow(fact.pred, start);
    const pattern = substAll(new Map([...freeVars(fact)].map((y): [string, Tm] => [y, Object.hasOwn(env, y) ? this.asTerm(env[y]!) : v(`?${y}`)])), fact.args[fact.args.length - 1]!);
    let sure = all;
    const found = values.flatMap((state) => {
      this.pay(1 + writtenOut(state) / 4);
      if (this.spent()) {
        sure = false;
        return [];
      }
      const s = solve(this.theory, [[pattern, this.asTerm(state)]], () => 1);
      const fits = s.ok && this.agree(s.rest.map(([a, b]) => [substAll(s.subst, a), substAll(s.subst, b)]));
      if (fits === false) return [];
      const y = s.ok && fits ? this.value(s.subst.get(`?${x}`) ?? v(`?${x}`)) : undefined;
      if (y === undefined) sure = false;
      return y === undefined ? [] : [y];
    });
    return { values: distinct(found), all: sure };
  }

  /**
   * A number from which on nothing about `x` changes any more, so that trying
   * the numbers up to it settles a question about all of them: "some m has
   * m + m = 7" is false because no m up to 8 has it. Known only for a
   * statement put together from =, ≤ and < between sums that hold x a fixed
   * number of times. Two such sides, a·x + b and c·x + d, stand in one and
   * the same order for every x beyond the difference of b and d. Null when it
   * cannot be told.
   */
  private lastNumberThatMatters(x: string, f: Formula, env: Env): number | null {
    const sides = (l: Tm, r: Tm): number | null => {
      const [a, b] = [this.linear(x, l, env), this.linear(x, r, env)];
      return a && b ? (a.times === b.times ? 0 : Math.abs(a.plus - b.plus) + 1) : null;
    };
    const both = (l: Formula, r: Formula): number | null => {
      const [a, b] = [this.lastNumberThatMatters(x, l, env), this.lastNumberThatMatters(x, r, env)];
      return a === null || b === null ? null : Math.max(a, b);
    };
    if (!freeVars(f).has(x)) return 0;
    let last: number | null = null;
    if (f.tag === "eq") last = f.sort === NAT ? sides(f.left, f.right) : null;
    else if (f.tag === "atom") last = (f.pred === "≤" || f.pred === "<") && f.args.length === 2 ? sides(f.args[0]!, f.args[1]!) : null;
    else if (f.tag === "not") last = this.lastNumberThatMatters(x, f.body, env);
    else if (f.tag === "and" || f.tag === "or" || f.tag === "imp" || f.tag === "iff") last = both(f.left, f.right);
    return last !== null && last <= MAX_TRIED ? last : null;
  }
  /** A number written as `times`·x + `plus`, everything else in it being known. */
  private linear(x: string, t: Tm, env: Env): { times: number; plus: number } | null {
    if (t.tag === "var" && t.name === x) return { times: 1, plus: 0 };
    if (!freeVars(t).has(x)) {
      const n = this.value(t, env);
      return typeof n === "number" ? { times: 0, plus: n } : null;
    }
    if (t.tag === "var") return null;
    const parts = t.args.map((a) => this.linear(x, a, env));
    const [a, b] = parts;
    if (!a || parts.includes(null)) return null;
    if (t.name === NEXT) return { times: a.times, plus: a.plus + 1 };
    if (!b) return null;
    if (t.name === "+") return { times: a.times + b.times, plus: a.plus + b.plus };
    if (t.name === "*" && (a.times === 0 || b.times === 0)) return { times: a.times * b.plus + b.times * a.plus, plus: a.plus * b.plus };
    return null;
  }
}

/** Lists of `count` numbers without end, those with a smaller sum first. */
function* bySum(count: number, sum?: number): Generator<number[]> {
  if (sum === undefined) for (let n = 0; ; n++) yield* bySum(count, n);
  else if (count <= 1) yield [sum];
  else for (let first = sum; first >= 0; first--) for (const rest of bySum(count - 1, sum - first)) yield [first, ...rest];
}
/** How many constructors that hold something a thing is built with; for a number, the number itself. */
const sizeOf = (x: Value): number => (typeof x === "number" ? x : typeof x === "object" && "c" in x && x.args.length ? 1 + x.args.reduce<number>((n, y) => n + (typeof y === "object" ? sizeOf(y) : 0), 0) : 0);
/** How much there is to go through in a thing written out as a term, where a number is so many signs: what looking at it costs. */
const writtenOut = (x: Value): number => (typeof x === "number" ? x : typeof x === "object" ? ("c" in x ? x.args : x.set).reduce<number>((n, y) => n + 1 + writtenOut(y), 0) : 0);
/** How many signs a statement has. Counting stops just above `limit`. */
function partsOf(f: Formula, limit: number): number {
  let n = 0;
  const todo: (Formula | Tm)[] = [f];
  for (let x = todo.pop(); x !== undefined && n <= limit; x = todo.pop()) {
    n++;
    if ("args" in x) todo.push(...x.args);
    else if ("body" in x) todo.push(x.body);
    else if ("left" in x) todo.push(x.left, x.right);
  }
  return n;
}
const distinct = (values: Value[]): Value[] => [...new Map(values.map((y) => [valueKey(y), y])).values()];
const opposite = (t: Truth): Truth => (t === null ? null : !t);

/** The relations and equalities that must hold for a statement to be true (or, for `truth` false, untrue), with the variables bound around them. */
function needed(f: Formula, truth: boolean, hidden: Set<string>): { fact: Formula; hidden: Set<string> }[] {
  switch (f.tag) {
    case "atom":
    case "eq":
      return truth ? [{ fact: f, hidden }] : [];
    case "not":
      return needed(f.body, !truth, hidden);
    case "and":
      return truth ? [...needed(f.left, true, hidden), ...needed(f.right, true, hidden)] : [];
    case "or":
      return truth ? [] : [...needed(f.left, false, hidden), ...needed(f.right, false, hidden)];
    case "imp":
      return truth ? [] : [...needed(f.left, true, hidden), ...needed(f.right, false, hidden)];
    case "ex":
    case "all":
      return truth === (f.tag === "ex") ? needed(f.body, truth, new Set([...hidden, f.v])) : [];
    default:
      return [];
  }
}

// ---- counterexamples

export interface Counterexample {
  /** What each for-all variable at the front of the statement stands for. */
  values: Record<string, Value>;
  /** The same, as text. */
  shown: Record<string, string>;
}

export const printValue = (w: World, x: Value): string => {
  if (typeof x === "string") return x;
  if (typeof x === "object" && "set" in x) return x.set.length ? `{${x.set.map((e) => printValue(w, e)).join(", ")}}` : "∅";
  return printTerm(w.theory, shown(w.theory, x, (y) => w.asTerm(y)));
};

/** The for-alls at the front of a statement, and what follows them. */
export function front(f: Formula): { vars: { name: string; sort: string }[]; body: Formula } {
  const vars: { name: string; sort: string }[] = [];
  while (f.tag === "all" && !vars.some((x) => x.name === (f as Quantified).v)) {
    vars.push({ name: f.v, sort: f.sort });
    f = f.body;
  }
  return { vars, body: f };
}

/**
 * Looks for things that make a for-all statement false. `null` with `all`
 * true means that there are none; with `all` false, that none turned up among
 * the small things there was time to try, so that it is not known.
 */
export function findCounterexample(theory: Theory, f: Formula, world?: World, budget: Budget = { left: MAX_WORK }): { found: Counterexample | null; all: boolean } {
  if (world) return searchIn(world, f, budget);
  const r = searchIn(new World(theory), f, budget);
  if (r.found || r.all) return r;
  const { vars } = front(f);
  // With only one thing to choose there is time to try larger ones.
  if (vars.length === 1) return budget.left < 0 ? r : searchIn(new World(theory, {}, undefined, undefined, 800), f, budget);
  // Two or three numbers at the front are often one state, and going through one number after the other does not get far from 0.
  // So they are tried together, by their sum. Each case found is one that was worked out, and "none" is never certain here.
  const other = vars.findIndex((x) => x.sort !== NAT);
  const numbers = other < 0 ? vars.length : other;
  for (const count of [2, 3]) if (numbers >= count) {
    const together = numbersTogether(new World(theory), f, vars.slice(0, count).map((x) => x.name));
    if (together) return { found: together, all: false };
  }
  return r;
}
/** The largest sum of a pair and of three numbers that are tried together. */
const MAX_SUM: Readonly<Record<number, number>> = { 2: 24, 3: 12 };
function numbersTogether(world: World, f: Formula, names: string[]): Counterexample | null {
  const body = names.reduce<Formula>((g) => (g as Quantified).body, f);
  const budget: Budget = { left: 2 * MAX_WORK };
  for (const numbers of bySum(names.length)) {
    if (budget.left < 0 || numbers.reduce((a, b) => a + b, 0) > MAX_SUM[names.length]!) return null;
    const chosen = Object.fromEntries(names.map((x, i): [string, Value] => [x, numbers[i]!]));
    const { found } = searchIn(world, body, budget, chosen);
    if (found) return found;
  }
  return null;
}
/** `chosen`: what the for-alls that stood before `f` stand for already. */
function searchIn(world: World, f: Formula, budget: Budget, chosen: Record<string, Value> = {}): { found: Counterexample | null; all: boolean } {
  world.fresh(budget);
  const values = { ...chosen };
  let now = f;
  let t: Truth = now.tag === "all" || !Object.keys(chosen).length ? null : opposite(world.truth(now, values));
  while (now.tag === "all" && !Object.hasOwn(values, now.v)) {
    const r = world.search(now, values);
    t = r.truth;
    if (r.truth !== true) return { found: null, all: r.truth === false };
    values[now.v] = r.value!;
    now = now.body;
  }
  if (t !== true) return { found: null, all: false };
  return { found: { values, shown: Object.fromEntries(Object.entries(values).map(([k, x]) => [k, printValue(world, x)])) }, all: false };
}

export type CounterexampleVerdict =
  | { ok: true; message: string }
  | { ok: false; condition: "incomplete" | "unreadable" | "not-for-all" | "if-part-false" | "still-true" | "cannot-tell"; message: string };

/** The statements about nothing in particular, such as P, that a statement mentions and no rule or definition settles. */
function lettersOf(theory: Theory, f: Formula, out = new Set<string>()): Set<string> {
  if (f.tag === "atom") {
    const p = theory.preds.get(f.pred);
    if (p && !p.args.length && !p.rules.length && !theory.defs.some((d) => d.about === f.pred)) out.add(f.pred);
  } else if ("body" in f) lettersOf(theory, f.body, out);
  else if (f.tag !== "eq" && "left" in f) [f.left, f.right].forEach((g) => lettersOf(theory, g, out));
  return out;
}

/** The things that can be named, and beside them the names that a theory with names has without end: x, y, x1. */
function namesToo(theory: Theory, scope: Scope): Scope {
  const isName = (n: string) => !!theory.sorts.get(theory.metavariables[baseName(n)] ?? "")?.names;
  return { sortOf: (n) => scope.sortOf(n) ?? (isName(n) ? theory.metavariables[baseName(n)] : undefined), names: [...(scope.names ?? []), ...Object.keys(theory.metavariables).filter(isName)], free: Object.keys(theory.metavariables).filter(isName) };
}

/** Checks a student's counterexample to a for-all statement: one thing for each variable at its front, as text, and "true" or "false" for each letter such as P. Never throws. */
export function checkCounterexample(theory: Theory, statement: string | Formula, answer: Readonly<Record<string, string>>, world = new World(theory)): CounterexampleVerdict {
  const no = (condition: Exclude<CounterexampleVerdict, { ok: true }>["condition"], message: string): CounterexampleVerdict => ({ ok: false, condition, message });
  let f: Formula;
  if (typeof statement === "string") {
    const r = parseStatement(theory, statement, world.scope());
    if (!r.ok) return no("unreadable", r.message);
    f = r.value;
  } else f = statement;
  const { vars, body } = front(f);
  // A letter such as P may be true or false, so choosing that is choosing a case too.
  const free = [...lettersOf(theory, f)].filter((x) => !world.holds.has(x)).sort();
  if (free.length) {
    const blank = free.find((x) => !answer || !Object.hasOwn(answer, x) || !["true", "false"].includes(answer[x]!));
    if (blank) return no("incomplete", `Say whether \`${blank}\` is true or false.`);
    world = new World(theory, world.elements, new Map([...world.holds, ...free.map((x): [string, Set<string>] => [x, new Set(answer[x] === "true" ? [""] : [])])]), world.gives, world.limit);
  }
  if (!vars.length && !free.length) return no("not-for-all", "A counterexample is for a statement that says something about every thing of a kind. This one does not start with a for-all.");
  world.fresh();
  const env: Record<string, Value> = {};
  // What was typed, as text and as it was read. The values call bound variables by other names, and nobody wrote those.
  const typed: Record<string, { text: string; thing: Tm }> = {};
  for (const x of vars) {
    const text = answer && Object.hasOwn(answer, x.name) ? answer[x.name] : undefined;
    if (typeof text !== "string" || !text.trim()) return no("incomplete", `Say what \`${x.name}\` is.`);
    const named = world.elements[x.sort]?.find((e) => e === text.trim());
    const r = named === undefined ? parseTerm(theory, text, x.sort, namesToo(theory, world.scope())) : null;
    if (r && !r.ok) return no("unreadable", `For \`${x.name}\`: ${r.message}`);
    if (r?.ok && tooLargeToType(r.value, "thing")) return no("unreadable", `For \`${x.name}\`: ${TYPED_TOO_LARGE("thing")}`);
    // A name such as x is one of its kind by itself: `λx:Bool. x` needs no world that has it.
    const value = named ?? (r?.ok ? world.value(r.value, Object.fromEntries([...freeVars(r.value)].map((n) => [n, n]))) : undefined);
    if (value === undefined) return no("unreadable", `\`${text.trim().slice(0, 40)}\` is not a particular thing that \`${x.name}\` can be.`);
    env[x.name] = value;
    // A thing of a small world and a set stay under their letter in the statement, where only things can be written.
    typed[x.name] = { text: text.trim().replace(/\s+/g, " "), thing: r?.ok && !(typeof value === "object" && "set" in value) ? r.value : v(x.name) };
  }
  const show = (g: Formula) => `\`${printStatement(theory, substAll(new Map(Object.entries(typed).map(([k, x]) => [k, x.thing])), g))}\``;
  const chosen = listed([...vars.map((x) => `\`${x.name}\` is \`${typed[x.name]!.text}\``), ...free.map((x) => `\`${x}\` is ${answer[x]}`)]);
  let rest = body;
  while (rest.tag === "imp") {
    if (world.truth(rest.left, env) === false)
      return no("if-part-false", `When ${chosen}, the if-part ${show(rest.left)} is false. The statement only speaks about things for which its if-part is true, so this does not show it wrong.`);
    rest = rest.right;
  }
  let t: Truth;
  try {
    t = world.truth(body, env);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    t = null;
  }
  if (t === false) return { ok: true, message: rest === body ? `When ${chosen}, the statement is false.` : `When ${chosen}, every if-part is true, but ${rest.tag === "false" ? "that is what the statement says cannot happen" : `${show(rest)} is false`}.` };
  if (t === true) return no("still-true", `When ${chosen}, the statement is still true.`);
  return no("cannot-tell", "This cannot be checked here. Try something smaller.");
}

// ---- worlds for abstract sorts and predicates

/**
 * Small worlds for a theory whose sorts or predicates are abstract: every one
 * of them when there are at most `limit`, or else `limit` different-looking
 * ones. `size` is how many things each abstract sort has.
 */
export function* smallWorlds(theory: Theory, size: number, limit = 300, seed = 1): Generator<World> {
  const elements: Record<string, string[]> = {};
  for (const s of theory.sorts.values()) if (!s.constructors && !s.setsOf && !s.names) elements[s.name] = Array.from({ length: size }, (_, i) => String.fromCharCode(97 + i));
  const probe = new World(theory, elements);
  const tuples = (sorts: string[]): string[] => sorts.reduce<string[][]>((all, s) => all.flatMap((t) => probe.things(s).values.slice(0, 8).map((x) => [...t, valueKey(x)])), [[]]).map((t) => t.join("|"));
  const preds = [...theory.preds.values()].filter((p) => !p.rules.length && !p.decide && !theory.defs.some((d) => d.about === p.name && d.left.tag === "atom" && d.left.args.every((a) => a.tag === "var")));
  const fns = [...theory.fns.values()].filter((f) => !f.constructor_ && !f.compute && !f.equations.length);
  const slots = [
    ...preds.flatMap((p) => tuples(p.args).map((at) => ({ of: p.name, at, options: 2, values: null as Value[] | null }))),
    ...fns.flatMap((f) => tuples(f.args).map((at) => ({ of: f.name, at, options: probe.things(f.result).values.length, values: probe.things(f.result).values }))),
  ];
  const total = slots.reduce((n, s) => n * s.options, 1);
  let random = seed;
  const next = (n: number) => {
    random = (Math.imul(random, 1103515245) + 12345) >>> 0;
    return (random >>> 8) % Math.max(1, n);
  };
  for (let i = 0; i < Math.min(total, limit); i++) {
    let code = i;
    const holds = new Map(preds.map((p) => [p.name, new Set<string>()]));
    const gives = new Map(fns.map((f) => [f.name, new Map<string, Value>()]));
    for (const s of slots) {
      const pick = total <= limit ? code % s.options : next(s.options);
      code = Math.floor(code / s.options);
      if (s.values) gives.get(s.of)!.set(s.at, s.values[pick]!);
      else if (pick) holds.get(s.of)!.add(s.at);
    }
    yield new World(theory, elements, holds, gives);
  }
}

/** The function symbols, predicates and sorts that a statement speaks about, also through rules and definitions. */
function spokenOf(theory: Theory, fs: readonly Formula[]): { symbols: Set<string>; sorts: Set<string> } {
  const symbols = new Set<string>();
  const sorts = new Set<string>();
  const visit = (f: Formula): void => {
    const quantified = (g: Formula): void => {
      if (g.tag === "all" || g.tag === "ex") sorts.add(g.sort);
      if ("body" in g) quantified(g.body);
      else if (g.tag !== "eq" && "left" in g) [g.left, g.right].forEach(quantified);
    };
    quantified(f);
    for (const x of symbolsIn(f)) {
      if (symbols.has(x)) continue;
      symbols.add(x);
      const d = theory.preds.get(x) ?? theory.fns.get(x);
      d?.args.forEach((a) => sorts.add(a));
      if (x.startsWith("=")) sorts.add(x.slice(1));
      for (const r of theory.preds.get(x)?.rules ?? []) theory.rules.get(r)!.premises.forEach(visit);
      for (const def of theory.defs) if (def.about === x) visit(def.right);
    }
  };
  fs.forEach(visit);
  return { symbols, sorts };
}

/**
 * A world in a sentence or two, for showing where a statement fails. With
 * `about`, only what those statements speak about is mentioned; `values` says
 * what the variables stand for.
 */
export function describeWorld(w: World, about?: Formula | readonly Formula[], values: Env = {}): string {
  const used = about ? spokenOf(w.theory, "tag" in about ? [about] : about) : null;
  const named = (x: string) => v(x.replace(/^@/, ""));
  const sorts = Object.entries(w.elements).filter(([s]) => !used || used.sorts.has(s)).map(([s, xs]) => `${xs.length === 1 ? "The only" : "The"} ${w.theory.sorts.get(s)![xs.length === 1 ? "one" : "many"]} ${xs.length === 1 ? "is" : "are"} ${listed(xs)}.`);
  const holds = [...w.holds].filter(([p]) => !used || used.symbols.has(p));
  // A letter such as P is just true or false; the others hold of some things and not of others.
  const letters = used ? holds.filter(([p]) => w.theory.preds.get(p)?.args.length === 0) : [];
  const relations = holds.filter((x) => !letters.includes(x));
  const facts = relations.flatMap(([p, set]) => [...set].map((at) => printStatement(w.theory, { tag: "atom", pred: p, args: at === "" ? [] : at.split("|").map(named) })));
  const none = used && relations.length === 1 ? `Nothing is so that \`${printStatement(w.theory, { tag: "atom", pred: relations[0]![0], args: w.theory.preds.get(relations[0]![0])!.args.map((_, i, all) => v(all.length === 1 ? "x" : ["x", "y", "z"][i] ?? `x${i}`)) })}\` holds.` : "No relation holds between any of them.";
  const gives = used ? [...w.gives].filter(([f]) => used.symbols.has(f)).flatMap(([f, table]) => [...table].map(([at, x]) => `\`${printTerm(w.theory, { tag: "fn", name: f, args: at === "" ? [] : at.split("|").map(named) })}\` is \`${printValue(w, x)}\``)) : [];
  const stands = Object.entries(values).map(([x, value]) => `\`${x}\` is \`${printValue(w, value)}\``);
  return [
    ...sorts,
    letters.length ? `${listed(letters.map(([p, set]) => `\`${p}\` is ${set.size ? "true" : "false"}`))}.` : "",
    relations.length ? (facts.length ? `What holds is ${listed(facts.map((f) => `\`${f}\``))}, and nothing else.` : none) : "",
    gives.length ? `${listed(gives)}.` : "",
    stands.length ? `Here ${listed(stands)}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Looks for a small world, and things in it, in which every given holds and the goal does not. */
export function findWorldAgainst(theory: Theory, state: { vars: { name: string; sort: string }[]; givens: { statement: Formula }[]; goal: Formula }, maxSize = 3, limit = 600): { world: World; values: Record<string, Value>; message: string } | null {
  const claim = state.givens.reduceRight<Formula>((f, g) => ({ tag: "imp", left: g.statement, right: f }), state.goal);
  const closed = state.vars.reduceRight<Formula>((f, x) => ({ tag: "all", v: x.name, sort: x.sort, body: f }), claim);
  const budget: Budget = { left: 2 * MAX_WORK };
  // Without abstract things, a larger world is the same world again.
  const sizes = [...theory.sorts.values()].some((s) => !s.constructors && !s.setsOf && !s.names) ? maxSize : 1;
  for (let size = 1; size <= sizes; size++) {
    for (const world of smallWorlds(theory, size, limit)) {
      const r = findCounterexample(theory, closed, world, budget);
      const found = closed.tag === "all" ? (r.found?.values ?? null) : world.truth(closed) === false ? {} : null;
      if (found) return { world, values: found, message: describeWorld(world, closed, found) };
      if (budget.left < 0) return null;
    }
  }
  return null;
}
