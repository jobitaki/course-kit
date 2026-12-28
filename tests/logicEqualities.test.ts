// Simple arithmetic with equalities among the facts:
// `c = k + k` and `c = 7` cannot both hold, because 7 is not twice anything.
// Everything here is compared with trying numbers, by an evaluator of its own.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { follows } from "../src/core/logic/numbers.ts";
import { NUMBERS, parseStatement } from "../src/core/logic/index.ts";

const VARS = ["c", "k", "m", "n"] as const;
type Env = Record<(typeof VARS)[number], number>;
const read = (s: string) => {
  const f = parseStatement(NUMBERS, s, { names: [...VARS], sortOf: (x) => ((VARS as readonly string[]).includes(x) ? "Nat" : undefined) });
  if (!f.ok) throw new Error(`${s}: ${f.message}`);
  return f.value;
};
const from = (facts: string[], goal: string) => follows(facts.map((f, i) => ({ name: `h${i}`, statement: read(f) })), read(goal));

describe("arithmetic uses up what is equal first", () => {
  it("proves the steps that were refused, whichever way round they are written", () => {
    for (const facts of [["c = k + k", "c = 7"], ["7 = c", "k + k = c"], ["c = k + k", "c = m + m + 1"], ["c = k + k + k", "c + 1 = m + m + m"], ["n = c + 1", "c = k + k", "n = 8"], ["2 · k = c", "c = 2 · m + 1"]]) {
      expect(from(facts, "⊥"), facts.join(", ")).toMatchObject({ ok: true, used: facts.map((_, i) => `h${i}`) });
      for (let i = 0; i < facts.length; i++) expect(from(facts.filter((_, j) => j !== i), "⊥").ok, `without ${facts[i]}`).toBe(false);
    }
    expect(from(["c = k + k"], "¬(c = 7)").ok).toBe(true);
    expect(from(["c = k + k"], "¬(c = 8)").ok).toBe(false);
    expect(from(["2 · k = 3 · m", "m = 2 · n + 1"], "⊥").ok).toBe(true);
    expect(from(["2 · k = 3 · m", "m = 2 · n"], "k = 3 · n").ok).toBe(true);
  });

  it("puts the number in products too, and only where that is right", () => {
    expect(from(["c = 2", "n = c · k"], "n = k + k").ok).toBe(true);
    expect(from(["c = 2", "n = c · k"], "¬(n = 7)").ok).toBe(true);
    expect(from(["c = 2", "n = c · k"], "n = k").ok).toBe(false);
    expect(from(["c = c · c"], "c = 1").ok).toBe(false);
    expect(from(["c = c · c", "c = 3"], "⊥").ok).toBe(true);
    expect(from(["c + c = k · m", "k = m"], "⊥").ok).toBe(false);
  });

  // Statements with their own meaning, for the comparison.
  const N = 9;
  const envs: Env[] = [];
  for (let c = 0; c <= N; c++) for (let k = 0; k <= N; k++) for (let m = 0; m <= N; m++) for (let n = 0; n <= N; n++) envs.push({ c, k, m, n });
  const sum = (products: boolean) =>
    fc
      .tuple(fc.array(fc.tuple(fc.integer({ min: 1, max: 4 }), fc.constantFrom(...VARS), products ? fc.option(fc.constantFrom(...VARS), { freq: 3 }) : fc.constant(null)), { maxLength: 2 }), fc.nat(9))
      .map(([parts, k]) => ({
        text: [...parts.map(([a, x, y]) => [...(a > 1 ? [String(a)] : []), x, ...(y ? [y] : [])].join(" · ")), ...(k || !parts.length ? [String(k)] : [])].join(" + "),
        at: (e: Env) => parts.reduce((s, [a, x, y]) => s + a * e[x] * (y ? e[y] : 1), k),
      }));
  const fact = (ops: string[], products: boolean) =>
    fc.tuple(sum(products), fc.constantFrom(...ops), sum(products)).map(([l, op, r]) => ({
      text: op === "≠" ? `¬(${l.text} = ${r.text})` : `${l.text} ${op} ${r.text}`,
      at: (e: Env) => (op === "=" ? l.at(e) === r.at(e) : op === "≠" ? l.at(e) !== r.at(e) : op === "<" ? l.at(e) < r.at(e) : l.at(e) <= r.at(e)),
    }));

  it.each([false, true])("never proves what some numbers refute (products: %s)", async (products) => {
    let proved = 0;
    const defined = fc.tuple(fc.constantFrom(...VARS), sum(products)).map(([x, r]) => ({ text: `${x} = ${r.text}`, at: (e: Env) => e[x] === r.at(e) }));
    const problem = fc.tuple(fc.array(fc.oneof({ weight: 3, arbitrary: defined }, fact(["=", "=", "≤", "<", "≠"], products)), { minLength: 1, maxLength: 4 }), fact(["=", "≤", "<", "≠"], products));
    await fc.assert(
      fc.property(problem, ([facts, goal]) => {
        if (!from(facts.map((f) => f.text), goal.text).ok) return;
        proved++;
        const e = envs.find((v) => facts.every((f) => f.at(v)) && !goal.at(v));
        expect(e, `${facts.map((f) => f.text).join(", ")} ⊢ ${goal.text}`).toBeUndefined();
      }),
      { numRuns: 1500 },
    );
    expect(proved).toBeGreaterThan(100);
  });

  it("says no whenever the facts are made from numbers that the goal is false of", async () => {
    // At most 3 · 5 · 6: a statement is not read with a number above 100 in it.
    const at = fc.record({ c: fc.nat(6), k: fc.nat(6), m: fc.nat(6), n: fc.nat(6) });
    const term = fc.array(fc.tuple(fc.integer({ min: 1, max: 5 }), fc.constantFrom(...VARS)), { minLength: 1, maxLength: 3 });
    const value = (t: [number, keyof Env][], e: Env) => t.reduce((s, [a, x]) => s + a * e[x], 0);
    const text = (t: [number, keyof Env][]) => t.map(([a, x]) => `${a} · ${x}`).join(" + ");
    await fc.assert(
      fc.property(at, fc.array(term, { minLength: 1, maxLength: 4 }), (e, terms) => {
        const facts = terms.map((t) => `${text(t)} = ${value(t, e)}`);
        expect(from(facts, "⊥").ok, facts.join(", ")).toBe(false);
        expect(from(facts, `¬(c = ${e.c})`).ok).toBe(false);
      }),
      { numRuns: 1500 },
    );
  });

  it("is exact, both ways, for one equality of two unknowns", async () => {
    // All coefficients are positive, so trying numbers up to the total is a decision.
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }), fc.nat(40), (a, b, total) => {
        let possible = false;
        for (let k = 0; k <= total; k++) for (let m = 0; m <= total; m++) possible ||= a * k + b * m === total;
        expect(from([`c = ${a} · k + ${b} · m`, `c = ${total}`], "⊥").ok, `${a}k + ${b}m = ${total}`).toBe(!possible);
      }),
      { numRuns: 1500 },
    );
  });
});
