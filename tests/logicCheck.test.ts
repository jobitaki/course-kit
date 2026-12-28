// The proof checker as a student meets it: finished and half-written proofs,
// what each mistake is told, proofs in English, counterexamples, and nonsense.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  ARITH,
  applyMove,
  checkCounterexample,
  checkProof,
  createTheory,
  findCounterexample,
  findProof,
  findWorldAgainst,
  LOGIC,
  MOVES,
  movesThatFit,
  node as n,
  NUMBERS,
  openProblem,
  parseStatement,
  printStatement,
  proofParagraphs,
  proofText,
  RELATIONS,
  SETS,
  THEORIES,
  type Formula,
  type Problem,
  type ProblemSpec,
  type ProofNode,
  type ProofReport,
  type Theory,
} from "../src/core/logic/index.ts";
import { all, atom, v, type Tm } from "../src/core/logic/ast.ts";
import { match } from "../src/core/logic/unify.ts";
import { FIXTURES } from "../testing/support/logicFixtures";

const open = (spec: ProblemSpec): Problem => {
  const o = openProblem(spec);
  if (!o.ok) throw new Error(o.message);
  return o.problem;
};
const check = (spec: ProblemSpec, proof: ProofNode | null): ProofReport => checkProof(open(spec), proof);
/** The first problem, as "condition @ path". */
const trouble = (spec: ProblemSpec, proof: ProofNode | null): string => {
  const r = check(spec, proof);
  return r.problem ? `${r.problem.condition} @ ${r.problem.path.join(".")}` : r.status;
};
const message = (spec: ProblemSpec, proof: ProofNode | null): string => check(spec, proof).problem?.message ?? "";
const fixture = (name: string) => FIXTURES.find((f) => f.name === name)!;

describe("complete proofs", () => {
  /** How many moves each proof takes. A student builds these by hand, so a change that makes one longer should be noticed. */
  const MOST: Record<string, number> = {
    "and distributes over or": 16,
    contrapositive: 3,
    "contrapositive, the direction that needs a contradiction": 4,
    "one for all gives, for each, one": 5,
    "subset is transitive": 5,
    "twice the sum of the first numbers": 5,
    "a term has no more constants than its size": 13,
    "depth is at most size": 9,
    "numeric values are values": 2,
    "numeric values do not step": 8,
    "values are normal forms": 5,
    "one-step evaluation is deterministic": 21,
    "a term has at most one type": 9,
    "a value of type Bool is true or false": 5,
    "a value of type Nat is a numeric value": 2,
    progress: 34,
    preservation: 19,
  };
  for (const f of FIXTURES)
    it(f.name, () => {
      const r = check(f, f.proof);
      expect(r.problem).toBeNull();
      expect(r.status).toBe("proved");
      expect(r.open).toEqual([]);
      expect(r.nodes).toBeLessThanOrEqual(MOST[f.name]!);
    });

  it("a lemma that a proof cites is itself proved by another", () => {
    const proved = new Set(FIXTURES.map((f) => printStatement(f.theory, open(f).state.goal)));
    for (const f of FIXTURES) for (const l of f.lemmas ?? []) expect(proved.has(printStatement(f.theory, open({ ...f, goal: l.statement, lemmas: [] }).state.goal)), l.name).toBe(true);
  });

  it("an answer survives being stored as JSON", () => {
    for (const f of FIXTURES) expect(check(f, JSON.parse(JSON.stringify(f.proof)) as ProofNode).status).toBe("proved");
  });
});

describe("half-written proofs", () => {
  it("every proof with a part cut off is unfinished, never wrong, and shows what is still wanted there", () => {
    for (const f of FIXTURES) {
      const p = open(f);
      const full = checkProof(p, f.proof);
      for (const s of full.steps.filter((s) => s.move)) {
        const cut = JSON.parse(JSON.stringify({ sub: [f.proof] })) as { sub: (ProofNode | null)[] };
        let at = cut as { sub?: (ProofNode | null)[] };
        const path = [0, ...s.path];
        for (const i of path.slice(0, -1)) at = at.sub![i]!;
        at.sub![path.at(-1)!] = null;
        const r = checkProof(p, cut.sub[0]);
        if (r.status === "proved") continue; // The checker could close this place by itself.
        expect(r.status, `${f.name} at ${s.path.join(".")}: ${r.problem?.message}`).toBe("unfinished");
        const place = r.open.find((o) => o.path.join() === s.path.join())!;
        expect(printStatement(f.theory, place.state.goal)).toBe(printStatement(f.theory, s.state.goal));
        expect(place.state.givens).toEqual(s.state.givens);
      }
    }
  });

  it("shows the givens and the goal of each open case of an induction", () => {
    const r = check(fixture("depth is at most size"), n("induction", { on: "t" }));
    expect(r.status).toBe("unfinished");
    expect(r.open.map((o) => o.key)).toEqual(["true", "false", "0", "succ t1", "pred t1", "iszero t1", "if t1 then t2 else t3"]);
    const last = r.open.at(-1)!;
    expect(last.state.givens.map((g) => `${g.name} ${g.from} ${printStatement(ARITH, g.statement)}`)).toEqual([1, 2, 3].map((i) => `IH${i} hypothesis depth(t${i}) ≤ size(t${i})`));
    expect(printStatement(ARITH, last.state.goal)).toBe("depth(if t1 then t2 else t3) ≤ size(if t1 then t2 else t3)");
  });

  it("tells a field that is empty from one that is wrong", () => {
    const spec = { theory: LOGIC, goal: "∃x : Thing. A(x)", vars: { a: "Thing" }, givens: [{ name: "h", statement: "∀x : Thing. B(x) ⇒ A(x)" }, { name: "b", statement: "B(a)" }] };
    const kind = (proof: ProofNode | null) => check(spec, proof).problem!.kind;
    expect(kind(null)).toBe("incomplete");
    expect(kind(n(""))).toBe("incomplete");
    expect(kind(n("witness"))).toBe("incomplete");
    expect(kind(n("witness", { terms: [""] }))).toBe("incomplete");
    expect(kind(n("witness", { terms: ["c"] }))).toBe("wrong");
    expect(kind(n("use", { given: "h" }))).toBe("incomplete");
    expect(kind(n("use", { given: "h", terms: ["a"], facts: [""] }))).toBe("incomplete");
    expect(kind(n("use", { given: "h", facts: ["h"] }))).toBe("wrong");
    expect(kind(n("witness", { terms: ["a"] }, n("use", { given: "h", facts: ["b"] }, n("exact", { given: "b" }))))).toBe("wrong");
    for (const m of MOVES.values()) {
      const bare = applyMove(open(spec), open(spec).state, m.id, {});
      if ("condition" in bare && m.fits.length && m.fields.some((f) => !f.optional) && movesThatFit(open(spec), open(spec).state).includes(m)) expect(bare.kind, m.id).toBe("incomplete");
    }
  });

  it("reports what is wrong before what is only unfinished, and still checks the other branches", () => {
    const spec = { theory: LOGIC, goal: "P ∧ Q ∧ R", givens: [{ name: "r", statement: "R" }] };
    const r = check(spec, n("split", {}, null, n("exact", { given: "r" }), n("exact", { given: "r" })));
    expect(r.status).toBe("wrong");
    expect(r.problem).toMatchObject({ path: [1], condition: "not-the-goal", kind: "wrong" });
    expect(r.steps.map((s) => s.status)).toEqual(["done", "open", "wrong", "done"]);
  });
});

