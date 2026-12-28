// Facts about numbers that need no proof steps of their own.
//
// `follows` decides whether a goal about numbers follows from known facts by
// adding, comparing and multiplying out. It knows that numbers are whole and
// never negative, and what +, ·, max, ≤, < and = mean. Everything else (a
// product of two unknowns, `size(t)`) is taken as an unknown number, the same
// one wherever it is written the same way. So a "yes" is always right, while
// "no" can also mean that the fact needs an induction, a definition, or is too
// large for the limits below.
import { exactEq, NAT, peel, type Formula, type Tm } from "./ast";

/** A sum of products of unknowns with whole coefficients: product (names joined) to coefficient; "" is the constant. */
type Poly = Map<string, number>;
/** Sum ≥ 0. */
type Fact = Poly;

const MAX_CASES = 128;
const MAX_FACTS = 300;
const MAX_TERMS = 200;
const MAX_WORK = 60_000;
const MAX_COEFFICIENT = 2 ** 40;

/** Raised when a limit is reached; the answer is then "no". */
class TooHard extends Error {}

const checked = (n: number): number => {
  if (Math.abs(n) > MAX_COEFFICIENT) throw new TooHard();
  return n;
};
function plus(a: Poly, b: Poly, times = 1): Poly {
  const out = new Map(a);
  for (const [k, c] of b) {
    const n = checked((out.get(k) ?? 0) + checked(c * times));
    if (n === 0) out.delete(k);
    else out.set(k, n);
  }
  if (out.size > MAX_TERMS) throw new TooHard();
  return out;
}
const constant = (n: number): Poly => (n === 0 ? new Map() : new Map([["", n]]));
function multiply(a: Poly, b: Poly): Poly {
  let out: Poly = new Map();
  for (const [x, c] of a) {
    const row: Poly = new Map();
    for (const [y, d] of b) row.set([...x.split("|"), ...y.split("|")].filter((s) => s !== "").sort().join("|"), checked(c * d));
    out = plus(out, row);
  }
  return out;
}

/** One way things can be: facts that hold together. */
type Case = Fact[];

export interface NumberFact {
  /** What to call the fact when it turns out to be needed. */
  name: string;
  statement: Formula;
}

/** Whether a statement is about numbers only: = on numbers, ≤, <, contradiction, and their opposites. */
export function isNumberFact(f: Formula): boolean {
  if (f.tag === "not") return f.body.tag !== "not" && f.body.tag !== "and" && isNumberFact(f.body);
  if (f.tag === "and") return isNumberFact(f.left) && isNumberFact(f.right);
  return f.tag === "false" || (f.tag === "eq" && f.sort === NAT) || (f.tag === "atom" && (f.pred === "≤" || f.pred === "<"));
}

class Reading {
  /** The unknowns met so far; an unknown's name is its place in this list. */
  private unknowns: Tm[] = [];
  private maxima = new Map<string, [Poly, Poly]>();
  private name(t: Tm): string {
    let i = this.unknowns.findIndex((u) => exactEq(u, t));
    if (i < 0) i = this.unknowns.push(t) - 1;
    return `u${i}`;
  }
  poly(t: Tm): Poly {
    const { base, k } = peel(t);
    if (k > 0) return plus(this.poly(base), constant(k));
    if (t.tag === "fn") {
      if (t.name === "0") return new Map();
      if (t.name === "+") return plus(this.poly(t.args[0]!), this.poly(t.args[1]!));
      if (t.name === "*") return multiply(this.poly(t.args[0]!), this.poly(t.args[1]!));
      if (t.name === "max") {
        const id = this.name(t);
        if (!this.maxima.has(id)) this.maxima.set(id, [this.poly(t.args[0]!), this.poly(t.args[1]!)]);
      }
    }
    return new Map([[this.name(t), 1]]);
  }
  /** The ways a statement can be true (or, for `truth` false, can be untrue). */
  cases(f: Formula, truth: boolean): Case[] {
    if (f.tag === "not") return this.cases(f.body, !truth);
    if (f.tag === "false") return truth ? [] : [[]];
    if (f.tag === "and") {
      const [a, b] = [this.cases(f.left, truth), this.cases(f.right, truth)];
      return truth ? both(a, b) : [...a, ...b];
    }
    const [l, r] = f.tag === "eq" ? [f.left, f.right] : f.tag === "atom" ? [f.args[0]!, f.args[1]!] : [];
    const [a, b] = [this.poly(l!), this.poly(r!)];
    // d ≥ 0 says a ≤ b; d - 1 ≥ 0 says a < b.
    const atMost = (x: Poly, y: Poly) => plus(y, x, -1);
    const less = (x: Poly, y: Poly) => plus(atMost(x, y), constant(-1));
    if (f.tag === "eq") return truth ? [[atMost(a, b), atMost(b, a)]] : [[less(a, b)], [less(b, a)]];
    if ((f as { pred?: string }).pred === "<") return truth ? [[less(a, b)]] : [[atMost(b, a)]];
    return truth ? [[atMost(a, b)]] : [[less(b, a)]];
  }
  /** What max means: it is one of its two numbers, and the other is no larger. */
  aboutMaxima(): Case[][] {
    return [...this.maxima].map(([id, [a, b]]) => {
      const m: Poly = new Map([[id, 1]]);
      const is = (x: Poly, other: Poly): Case => [plus(m, x, -1), plus(x, m, -1), plus(x, other, -1)];
      return [is(a, b), is(b, a)];
    });
  }
}
const both = (a: Case[], b: Case[]): Case[] => {
  if (a.length * b.length > MAX_CASES) throw new TooHard();
  return a.flatMap((x) => b.map((y) => [...x, ...y]));
};

