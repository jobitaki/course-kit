// Whole proofs, random and damaged ones: nothing false is ever accepted.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  checkProof,
  findCounterexample,
  findProof,
  findWorldAgainst,
  openProblem,
  plainLogic,
  smallWorlds,
  type Problem,
} from "../src/core/logic/index.ts";
import { FIXTURES } from "../testing/support/logicFixtures";
import { closed, disturb, mutateProof, problemFor, randomState, Rng, show, type Shape } from "../testing/support/logicGen";

/** Statements P to S and nothing about things. */
const LETTERS_ONLY = plainLogic({ predicates: {} });
const seeds = fc.integer({ min: 0, max: 2 ** 30 });

describe("whole proofs", () => {
  const LETTERS: Shape = { theory: LETTERS_ONLY, sorts: [], preds: ["P", "Q", "R"] };
  // One thing, because every kind has at least one.
  const table = [...smallWorlds(LETTERS_ONLY, 1, 16)];

  it("a statement built from and, or, not, if-then with an accepted proof is true in every row, and the prover finds a proof for most that are", async () => {
    let [proved, tautologies] = [0, 0];
    await fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const state = randomState(r, LETTERS, [], 1 + r.int(2));
        const p: Problem = { ...problemFor(LETTERS_ONLY, state), autoClose: r.chance(0.5) };
        const always = table.every((w) => w.truth(closed(state)) === true);
        const found = findProof(p, 800, r.shuffle);
        if (always) tautologies++;
        if (!found) return;
        const report = checkProof(p, found.proof);
        expect(report.status, show(LETTERS_ONLY, state)).toBe("proved");
        expect(always, show(LETTERS_ONLY, state)).toBe(true);
        proved++;
        // The same proof, changed at random, for a goal changed at random.
        for (let i = 0; i < 6; i++) {
          const other = { ...p, state: { ...state, goal: disturb(r, LETTERS, state.goal, []) } };
          const m = found.proof && mutateProof(r, other, found.proof, report.steps.map((s) => s.state));
          if (checkProof(other, m).status === "proved") expect(table.every((w) => w.truth(closed(other.state)) === true), `${show(LETTERS_ONLY, other.state)} ${JSON.stringify(m)}`).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
    expect(proved).toBeGreaterThan(100);
    // About 97 in 100 with this much fuel. This is about how useful the prover is, not about soundness.
    expect(proved / tautologies).toBeGreaterThan(0.85);
  });

  /** False statements close to the ones the fixtures prove. */
  const FALSE: Record<string, string[]> = {
    "and distributes over or": ["P ∧ (Q ∨ R) ⇔ (P ∨ Q) ∧ (P ∨ R)", "P ∨ (Q ∧ R) ⇔ (P ∧ Q) ∨ (P ∧ R)"],
    contrapositive: ["(P ⇒ Q) ⇒ (¬P ⇒ ¬Q)", "(P ⇒ Q) ⇒ (Q ⇒ P)"],
    "contrapositive, the direction that needs a contradiction": ["(¬Q ⇒ ¬P) ⇒ (Q ⇒ P)"],
    "one for all gives, for each, one": ["(∀x : Thing. ∃y : Thing. Likes(x, y)) ⇒ (∃y : Thing. ∀x : Thing. Likes(x, y))", "(∃y : Thing. ∀x : Thing. Likes(x, y)) ⇒ (∀x : Thing. ∀y : Thing. Likes(x, y))"],
    "subset is transitive": ["∀A, B, C : Set. A ⊆ B ⇒ B ⊆ C ⇒ C ⊆ A", "∀A, B, C : Set. A ⊆ B ⇒ A ⊆ C ⇒ B ⊆ C"],
    "twice the sum of the first numbers": ["∀n : Nat. 2 · sum(n) = n · n + 1", "∀n : Nat. sum(n) = n · (n + 1)"],
    "a term has no more constants than its size": ["∀t : Term. size(t) ≤ |consts(t)|", "∀t : Term. |consts(t)| < size(t)", "∀t : Term. |consts(t)| ≤ 2"],
    "depth is at most size": ["∀t : Term. size(t) ≤ depth(t)", "∀t : Term. depth(t) < size(t)"],
    "numeric values are values": ["∀t : Term. t is a value ⇒ t is a numeric value"],
    "numeric values do not step": ["∀t, u : Term. t is a value ⇒ t ⟶ u", "∀t, u : Term. t is a numeric value ⇒ ¬(u ⟶ t)"],
    "values are normal forms": ["∀t : Term. (¬∃u : Term. t ⟶ u) ⇒ t is a value", "∀t : Term. t is a value ⇒ ¬∃u : Term. u ⟶ t"],
    "one-step evaluation is deterministic": ["∀t, u, v : Term. t ⟶ u ⇒ v ⟶ u ⇒ t = v", "∀t, u, v : Term. t ⟶ u ⇒ u ⟶ v ⇒ u = v"],
    "a term has at most one type": ["∀t, u : Term. ∀T : Type. t : T ⇒ u : T ⇒ t = u", "∀t : Term. ∀S, T : Type. t : S ⇒ S = T"],
    "a value of type Bool is true or false": ["∀t : Term. t is a value ⇒ t : Bool ⇒ t = true", "∀t : Term. t : Bool ⇒ t = true ∨ t = false"],
    "a value of type Nat is a numeric value": ["∀t : Term. t : Nat ⇒ t is a numeric value"],
    progress: ["∀t : Term. t is a value ∨ ∃u : Term. t ⟶ u", "∀t : Term. ∀T : Type. t : T ⇒ ∃u : Term. t ⟶ u"],
    preservation: ["∀t : Term. ∀T : Type. t : T ⇒ ∀u : Term. u ⟶ t ⇒ u : T"],
  };
  it("the false statements used here are false, and the true ones are not refuted", () => {
    for (const f of FIXTURES) {
      const ask = (text: string) => {
        const o = openProblem({ ...f, goal: text });
        if (!o.ok) throw new Error(`${text}: ${o.message}`);
        const s = o.problem.state;
        return findWorldAgainst(f.theory, s, 2, 300) ?? findCounterexample(f.theory, s.goal).found;
      };
      for (const text of FALSE[f.name]!) expect(ask(text), text).not.toBeNull();
      expect(ask(f.goal), f.goal).toBeNull();
    }
  });

  it("no change to a real proof makes it prove a false statement", async () => {
    const cases = FIXTURES.flatMap((f) => {
      const o = openProblem(f);
      if (!o.ok || !f.proof) return [];
      const states = checkProof(o.problem, f.proof).steps.map((s) => s.state);
      return FALSE[f.name]!.map((goal) => {
        const wrong = openProblem({ ...f, goal });
        if (!wrong.ok) throw new Error(wrong.message);
        return { f, states, goal, p: wrong.problem };
      });
    });
    for (const c of cases) expect(checkProof(c.p, c.f.proof).status, c.goal).not.toBe("proved");
    await fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const c = r.pick(cases);
        const m = mutateProof(r, c.p, c.f.proof!, c.states, r.int(4));
        const report = checkProof(c.p, m);
        expect(report.status, `${c.goal} ${JSON.stringify(m)}`).not.toBe("proved");
        expect(report.problem?.condition).not.toBe("internal-error");
      }),
      { numRuns: 6000 },
    );
  });

  it("no search with the moves proves a false statement either", () => {
    for (const f of FIXTURES) {
      for (const goal of FALSE[f.name]!) {
        const o = openProblem({ ...f, goal });
        if (o.ok) expect(findProof(o.problem, 150), goal).toBeNull();
      }
    }
  });
});