describe("side conditions", () => {
  const some = { theory: LOGIC, goal: "(∃x : Thing. A(x)) ⇒ ∀x : Thing. A(x)" };
  it("a name that is in use cannot stand for an arbitrary thing", () => {
    const start = (names: string[]) => n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["a", "k"] }, n("take", { names }, n("exact", { given: "k" }))));
    expect(trouble(some, start(["a"]))).toBe("not-fresh @ 0.0");
    expect(message(some, start(["a"]))).toMatch(/already in use.*such as `a'`/);
    expect(trouble(some, start([]))).toBe("not-the-goal @ 0.0.0");
    // The other way round: the thing that exists is not the one taken before.
    const other = { theory: LOGIC, goal: "∀x : Thing. (∃y : Thing. A(y)) ⇒ A(x)" };
    expect(trouble(other, n("take", { names: ["a"] }, n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["a", "k"] }))))).toBe("not-fresh @ 0.0");
  });

  it("the example must come before the arbitrary thing it has to work for", () => {
    const spec = { theory: LOGIC, goal: "(∀x : Thing. ∃y : Thing. Likes(x, y)) ⇒ ∃y : Thing. ∀x : Thing. Likes(x, y)", vars: { a: "Thing" } };
    const proof = n("assume", { names: ["h"] }, n("use", { given: "h", terms: ["a"], name: "k" }, n("apart", { given: "k", names: ["b", "ab"] }, n("witness", { terms: ["b"] }, n("take", { names: ["c"] }, n("use", { given: "h", terms: ["c"] }, null))))));
    const r = check(spec, proof);
    expect(r.status).toBe("unfinished");
    expect(printStatement(LOGIC, r.open[0]!.state.goal)).toBe("Likes(c, b)");
    expect(trouble(spec, n("assume", { names: ["h"] }, n("witness", { terms: ["b"] })))).toBe("unreadable @ 0");
  });

  it("induction is refused when something is already known about the variable", () => {
    const spec = { theory: ARITH, goal: "∀t : Term. t is a value ⇒ size(t) = 1" };
    const late = n("take", {}, n("assume", { names: ["h"] }, n("induction", { on: "t" })));
    expect(trouble(spec, late)).toBe("variable-in-givens @ 0.0");
    expect(message(spec, late)).toMatch(/h already says something about `t`.*start the induction before you assume h/);
    // Started in time, the assumption is part of what has to be shown, and the false claim stays unproved.
    const early = check(spec, n("induction", { on: "t" }));
    expect(printStatement(ARITH, early.open.find((o) => o.key === "succ t1")!.state.givens[0]!.statement)).toBe("t1 is a value ⇒ size(t1) = 1");
    const derived = { theory: ARITH, goal: "∀t, u : Term. t ⟶ u ⇒ u is a value ⇒ t is a value" };
    expect(trouble(derived, n("setup", {}, n("derivation", { on: "h1" })))).toBe("variable-in-givens @ 0");
    expect(trouble(derived, n("setup", {}, n("strong", { on: "t", measure: "size(t)" })))).toBe("variable-in-givens @ 0");
  });

  it("induction on a derivation needs plain, different variables", () => {
    expect(trouble({ theory: ARITH, goal: "∀u : Term. 0 ⟶ u ⇒ u = 0" }, n("derivation"))).toBe("not-general @ ");
    expect(trouble({ theory: RELATIONS, goal: "∀x : Thing. x ⇝* x ⇒ x ⇝ x" }, n("derivation"))).toBe("not-general @ ");
    expect(trouble({ theory: RELATIONS, goal: "∀x, y : Thing. x ⇝ y ⇒ x ⇝* y" }, n("derivation"))).toBe("no-derivation @ ");
  });

  it("a hypothesis speaks about the smaller thing only", () => {
    const spec = { theory: ARITH, goal: "∀t : Term. size(t) ≤ depth(t)" };
    expect(trouble(spec, n("induction", { on: "t" }, null, null, null, n("exact", { given: "IH" })))).toBe("not-the-goal @ 3");
    const strong = n("strong", { on: "t", measure: "size(t)" }, n("use", { given: "IH", terms: ["t"] }));
    const r = check(spec, strong);
    expect(r.status).toBe("unfinished");
    expect(printStatement(ARITH, r.open[0]!.state.givens.at(-1)!.statement)).toBe("size(t) < size(t) ⇒ size(t) ≤ depth(t)");
    expect(trouble(spec, n("strong", { on: "t", measure: "3" }))).toBe("measure-ignores-variable @ ");
  });

  it("a result cannot be used to prove itself, nor one that is not there", () => {
    const f = fixture("preservation");
    expect(trouble(f, n("cite", { lemma: "preservation" }))).toBe("unknown-lemma @ ");
    expect(trouble(f, n("exact", { given: "goal" }))).toBe("unknown-given @ ");
  });

  it("the claim proved on the way must really be proved", () => {
    const spec = { theory: LOGIC, goal: "P" };
    const r = check(spec, n("claim", { statement: "P ∧ Q", name: "k" }, null, n("apart", { given: "k" })));
    expect(r.status).toBe("unfinished");
    expect(r.open.map((o) => o.key)).toEqual(["the claim"]);
    expect(trouble(spec, n("claim", { statement: "P", name: "k" }, n("exact", { given: "k" })))).toBe("unknown-given @ 0");
  });

  it("only the moves an exercise allows can be made", () => {
    const spec = { theory: LOGIC, goal: "P ∨ ¬P", moves: ["choose", "assume", "exact"] };
    expect(trouble(spec, n("either", { statement: "P" }))).toBe("move-not-allowed @ ");
    expect(movesThatFit(open(spec), open(spec).state).map((m) => m.id)).toEqual(["choose"]);
    expect(findProof(open(spec), 500)).toBeNull();
    expect(findProof(open({ theory: LOGIC, goal: "P ∨ ¬P" }), 500)).not.toBeNull();
  });

  it("the classical moves are in a group of their own", () => {
    expect([...MOVES.values()].filter((m) => m.group === "classical").map((m) => m.id)).toEqual(["byContradiction", "either"]);
  });
});