const keyOf = (f: Poly): string => [...f].map(([k, c]) => `${k}:${c}`).sort().join(",");
const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** Divides out what the unknowns' coefficients share. The unknowns are whole numbers, so the constant may be rounded down. */
function tighten(f: Fact): Fact {
  let g = 0;
  for (const [k, c] of f) if (k !== "") g = gcd(g, c);
  if (g <= 1) return f;
  const out: Fact = new Map();
  for (const [k, c] of f) {
    const n = k === "" ? Math.floor(c / g) : c / g;
    if (n !== 0) out.set(k, n);
  }
  return out;
}

/**
 * `f` with a number put for one of its unknowns. A product of unknowns counts
 * as an unknown of its own; the number is put inside products only where they
 * stay as simple as they were (`c · k` with 2 for `c`).
 */
function putFor(f: Poly, unknown: string, value: Poly): Poly {
  const inside = !unknown.includes("|") && value.size <= 1 && [...value.keys()].every((k) => !k.includes("|"));
  let out: Poly = new Map();
  for (const [k, c] of f) {
    let part: Poly = new Map([["", c]]);
    for (const u of k === "" ? [] : inside ? k.split("|") : [k]) part = multiply(part, u === unknown ? value : new Map([[u, 1]]));
    out = plus(out, part);
  }
  return out;
}

/**
 * One equality `e = 0` used up: the unknown to replace, and the whole number
 * it is, written with the others. With no unknown counted once (`2a = 3b`),
 * a new unknown `fresh` stands for a whole number that makes the others count
 * for less, and the next round goes on from there.
 */
function solve(e: Poly, fresh: string): { unknown: string; value: Poly } {
  const [unknown, n] = [...e].filter(([k]) => k !== "").reduce((a, b) => (Math.abs(b[1]) < Math.abs(a[1]) ? b : a));
  const value: Poly = new Map();
  for (const [k, c] of e) {
    const q = Math.floor(c / n);
    if (k !== unknown && q !== 0) value.set(k, -q);
  }
  if (Math.abs(n) > 1) value.set(fresh, 1);
  return { unknown, value };
}

/**
 * Whether the facts contradict each other. Removes the unknowns one at a time
 * by adding facts together, after using up what is equal to something: from
 * `c = k + k` and `c = 7` adding alone only learns that k lies between 3 and
 * 4, while `k + k = 7` cannot be.
 */
