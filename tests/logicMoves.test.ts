// The one thing the proof checker must never do is accept a proof of something
// false. Here every move is tried by itself on random states, and truth is
// decided without the checker: in truth tables, in all small worlds of an
// abstract theory, and on small terms and numbers. logicProofs.test.ts does the
// same for whole proofs.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  applyMove,
  ARITH,
  checkProof,
  describeWorld,
  LOGIC,
  MOVES,
  movesThatFit,
  NUMBERS,
  openProblem,
  plainLogic,
  printStatement,
  RELATIONS,
  SETS,
  smallWorlds,
  wellScoped,
  World,
  type Problem,
  type ProofState,
  type Theory,
  type Value,
} from "../src/core/logic/index.ts";
import { all, atom, eq, fn, imp, v, type Tm } from "../src/core/logic/ast.ts";
import { FIXTURES } from "../testing/support/logicFixtures";
import { closed, disturb, problemFor, randomArgs, randomFormula, randomState, Rng, show, type Shape, type Vars } from "../testing/support/logicGen";

/** Statements P to S and nothing about things. */
const LETTERS_ONLY = plainLogic({ predicates: {} });
const seeds = fc.integer({ min: 0, max: 2 ** 30 });
/** Moves that always apply; the others are more interesting. */
const ALWAYS = new Set(["claim", "either", "byContradiction"]);
/** Tries moves on a state until one applies, or gives up. */
function randomMove(r: Rng, p: Problem): { move: string; args: object; left: ProofState[] } | null {
  const fitting = movesThatFit(p, p.state).map((m) => m.id).filter((id) => !ALWAYS.has(id) || r.chance(0.05));
  for (let i = 0; i < 5; i++) {
    const move = r.pick(r.chance(0.05) || !fitting.length ? [...MOVES.keys()] : fitting);
    for (let j = 0; j < 8; j++) {
      const args = randomArgs(r, p, p.state, move);
      const a = applyMove(p, p.state, move, args);
      if (!("condition" in a)) return { move, args, left: a.subgoals.map((g) => g.state) };
      expect(a.condition, `${move} ${JSON.stringify(args)}`).not.toBe("internal-error");
    }
  }
  return null;
}

/** Half of the time, a goal or a given on which induction on a derivation is possible. */
function aboutReaching(r: Rng, s: ProofState, shape: Shape): ProofState {
  if (r.chance(0.5)) return s;
  const [x, y] = [v("x"), v("y")];
  const about: Vars = [{ name: "x", sort: "Thing" }, { name: "y", sort: "Thing" }];
  const body = randomFormula(r, shape, about, 1 + r.int(2));
  if (r.chance(0.5)) return { ...s, goal: all("x", "Thing", all("y", "Thing", imp(atom("reaches", x, y), body))) };
  return { vars: about, givens: [{ name: "h1", statement: atom("reaches", x, y), from: "given" }, ...(r.chance(0.3) ? [{ name: "h2", statement: randomFormula(r, shape, about, 1), from: "given" as const }] : [])], goal: body };
}

/** Every world of the theory with one or two things, or a sample of them. */
const worlds = (theory: Theory, most: number) => [1, 2].flatMap((n) => [...smallWorlds(theory, n, most, n)]);