describe("moves on terms, rules and numbers", () => {
  const T = (goal: string, givens: [string, string][] = [], vars: Record<string, string> = { t: "Term", u: "Term", w: "Term", T: "Type" }): ProblemSpec => ({ theory: ARITH, goal, vars, givens: givens.map(([name, statement]) => ({ name, statement })) });

  it("inversion keeps the rules that fit and puts in what they tell", () => {
    const r = check(T("w is a value", [["h", "pred t ⟶ w"]]), n("inversion", { given: "h" }));
    expect(r.root.sub.map((s) => s.key)).toEqual(["E-PredZero", "E-PredSucc", "E-Pred"]);
    expect(r.root.sub.map((s) => printStatement(ARITH, s.state.goal))).toEqual(["0 is a value", "w is a value", "pred t1' is a value"]);
    expect(check(T("⊥", [["h", "succ t : Bool"]]), n("inversion", { given: "h" })).status).toBe("proved");
    expect(trouble(T("⊥", [["h", "succ t : Nat"]]), n("inversion", { given: "h" }))).toBe("incomplete @ 0");
    // The only rule of this shape needs `iszero true` to step, and the only one for that needs `true` to: each is looked into in turn.
    const deep = T("⊥", [["h", "succ (iszero true) ⟶ t"]]);
    const look = (given: string, next: ProofNode | null = null) => n("inversion", { given }, next);
    const one = check(deep, look("h"));
    expect(one.status).toBe("unfinished");
    expect(one.root.say).toBe("The only rule that fits the shape of h: `succ (iszero true) ⟶ t` is E-Succ.");
    expect(one.open[0]!.state.givens.map((g) => printStatement(ARITH, g.statement))).toEqual(["succ (iszero true) ⟶ succ t1'", "iszero true ⟶ t1'"]);
    const all = check(deep, look("h", look("h1", look("h2"))));
    expect([all.status, all.steps.at(-1)!.say]).toEqual(["proved", "No rule can conclude h2: `true ⟶ t1''`, so this cannot happen."]);
    // Beside a rule that can have been used, one that cannot is said to and gives no case.
    const both = check(T("w = t", [["h", "if true then t else u ⟶ w"]]), look("h"));
    expect([both.status, both.root.say]).toEqual(["proved", "The only rule that can conclude h: `if true then t else u ⟶ w` is E-IfTrue. E-If would need `true ⟶ t1'`, and no rule gives that."]);
    expect(trouble(T("t = u", [["h", "t = u"]]), n("inversion", { given: "h" }))).toBe("no-rules @ ");
  });

  it("a fact that takes many rules to derive is not taken for impossible", () => {
    for (const fact of ["succ (succ (succ (succ (succ (succ 0))))) is a value", "succ (succ (succ (succ (succ (pred 0))))) ⟶ t", "succ (succ (succ (succ (succ (pred 0))))) : Nat"]) {
      expect(check(T("⊥", [["h", fact]]), n("inversion", { given: "h" })).status, fact).toBe("unfinished");
      expect(check(T("⊥", [["h", fact], ["k", "t ⟶ u"], ["e", "u is a value"]]), n("inversion", { given: "e" })).status, fact).toBe("unfinished");
    }
  });

  it("a rule concludes only what it says", () => {
    expect(check(T("if true then t else u ⟶ t"), n("rule", { rule: "E-IfTrue" })).status).toBe("proved");
    expect(trouble(T("if true then t else u ⟶ u"), n("rule", { rule: "E-IfTrue" }))).toBe("conclusion-differs @ ");
    expect(trouble(T("if t then t else u ⟶ u"), n("rule", { rule: "E-IfFalse" }))).toBe("conclusion-differs @ ");
    expect(trouble(T("pred (succ t) ⟶ t"), n("rule", { rule: "E-PredSucc" }))).toBe("incomplete @ 0");
    expect(trouble(T("t ⟶ u"), n("rule", { rule: "T-True" }))).toBe("conclusion-differs @ ");
    expect(trouble(T("t ⟶ u"), n("rule", { rule: "E-Nope" }))).toBe("unknown-rule @ ");
    expect(check(T("∃x : Term. pred 0 ⟶ x"), n("rule", { rule: "E-PredZero" })).status).toBe("proved");
    expect(trouble(T("∃x : Term. succ t ⟶ x"), n("rule", { rule: "E-Succ" }))).toBe("incomplete @ ");
    // The thing that exists cannot depend on what is taken later.
    expect(trouble(T("∃x : Term. ∀y : Term. if true then y else 0 ⟶ x"), n("rule", { rule: "E-IfTrue" }))).toBe("no-rules @ ");
    const chain = { theory: RELATIONS, goal: "x ⇝* z", vars: { x: "Thing", y: "Thing", z: "Thing" }, givens: [{ name: "a", statement: "x ⇝ y" }, { name: "b", statement: "y ⇝* z" }] };
    expect(message(chain, n("rule", { rule: "R-Step" }))).toMatch(/also needs a thing for `y`/);
    expect(check(chain, n("rule", { rule: "R-Step", terms: ["y"] })).status).toBe("proved");
    expect(trouble(chain, n("rule", { rule: "R-Step", terms: ["z"] }))).toBe("incomplete @ 0");
  });

  it("shapes: same parts, different shapes, and nothing inside itself", () => {
    expect(check(T("t = u", [["h", "succ t = succ u"]]), n("injective", { given: "h" })).status).toBe("proved");
    expect(trouble(T("t = u", [["h", "succ t = pred u"]]), n("injective", { given: "h" }))).toBe("shapes-differ @ ");
    expect(check(T("t = u", [["h", "succ t = pred u"]]), n("distinct", { given: "h" })).status).toBe("proved");
    expect(check(T("⊥", [["h", "t = succ t"]]), n("distinct", { given: "h" })).status).toBe("proved");
    expect(trouble(T("⊥", [["h", "t = succ u"]]), n("distinct", { given: "h" }))).toBe("may-be-equal @ ");
    // size is not a constructor: different terms can have the same size, and a size can equal another plus one.
    expect(trouble(T("t = u", [["h", "size(t) = size(u)"]]), n("injective", { given: "h" }))).toBe("given-shape @ ");
    expect(trouble(T("⊥", [["h", "size(t) = size(u) + 1"]]), n("distinct", { given: "h" }))).toBe("may-be-equal @ ");
    expect(trouble(T("⊥", [["h", "consts(t) = consts(t) ∪ consts(u)"]]), n("distinct", { given: "h" }))).toBe("may-be-equal @ ");
  });

  it("a number inside a sum, product or max of itself is not impossible", () => {
    const N = (h: string): ProblemSpec => ({ theory: NUMBERS, goal: "⊥", vars: { n: "Nat", m: "Nat" }, givens: [{ name: "h", statement: h }] });
    for (const h of ["n = max(n, m)", "n = n · m + 1", "n = n + m"]) expect(trouble(N(h), n("distinct", { given: "h" })), h).toBe("may-be-equal @ ");
    expect(check(N("n = n + 2"), n("distinct", { given: "h" })).status).toBe("proved");
  });

  it("matching never lets a bound variable out", () => {
    const [x, y, h] = [v("x"), v("y"), v("h")];
    const every = (other: typeof x) => all("y", "Thing", atom("Likes", y, other));
    expect(match(every(h), every(y), new Set(["h"]), new Map())).toBe(false);
    const found = new Map<string, Tm>();
    expect(match(every(h), every(x), new Set(["h"]), found)).toBe(true);
    expect(found).toEqual(new Map([["h", x]]));
  });

  it("equalities carry over to anything built from equal parts, and no further", () => {
    const eqs: [string, string][] = [["a", "t = u"], ["b", "u = w"]];
    expect(check(T("if t then w else 0 = if w then u else 0", eqs), n("equal")).status).toBe("proved");
    expect(check(T("w : T", [...eqs, ["c", "t : T"]]), n("equal")).status).toBe("proved");
    expect(trouble(T("t = w", [eqs[0]!]), n("equal"))).toBe("not-by-equality @ ");
    expect(trouble(T("t = u", [["h", "size(t) = size(u)"]]), n("equal"))).toBe("not-by-equality @ ");
    expect(trouble(T("t = w", eqs), n("equal", { facts: ["a"] }))).toBe("not-by-equality @ ");
    expect(check(T("t = w", [...eqs, ["c", "u = u"]]), n("equal")).root.say).toBe("This follows from a and b.");
  });

  it("arithmetic knows what whole numbers can do, and says no to what is false", () => {
    const N = (goal: string, givens: string[] = []): ProblemSpec => ({ theory: NUMBERS, goal, vars: { a: "Nat", b: "Nat", c: "Nat" }, givens: givens.map((statement, i) => ({ name: `h${i}`, statement })) });
    const yes = (goal: string, givens?: string[]) => expect(check(N(goal, givens), n("arith")).status, goal).toBe("proved");
    const no = (goal: string, givens?: string[]) => expect(trouble(N(goal, givens), n("arith")), goal).toBe("not-by-arithmetic @ ");
    yes("a + b = b + a");
    yes("(a + b) · (a + b) = a · a + 2 · a · b + b · b");
    yes("0 ≤ a · b");
    yes("a < c", ["a < b", "b ≤ c"]);
    yes("a ≤ b", ["¬(b < a)"]);
    yes("a = b", ["a ≤ b", "b ≤ a"]);
    yes("max(a, b) ≤ a + b");
    yes("max(a, b) = max(b, a)");
    yes("⊥", ["2 · a = 2 · b + 1"]);
    yes("a = 0", ["3 · a < 3"]);
    yes("a ≠ b", ["a < b"]);
    yes("max(a + 1, b + 1) = max(a, b) + 1");
    no("a ≤ b");
    no("a · b = a");
    no("a = b", ["a ≤ b"]);
    no("a < a + b");
    no("max(a, b) = a");
    no("sum(a) = a");
    no("2 · a = 3");
    no("⊥", ["2 · a = 2 · b + 2"]);
  });

  it("arithmetic agrees with trying numbers", async () => {
    const vars = { a: "Nat", b: "Nat", c: "Nat" };
    const term = (r: () => number, d: number): string => {
      const k = r() % 7;
      if (d === 0 || k < 3) return ["a", "b", "c", "0", "1", "2"][r() % 6]!;
      const [x, y] = [term(r, d - 1), term(r, d - 1)];
      return k === 3 ? `max(${x}, ${y})` : k === 4 ? `(${x}) · (${y})` : `((${x}) + (${y}))`;
    };
    let [proved, sure] = [0, 0];
    await fc.assert(
      fc.property(fc.array(fc.nat(1000), { minLength: 60, maxLength: 60 }), (nums) => {
        let i = 0;
        const r = () => nums[i++ % nums.length]!;
        const claim = () => `${r() % 5 === 0 ? "¬" : ""}((${term(r, 2)}) ${["=", "≤", "<"][r() % 3]} (${term(r, 2)}))`;
        const p = open({ theory: NUMBERS, vars, goal: claim(), givens: [claim(), claim()].slice(0, r() % 3).map((statement, k) => ({ name: `h${k}`, statement })) });
        const whole = p.state.givens.reduceRight((f, g) => ({ tag: "imp" as const, left: g.statement, right: f }), p.state.goal as ReturnType<typeof open>["state"]["goal"]);
        const closed = ["a", "b", "c"].reduce<typeof whole>((f, v) => ({ tag: "all", v, sort: "Nat", body: f }), whole);
        const counter = findCounterexample(NUMBERS, closed).found;
        const ok = checkProof(p, n("arith")).status === "proved";
        if (ok) proved++;
        if (!counter) sure++;
        expect(ok && counter !== null, printStatement(NUMBERS, closed)).toBe(false);
      }),
      { numRuns: 800 },
    );
    expect(proved).toBeGreaterThan(sure * 0.6);
  });

  it("swapping, spelling out and working backwards", () => {
    const spec = T("size(succ t) = size(succ u)", [["e", "t = u"]]);
    expect(check(spec, n("rewrite", { given: "e" })).status).toBe("proved");
    expect(check(spec, n("rewrite", { given: "e", direction: "backward" })).status).toBe("proved");
    expect(trouble(spec, n("rewrite", { given: "e", in: "e" }))).toBe("rewrites-itself @ ");
    expect(trouble(T("size(w) = 1", [["e", "t = u"]]), n("rewrite", { given: "e" }))).toBe("does-not-occur @ ");
    expect(trouble(T("size(t) = 1"), n("unfold", { what: "size" }))).toBe("nothing-to-unfold @ ");
    expect(trouble(T("size(t) = 1"), n("unfold", { what: "succ" }))).toBe("no-definition @ ");
    expect(check(T("size(if t then 0 else 0) = size(t) + 3"), n("unfold", { what: "size" }, n("arith"))).status).toBe("proved");
    const back = { theory: LOGIC, goal: "R", givens: [{ name: "f", statement: "P ⇒ Q ⇒ R" }, { name: "p", statement: "P" }] };
    expect(check(back, n("enough", { given: "f" })).open.map((o) => printStatement(LOGIC, o.state.goal))).toEqual(["Q"]);
    expect(trouble({ ...back, goal: "S" }, n("enough", { given: "f" }))).toBe("conclusion-differs @ ");
    const both = { theory: LOGIC, goal: "P", givens: [{ name: "e", statement: "P ⇔ Q" }, { name: "q", statement: "Q" }] };
    expect(check(both, n("use", { given: "e", facts: ["q"], direction: "backward" })).status).toBe("proved");
    expect(trouble(both, n("use", { given: "e", facts: ["q"] }))).toBe("does-not-fit @ ");
  });

  it("strong induction and cases without a hypothesis", () => {
    const small = { theory: NUMBERS, goal: "∀n : Nat. n = 0 ∨ 1 ≤ n" };
    expect(check(small, n("take", {}, n("forms", { on: "n" }, n("choose", { side: "left" }), n("choose", { side: "right" }, n("arith"))))).status).toBe("proved");
    expect(check(small, n("strong", { on: "n" }, n("forms", { on: "n" }, n("choose", { side: "left" }), n("choose", { side: "right" }, n("arith"))))).status).toBe("proved");
    const r = check({ theory: ARITH, goal: "∀t, u : Term. depth(t) ≤ size(t)" }, n("strong", { on: "t", measure: "size(t)", setup: true }));
    expect(r.open[0]!.state.givens.map((g) => printStatement(ARITH, g.statement))).toEqual(["∀t' : Term. size(t') < size(t) ⇒ (∀u : Term. depth(t') ≤ size(t'))".replace("⇒ (", "⇒ ").replace("))", ")")]);
  });

  it("a case that is just like an earlier one", () => {
    const f = fixture("depth is at most size");
    const first = n("unfold", { what: ["depth", "size"] }, n("arith"));
    const like = (to?: string) => n("similar", { to });
    expect(trouble(f, n("induction", { on: "t" }, like("true"), first))).toBe("no-such-case @ 0");
    expect(trouble(f, n("induction", { on: "t" }, first, like()))).toBe("incomplete @ 1");
    expect(trouble(f, n("induction", { on: "t" }, first, like("false")))).toBe("no-such-case @ 1");
    expect(check(f, n("induction", { on: "t" }, null, like("true"))).steps[2]!.problem).toMatchObject({ kind: "incomplete", condition: "similar-unfinished" });
    const tooHasty = { ...f, goal: "∀t : Term. size(t) ≤ depth(t)" };
    const r = check(tooHasty, n("induction", { on: "t" }, first, like("true"), like("true"), like("true"), like("true"), like("true"), like("true")));
    expect(r.problem).toMatchObject({ condition: "not-similar", path: [6] });
    expect(r.problem!.message).toMatch(/^Case `.*` needs its own proof: the proof of true does not work here\. /);
  });
});