function impossible(facts: Case, budget: { work: number }): boolean {
  const names = new Set(facts.flatMap((f) => [...f.keys()].filter((k) => k !== "")));
  let now: Fact[] = [];
  const seen = new Set<string>();
  let clash = false;
  const add = (to: Fact[], f0: Fact) => {
    const f = tighten(f0);
    if ([...f.keys()].every((k) => k === "")) {
      if ((f.get("") ?? 0) < 0) clash = true;
      return;
    }
    const key = keyOf(f);
    if (seen.has(key)) return;
    seen.add(key);
    if (to.length >= MAX_FACTS) throw new TooHard();
    to.push(f);
  };
  for (const f of facts) add(now, f);
  for (const u of names) add(now, new Map([[u, 1]]));
  for (let round = 0; !clash; round++) {
    // f ≥ 0 and -f ≥ 0 together say f = 0.
    const equal = now.filter((f) => seen.has(keyOf(plus(new Map(), f, -1))));
    if (!equal.length) break;
    budget.work += now.length;
    if (budget.work > MAX_WORK) throw new TooHard();
    // The one with the fewest unknowns goes first: a plain `c = 7` reaches into products.
    const unknownsIn = (f: Fact): number => f.size - Number(f.has(""));
    const { unknown, value } = solve(equal.reduce((a, b) => (unknownsIn(b) < unknownsIn(a) ? b : a)), `t${round}`);
    const before = now;
    now = [];
    seen.clear();
    for (const f of before) add(now, putFor(f, unknown, value));
  }
  const unknowns = new Set(now.flatMap((f) => [...f.keys()].filter((k) => k !== "")));
  while (!clash && unknowns.size) {
    // The unknown that makes the fewest new facts goes first.
    let pick = "";
    let least = Infinity;
    for (const u of unknowns) {
      const up = now.filter((f) => (f.get(u) ?? 0) > 0).length;
      const down = now.filter((f) => (f.get(u) ?? 0) < 0).length;
      if (up * down - up - down < least) [pick, least] = [u, up * down - up - down];
    }
    unknowns.delete(pick);
    const up = now.filter((f) => (f.get(pick) ?? 0) > 0);
    const down = now.filter((f) => (f.get(pick) ?? 0) < 0);
    now = now.filter((f) => !f.has(pick));
    for (const a of up) {
      for (const b of down) {
        if (++budget.work > MAX_WORK) throw new TooHard();
        const [x, y] = [a.get(pick)!, -b.get(pick)!];
        const g = gcd(x, y);
        const scaled: Poly = new Map([...a].map(([k, c]) => [k, checked(c * (y / g))]));
        add(now, plus(scaled, b, x / g));
        if (clash) return true;
      }
    }
  }
  return clash;
}

function refutes(facts: NumberFact[], goal: Formula, budget: { work: number }): boolean {
  try {
    const r = new Reading();
    let ways = r.cases(goal, false);
    for (const f of facts) ways = both(ways, r.cases(f.statement, true));
    for (const m of r.aboutMaxima()) ways = both(ways, m);
    return ways.every((w) => impossible(w, budget));
  } catch (e) {
    if (e instanceof TooHard) return false;
    throw e;
  }
}

/** Small enough that every choice for a few unknowns can be tried. */
const TRIED = [0, 1, 2, 3, 4, 5];
const MOST_UNKNOWNS = 4;
/**
 * For a goal that `follows` does not give: whether that may only be because a
 * product of unknowns (`n · n`) is in it, which `follows` knows nothing about.
 * It is not so when small numbers make every fact true and the goal false:
 * then the goal does not follow, whatever is used.
 */
export function stoppedByProduct(facts: NumberFact[], goal: Formula): boolean {
  if (!isNumberFact(goal)) return false;
  try {
    const r = new Reading();
    let ways = r.cases(goal, false);
    for (const f of facts.filter((x) => isNumberFact(x.statement)).slice(-60)) ways = both(ways, r.cases(f.statement, true));
    for (const m of r.aboutMaxima()) ways = both(ways, m);
    const products = new Set(ways.flat().flatMap((f) => [...f.keys()]));
    if (![...products].some((k) => k.includes("|"))) return false;
    const unknowns = [...new Set([...products].flatMap((k) => (k === "" ? [] : k.split("|"))))];
    if (unknowns.length > MOST_UNKNOWNS) return true;
    for (let n = 0; n < TRIED.length ** unknowns.length; n++) {
      const value = new Map(unknowns.map((u, i) => [u, TRIED[Math.floor(n / TRIED.length ** i) % TRIED.length]!]));
      const sum = (f: Fact) => [...f].reduce((s, [k, c]) => s + (k === "" ? c : k.split("|").reduce((p, u) => p * value.get(u)!, c)), 0);
      if (ways.some((w) => w.every((f) => sum(f) >= 0))) return false;
    }
    return true;
  } catch (e) {
    if (e instanceof TooHard) return false;
    throw e;
  }
}

/**
 * Whether `goal` follows from `facts` as described at the top of this file.
 * If it does, `used` names facts that are enough by themselves (none of them
 * can be left out). Facts that are not about numbers are ignored.
 */
export function follows(facts: NumberFact[], goal: Formula): { ok: true; used: string[] } | { ok: false } {
  if (!isNumberFact(goal)) return { ok: false };
  const usable = facts.filter((f) => isNumberFact(f.statement)).slice(-60);
  const budget = { work: 0 };
  if (!refutes(usable, goal, budget)) return { ok: false };
  let needed = usable;
  for (const f of usable) {
    const fewer = needed.filter((x) => x !== f);
    if (budget.work < MAX_WORK / 2 && refutes(fewer, goal, budget)) needed = fewer;
  }
  return { ok: true, used: needed.map((f) => f.name) };
}