describe("each move is sound by itself: if all that it leaves is true in a world, so is what it started from", () => {
  const used = new Map<string, number>();
  let compared = 0;
  const check = (theory: Theory, ws: World[], state: ProofState, r: Rng) => {
    const p = problemFor(theory, state);
    const m = randomMove(r, p);
    if (!m) return;
    used.set(m.move, (used.get(m.move) ?? 0) + 1);
    for (const s of m.left) expect(wellScoped(s), `${m.move} ${JSON.stringify(m.args)} on ${show(theory, state)}`).toBe(true);
    const claim = closed(state);
    const rest = m.left.map(closed);
    for (const w of ws) {
      if (w.fresh().truth(claim) !== false) continue;
      if (rest.every((f) => w.fresh().truth(f) === true))
        expect.fail(`${m.move} ${JSON.stringify(m.args)} is unsound.\nFrom: ${show(theory, state)}\nLeaves: ${m.left.map((s) => show(theory, s)).join("\n        ")}\nIn: ${describeWorld(w)}`);
    }
  };

  it("on statements without for-all: checked against the whole truth table", async () => {
    const letters: Shape = { theory: LETTERS_ONLY, sorts: [], preds: ["P", "Q", "R"] };
    // One thing, because every kind has at least one.
    const table = [...smallWorlds(LETTERS_ONLY, 1, 16)];
    expect(table).toHaveLength(16);
    await fc.assert(fc.property(seeds, (seed) => void ((r) => check(LETTERS_ONLY, table, randomState(r, letters, [], 1 + r.int(2)), r))(new Rng(seed))), { numRuns: 4000 });
  });

  it("on statements about things and relations between them", async () => {
    const shape: Shape = { theory: LOGIC, sorts: ["Thing"], preds: ["A", "B", "Likes"], equalities: ["Thing"] };
    const ws = worlds(LOGIC, 40);
    const vars: Vars = [{ name: "x", sort: "Thing" }, { name: "y", sort: "Thing" }];
    await fc.assert(fc.property(seeds, (seed) => void ((r) => check(LOGIC, ws, randomState(r, shape, vars.slice(0, r.int(3)), 1 + r.int(2)), r))(new Rng(seed))), { numRuns: 4000 });
  });

  it("on a relation given by rules, with induction on it and inversion", async () => {
    const shape: Shape = { theory: RELATIONS, sorts: ["Thing"], preds: ["goes", "reaches", "reaches"], equalities: ["Thing"] };
    const ws = worlds(RELATIONS, 40);
    const vars: Vars = [{ name: "x", sort: "Thing" }, { name: "y", sort: "Thing" }, { name: "z", sort: "Thing" }];
    await fc.assert(fc.property(seeds, (seed) => void ((r) => check(RELATIONS, ws, aboutReaching(r, randomState(r, shape, vars.slice(0, r.int(4)), 1 + r.int(2)), shape), r))(new Rng(seed))), { numRuns: 4000 });
  });

  it("on sets and their definitions", async () => {
    const shape: Shape = { theory: SETS, sorts: ["Thing", "Set"], preds: ["∈", "⊆"], equalities: ["Set", "Thing"] };
    const ws = worlds(SETS, 1);
    const vars: Vars = [{ name: "x", sort: "Thing" }, { name: "A", sort: "Set" }, { name: "B", sort: "Set" }];
    await fc.assert(fc.property(seeds, (seed) => void ((r) => check(SETS, ws, randomState(r, shape, vars.slice(0, r.int(4)), 1 + r.int(2)), r))(new Rng(seed))), { numRuns: 4000 });
  });

  // Here there are endlessly many things, so a state counts as true when no small counterexample turns up. A move
  // that turned a false state into states without one would show up as a clear difference.
  // The states of the proofs are worked out once, for the first of the parts below; each part has its own time limit.
  let fromProofs: { bases: { p: Problem; state: ProofState }[]; shapes: Map<Theory, Shape>; sizes: Map<Theory, [World, World]> } | undefined;
  const setUp = () => {
    const bases = FIXTURES.filter((f) => f.theory === ARITH || f.theory === NUMBERS).flatMap((f) => {
      const o = openProblem(f);
      if (!o.ok) throw new Error(o.message);
      return checkProof(o.problem, f.proof).steps.map((s) => ({ p: o.problem, state: s.state }));
    });
    const shapes = new Map([ARITH, NUMBERS].map((t): [Theory, Shape] => [t, { theory: t, sorts: [], preds: [...t.preds.keys()], equalities: t === ARITH ? ["Term", "Term", "Nat", "Type"] : ["Nat"] }]));
    const sizes = new Map([ARITH, NUMBERS].map((t): [Theory, [World, World]] => [t, [new World(t, {}, undefined, undefined, 15), new World(t, {}, undefined, undefined, 40)]]));
    return { bases, shapes, sizes };
  };
  const PARTS = 6;
  it.each(Array.from({ length: PARTS }, (_, i) => i + 1))("on numbers and terms, starting from the states of real proofs with small changes, part %i of 6", (part) => {
    const { bases, shapes, sizes } = (fromProofs ??= setUp());
    fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const { p: base, state: s0 } = r.pick(bases);
        const { theory } = base;
        const shape = shapes.get(theory)!;
        const free: Vars = theory === ARITH ? [{ name: "t", sort: "Term" }, { name: "u", sort: "Term" }, { name: "n", sort: "Nat" }, { name: "T", sort: "Type" }] : [{ name: "n", sort: "Nat" }, { name: "m", sort: "Nat" }];
        const state: ProofState = r.chance(0.4) ? randomState(r, shape, free.filter(() => r.chance(0.6)), r.int(2)) : { ...s0, goal: disturb(r, shape, s0.goal, s0.vars), givens: s0.givens.filter(() => r.chance(0.8)).map((g) => ({ ...g, statement: disturb(r, shape, g.statement, s0.vars, 0.05) })) };
        if (theory === ARITH && r.chance(0.2)) {
          const built = () => fn(...(r.pick([["succ", r.pick([v("t"), v("u")])], ["pred", r.pick([v("t"), v("u")])], ["succ", fn("succ", v("t"))], ["true"], ["if", v("t"), v("u"), fn("true")]]) as [string, ...Tm[]]));
          state.vars = free;
          // Half of the time both sides have the same shape, which is what the move on equal parts needs.
          const side = () => r.pick([v("t"), v("u"), fn("true"), fn("succ", v("t"))]);
          const [outer, parts] = r.pick([["succ", 1], ["pred", 1], ["iszero", 1], ["if", 3]] as [string, number][]);
          const alike = () => fn(outer, ...Array.from({ length: parts }, side));
          const one = r.chance(0.5) ? alike : built;
          state.givens = [{ name: "e", statement: eq("Term", one(), one()), from: "given" }];
          state.goal = randomFormula(r, shape, free, 1);
        }
        const p = { ...base, state };
        const m = randomMove(r, p);
        if (!m) return;
        used.set(m.move, (used.get(m.move) ?? 0) + 1);
        const [small, larger] = sizes.get(theory)!;
        const before = standing(p, small, state, 400);
        if (!before.fails) return;
        const after = m.left.map((s) => standing(p, larger, s, 3000));
        if (after.some((a) => a.fails)) return void compared++;
        if (after.some((a) => a.unsure)) return;
        expect.fail(`${m.move} ${JSON.stringify(m.args)} looks unsound.\nFrom: ${show(theory, state)}\nwhich fails for ${JSON.stringify(before.fails)}\nLeaves: ${m.left.map((s) => show(theory, s)).join("\n        ")}`);
      }),
      { numRuns: 1500 / PARTS },
    );
    if (part === PARTS) expect(compared).toBeGreaterThan(120);
  });

  it("together these tried every move many times", () => {
    for (const id of MOVES.keys()) expect(used.get(id) ?? 0, id).toBeGreaterThan(5);
  });
});
/**
 * Tries small things for the variables of a state. `fails`: some make every
 * given true and the goal false. `unsure`: for some it cannot be decided.
 */
function standing(p: Problem, w: World, s: ProofState, most: number): { fails: Record<string, Value> | null; unsure: boolean } {
  const facts = [...p.lemmas.values()].map((l) => printStatement(p.theory, l.statement));
  // A cited fact is true, though deciding that would take looking at everything.
  const givens = s.givens.filter((g) => !facts.includes(printStatement(p.theory, g.statement)));
  let left = most;
  let unsure = false;
  const go = (i: number, env: Record<string, Value>): Record<string, Value> | null => {
    const x = s.vars[i];
    if (x) {
      for (const value of w.things(x.sort).values) {
        const r = go(i + 1, { ...env, [x.name]: value });
        if (r || left <= 0) return r;
      }
      return null;
    }
    if (--left <= 0) unsure = true;
    let sure = true;
    for (const g of givens) {
      const t = w.fresh().truth(g.statement, env);
      if (t === false) return null;
      if (t === null) sure = false;
    }
    const t = w.fresh().truth(s.goal, env);
    if (t === true) return null;
    if (t === false && sure) return env;
    unsure = true;
    return null;
  };
  return { fails: go(0, {}), unsure };
}