describe("a theory made for one lesson", () => {
  const LIGHTS = createTheory({
    id: "lights",
    title: "Lights",
    sorts: [{ name: "Light", one: "light", many: "lights", constructors: [{ name: "red" }, { name: "green" }] }],
    metavariables: { x: "Light", y: "Light" },
    functions: [{ name: "wait", args: ["Light"], result: "Nat", equations: ["wait(red) = 1", "wait(green) = 0"] }],
    predicates: [{ name: "next", args: ["Light", "Light"], notation: { kind: "infix", symbols: ["~>"] }, english: "{0} turns into {1}", negated: "{0} does not turn into {1}" }],
    rules: [
      { name: "L-Go", conclusion: "red ~> green" },
      { name: "L-Stop", conclusion: "green ~> red" },
    ],
  });
  it("inversion keeps a rule's variables apart when their names differ only in a prime", () => {
    const between = createTheory({
      id: "between",
      title: "Between",
      extends: RELATIONS,
      predicates: [{ name: "Far", args: ["Thing"] }],
      rules: [{ name: "F-Two", premises: ["x ⇝ x'"], conclusion: "Far(y)" }],
    });
    const r = check({ theory: between, goal: "z ⇝ z", vars: { x: "Thing", z: "Thing" }, givens: [{ name: "h", statement: "Far(z)" }] }, n("inversion", { given: "h" }));
    const names = r.open[0]!.state.vars.map((a) => a.name);
    expect(new Set(names).size).toBe(names.length);
    const step = r.open[0]!.state.givens.at(-1)!.statement as Extract<Formula, { tag: "atom" }>;
    expect(step.args[0]).not.toEqual(step.args[1]);
  });

  it("works with every part of the checker", () => {
    const spec = { theory: LIGHTS, goal: "∀x, y : Light. x ~> y ⇒ wait(x) + wait(y) = 1" };
    const p = open(spec);
    const r = checkProof(p, n("setup", {}, n("inversion", { given: "h1" }, n("unfold", { what: "wait" }), n("unfold", { what: "wait" }, n("arith")))));
    expect(r.problem).toBeNull();
    expect(proofText(p, r)).toMatch(/for all lights `x` and `y`, if `x` turns into `y`, then/i);
    expect(findCounterexample(LIGHTS, p.state.goal)).toEqual({ found: null, all: true });
    expect(checkCounterexample(LIGHTS, "∀x : Light. x ~> x", { x: "red" }).ok).toBe(true);
  });
});

describe("closing by itself can be turned off", () => {
  it("then every end needs a move", () => {
    const spec = { theory: LOGIC, goal: "P ⇒ P", autoClose: false };
    expect(check(spec, n("assume")).status).toBe("unfinished");
    expect(check(spec, n("assume", { names: ["p"] }, n("exact", { given: "p" }))).status).toBe("proved");
    expect(check({ ...spec, autoClose: true }, n("assume")).status).toBe("proved");
  });
});

describe("a proof as English", () => {
  it("names the induction, lists the cases, and says where the hypothesis is used", () => {
    const f = fixture("depth is at most size");
    const p = open(f);
    const text = proofText(p, checkProof(p, f.proof));
    expect(text).toMatch(/^Claim\. For every term `t`, `depth\(t\)` is at most `size\(t\)`\.\nProof\. We use induction on `t`, with one case for each way a term can be built\.\n/);
    expect(text).toMatch(/Case `succ t1`\. The induction hypothesis is IH: `depth\(t1\) ≤ size\(t1\)`\./);
    expect(text).toMatch(/size\(false\)`\. The steps that proved the case true prove this one too\./);
    expect(text).toMatch(/size\(succ t1\)`\. The steps that proved the case true prove this one too, here using the induction hypothesis IH\./);
    expect(text).toMatch(/the case true prove this one too, here using the induction hypotheses IH1, IH2 and IH3\./);
    const u = fixture("a term has at most one type");
    const q = open(u);
    expect(proofText(q, checkProof(q, u.proof))).toMatch(/induction on how `t : S` was derived.*Case T-If\..*By the induction hypothesis IH2, using h5, `T' = T`, which is what we want\./s);
  });

  it("a half-written proof says what is still to be shown", () => {
    const p = open(fixture("contrapositive"));
    const paragraphs = proofParagraphs(p, checkProof(p, n("assume", { names: ["pq", "nq", "x"] })));
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]).toMatchObject({ open: true, path: [], level: 0 });
    expect(paragraphs[0]!.text).toMatch(/Assume pq: `P ⇒ Q`, nq: `¬Q` and x: `P`\. We look for a contradiction\. \[Still to show: there is a contradiction\.\]/);
  });

  it("every sentence is plain", () => {
    for (const f of FIXTURES) {
      const p = open(f);
      for (const x of proofParagraphs(p, checkProof(p, f.proof))) {
        expect(x.text, f.name).toMatch(/[.\]]$/);
        expect(x.text).not.toMatch(/undefined|\[object|—|\?\d|#\d|  |\.\.|,,|!\d/);
      }
    }
    for (const m of MOVES.values()) {
      for (const text of [m.title, m.summary, ...m.fields.flatMap((x) => [x.label, x.hint ?? ""])]) expect(text).not.toMatch(/—|disjunct|conjunct|quantif|eigenvariable|premiss/);
      expect(m.summary).toMatch(/\.$/);
    }
  });
});

describe("counterexamples", () => {
  const say = (theory: Theory, text: string, answer: Record<string, string>) => checkCounterexample(theory, text, answer);
  it("a student's counterexample is checked", () => {
    const claim = "∀t : Term. t is a value ⇒ size(t) = 1";
    expect(say(ARITH, claim, { t: "succ 0" })).toMatchObject({ ok: true, message: "When `t` is `succ 0`, every if-part is true, but `size(succ 0) = 1` is false." });
    expect(say(ARITH, claim, { t: "true" })).toMatchObject({ ok: false, condition: "still-true" });
    expect(say(ARITH, claim, { t: "pred 0" })).toMatchObject({ ok: false, condition: "if-part-false" });
    expect(say(ARITH, claim, { t: "" })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(say(ARITH, claim, {})).toMatchObject({ ok: false, condition: "incomplete" });
    expect(say(ARITH, claim, { t: "succ" })).toMatchObject({ ok: false, condition: "unreadable" });
    expect(say(ARITH, "0 ⟶ 0", {})).toMatchObject({ ok: false, condition: "not-for-all" });
    expect(say(ARITH, "∀t : Term. t is a value ∨ ∃u : Term. t ⟶ u", { t: "succ true" })).toMatchObject({ ok: true });
    expect(say(ARITH, "∀t : Term. t is a value ∨ ∃u : Term. t ⟶ u", { t: "pred 0" })).toMatchObject({ ok: false, condition: "still-true" });
    expect(say(NUMBERS, "∀n : Nat. ∀m : Nat. n ≤ m", { n: "3", m: "2" })).toMatchObject({ ok: true });
  });

  it("small ones are found, and none for what is true", () => {
    const find = (theory: Theory, text: string) => {
      const r = parseStatement(theory, text);
      if (!r.ok) throw new Error(r.message);
      return findCounterexample(theory, r.value);
    };
    expect(find(ARITH, "∀t : Term. ∀T : Type. t : T ⇒ t is a value").found!.shown).toEqual({ t: "pred 0", T: "Nat" });
    expect(find(ARITH, "∀t, u, v : Term. t ⟶ u ⇒ t ⟶ v ⇒ u = v")).toMatchObject({ found: null, all: false });
    expect(find(ARITH, "∀T : Type. T = Bool ∨ T = Nat")).toMatchObject({ found: null, all: true });
    // Each answer found is one the checker of answers accepts.
    for (const text of ["∀t : Term. depth(t) < size(t)", "∀t, u : Term. t ⟶ u ⇒ u is a value", "∀t : Term. ∀T : Type. t : T ⇒ T = Nat", "∀t : Term. |consts(t)| ≤ 2"]) {
      const { found } = find(ARITH, text);
      expect(say(ARITH, text, found!.shown), text).toMatchObject({ ok: true });
    }
  });

  it("for abstract statements a small world is described", () => {
    const p = open({ theory: LOGIC, goal: "(∀x : Thing. ∃y : Thing. Likes(x, y)) ⇒ ∃y : Thing. ∀x : Thing. Likes(x, y)" });
    expect(findWorldAgainst(LOGIC, p.state)!.message).toMatch(/^The things are a and b\. What holds is .*Likes\(.*, and nothing else\.$/);
    const q = open({ theory: RELATIONS, goal: "∀x, y : Thing. x ⇝* y ⇒ y ⇝* x" });
    expect(findWorldAgainst(RELATIONS, q.state)).not.toBeNull();
    expect(findWorldAgainst(SETS, open(fixture("subset is transitive")).state, 2)).toBeNull();
  });
});

describe("nothing a proof can contain makes the checker throw or hang", () => {
  const junk = fc.oneof(fc.constantFrom(undefined, null, 0, "", "h1", "IH", "t", "goal", true, [], {}, ["h1"], [null], [[]], "∀", "constructor", "__proto__", "toString"), fc.string());
  const node: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
    n: fc.oneof(
      { maxDepth: 4 },
      junk,
      fc.record({ move: fc.oneof(fc.constantFrom(...MOVES.keys(), "similar"), junk), args: fc.oneof(junk, fc.dictionary(fc.constantFrom("given", "terms", "facts", "on", "names", "name", "rule", "what", "in", "statement", "to", "side", "measure", "other", "lemma", "setup", "givens", "sort", "symbols", "direction", "using"), junk)), sub: fc.oneof(junk, fc.array(tie("n"), { maxLength: 4 })) }, { requiredKeys: [] }),
    ),
  })).n;
  it("arbitrary values in place of a proof", async () => {
    const problems = [fixture("preservation"), fixture("contrapositive"), fixture("subset is transitive"), fixture("twice the sum of the first numbers")].map(open);
    await fc.assert(
      fc.property(node, (x) => {
        for (const p of problems) {
          const r = checkProof(p, x as ProofNode);
          expect(r.status).not.toBe("proved");
          expect(r.problem!.condition).not.toBe("internal-error");
          expect(typeof proofText(p, r)).toBe("string");
        }
      }),
      { numRuns: 1500 },
    );
  });

  it("proofs in a circle, very deep, very wide, or that grow without end", () => {
    const quick = (what: string, f: () => ProofReport) => {
      const start = performance.now();
      const r = f();
      expect(performance.now() - start, what).toBeLessThan(2500);
      expect(r.status, what).not.toBe("proved");
    };
    const loop: ProofNode = { move: "claim", args: { statement: "P" }, sub: [] };
    loop.sub!.push(loop, loop);
    quick("circle", () => checkProof(open({ theory: LOGIC, goal: "P" }), loop));
    let deep: ProofNode = n("byContradiction");
    for (let i = 0; i < 20_000; i++) deep = { move: "claim", args: { statement: "Q" }, sub: [null, deep] };
    quick("deep", () => checkProof(open({ theory: LOGIC, goal: "P" }), deep));
    // Each step doubles the size of what is known.
    let grow: ProofNode | null = null;
    for (let i = 60; i > 0; i--) grow = n("use", { given: "h", terms: [], facts: [i === 1 ? "s" : `k${i - 1}`], name: `k${i}` }, grow);
    quick("doubling", () => checkProof(open({ theory: ARITH, goal: "0 = succ 0", givens: [{ name: "h", statement: "∀t : Term. t is a value ⇒ if t then t else t is a value" }, { name: "s", statement: "true is a value" }] }), grow));
    let again: ProofNode | null = null;
    for (let i = 0; i < 12; i++) again = n("either", { statement: "P" }, again, n("similar", { to: "case 1" }));
    quick("repeating a repeated case", () => checkProof(open({ theory: LOGIC, goal: "Q" }), again));
    const vars = Object.fromEntries("abcdefghijklmnopq".split("").map((x) => [x, "Nat"]));
    const givens = Object.keys(vars).flatMap((x, i) => Object.keys(vars).slice(0, i).map((y) => ({ name: `${x}${y}`, statement: `${x} ≠ ${y}` })));
    quick("arithmetic with many cases", () => checkProof(open({ theory: NUMBERS, goal: "a + b + c + d ≤ e · f · g + max(a, max(b, max(c, max(d, max(e, max(f, g))))))", vars, givens }), n("arith")));
    quick("arithmetic with many facts", () => checkProof(open({ theory: NUMBERS, goal: "a < a", vars, givens: givens.map((g, i) => ({ ...g, statement: g.statement.replace("≠", `+ ${i % 7} ≤ 3 · q + `) })) }), n("arith")));
    quick("sums that multiply out to something huge", () => checkProof(open({ theory: NUMBERS, goal: `${Array(12).fill("(a + b + c + d + e)").join(" · ")} = 0`, vars }), n("arith")));
  });

  it("questions about small worlds end", () => {
    for (const [t, text] of [
      [ARITH, "∀a, b, c, d : Term. a ⟶ b ⇒ c ⟶ d ⇒ size(a) + size(b) = size(c) + size(d) ⇒ ∃e : Term. ∀f : Term. e ⟶ f ⇒ size(f) = 77"],
      [ARITH, "∀A, B, C, D : Set. |A ∪ B ∪ C ∪ D| ≤ |A| + |B| + |C| + |D|"],
      [NUMBERS, "∀a, b, c, d, e, f : Nat. a + b + c + d + e + f = f + e + d + c + b + a"],
    ] as const) {
      const r = parseStatement(t, text);
      if (!r.ok) throw new Error(r.message);
      const start = performance.now();
      expect(findCounterexample(t, r.value).found, text).toBeNull();
      expect(performance.now() - start, text).toBeLessThan(5000);
    }
  });

  it("problems that cannot be read are reported, not thrown", () => {
    const bad: Partial<ProblemSpec>[] = [{ goal: "Z" }, { goal: "A(x)" }, { vars: { P: "Thing" } }, { vars: { x: "Dog" } }, { givens: [{ name: "h", statement: "P" }, { name: "h", statement: "Q" }] }, { lemmas: [{ name: "l", statement: "A(" }] }, { moves: ["fly"] }];
    for (const b of bad) expect(openProblem({ theory: LOGIC, goal: "P", ...b }).ok, JSON.stringify(b)).toBe(false);
    for (const t of Object.values(THEORIES)) expect(openProblem({ theory: t, goal: "∀n : Nat. n = n" }).ok).toBe(true);
  });
});
