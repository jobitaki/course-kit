// What an independent review of the proof core found. Each part of this file
// fails if the fault it is about comes back.
import { describe, expect, it } from "vitest";
import {
  ARITH,
  applyMove,
  checkCounterexample,
  checkProof,
  createTheory,
  describeWorld,
  englishStatement,
  findCounterexample,
  findWorldAgainst,
  LOGIC,
  MOVES,
  movesThatFit,
  node as n,
  NUMBERS,
  openProblem,
  parseStatement,
  pinNames,
  printStatement,
  proofParagraphs,
  proofText,
  RELATIONS,
  SETS,
  SIMILAR,
  SIMILAR_MOVE,
  slots,
  World,
  type Formula,
  type Problem,
  type ProblemSpec,
  type ProofNode,
  type Theory,
} from "../src/core/logic/index.ts";
import { all, and, atom, ex, iff, imp, not, or, v } from "../src/core/logic/ast.ts";
import { symbolsToSpellOut } from "../src/core/logic/moves.ts";
import { Work } from "../src/core/logic/state.ts";
import { freshName, showStatement } from "../src/core/logic/index.ts";
import { FIXTURES } from "../testing/support/logicFixtures";
import { proofExercises } from "../testing/support/proofExercises";

const open = (spec: ProblemSpec): Problem => {
  const o = openProblem(spec);
  if (!o.ok) throw new Error(o.message);
  return o.problem;
};
const check = (spec: ProblemSpec, proof: ProofNode | null) => checkProof(open(spec), proof);
const trouble = (spec: ProblemSpec, proof: ProofNode | null): string => {
  const r = check(spec, proof);
  return r.problem ? `${r.problem.condition} @ ${r.problem.path.join(".")}` : r.status;
};
const message = (spec: ProblemSpec, proof: ProofNode | null): string => check(spec, proof).problem?.message ?? "";
const read = (theory: Theory, text: string): Formula => {
  const r = parseStatement(theory, text);
  if (!r.ok) throw new Error(`${text}: ${r.message}`);
  return r.value;
};
/** Each place of a proof where a move worked, with the arguments it had. */
const steps = (p: Problem, proof: ProofNode | null) => {
  const out: { state: Problem["state"]; move: string; args: Record<string, unknown> }[] = [];
  const walk = (s: ReturnType<typeof checkProof>["root"], x: ProofNode | null | undefined): void => {
    if (!x || s.move === "similar") return;
    if (s.move) out.push({ state: s.state, move: s.move, args: x.args ?? {} });
    s.sub.forEach((c, i) => walk(c, x.sub?.[i]));
  };
  walk(checkProof(p, proof).root, proof);
  return out;
};
/** The givens and goal at each open place. */
const places = (spec: ProblemSpec, proof: ProofNode | null): string[] =>
  check(spec, proof).open.map((o) => `${o.state.givens.map((g) => `${g.name}: ${printStatement(spec.theory, g.statement)}`).join(", ")} ⊢ ${printStatement(spec.theory, o.state.goal)}`);

describe("English says what the statement says", () => {
  const english = (theory: Theory, text: string) => englishStatement(theory, read(theory, text));

  it("the four cases of the review", () => {
    expect(english(LOGIC, "¬(P ∧ Q)")).toBe("`P` and `Q` do not both hold");
    expect(english(LOGIC, "¬(P ∨ Q)")).toBe("neither `P` nor `Q` holds");
    expect(english(LOGIC, "P ∧ Q ⇒ R")).toBe("if both `P` holds and `Q` holds, then `R` holds");
    // The if-then and the for-all must not swallow what is said after them.
    expect(english(LOGIC, "(P ⇒ Q) ∧ R")).toBe("both of these hold: (1) if `P` holds, then `Q` holds; and (2) `R` holds");
    expect(english(LOGIC, "(P ⇒ Q) ⇒ R")).toBe("`(P ⇒ Q) ⇒ R`");
    expect(english(LOGIC, "(∀x : Thing. A(x)) ⇒ P ⇒ Q")).toMatch(/^if \(1\) .*; and \(2\) .*; then /);
    expect(english(LOGIC, "(∃x : Thing. A(x)) ∧ P")).toMatch(/\(1\) .*; and \(2\) /);
  });

  /** Truth for one or two things, some of which are A. */
  const TABLE = [1, 2].flatMap((size) => Array.from({ length: 4 << size }, (_, bits) => ({ size, P: bits & 1, Q: bits & 2, A: bits >> 2 })));
  const holds = (f: Formula, w: (typeof TABLE)[number], x = 0): boolean => {
    const go = (g: Formula) => holds(g, w, x);
    const things = [0, 1].slice(0, w.size);
    if (f.tag === "atom") return f.pred === "P" ? !!w.P : f.pred === "Q" ? !!w.Q : ((w.A >> x) & 1) === 1;
    if (f.tag === "not") return !go(f.body);
    if (f.tag === "and") return go(f.left) && go(f.right);
    if (f.tag === "or") return go(f.left) || go(f.right);
    if (f.tag === "imp") return !go(f.left) || go(f.right);
    if (f.tag === "iff") return go(f.left) === go(f.right);
    if (f.tag === "all") return things.every((y) => holds(f.body, w, y));
    if (f.tag === "ex") return things.some((y) => holds(f.body, w, y));
    return false;
  };

  it("two small statements with the same English mean the same, even if one misses the commas", () => {
    const A = atom("A", v("x"));
    const leaves = [atom("P"), atom("Q"), all("x", "Thing", A), ex("x", "Thing", A)];
    const joins = [and, or, imp, iff];
    const pairs = (xs: Formula[], ys: Formula[]) => xs.flatMap((x) => ys.flatMap((y) => joins.map((j) => j(x, y))));
    const two = [...leaves, ...leaves.map(not), ...pairs(leaves, leaves), ...[...pairs([A], leaves.slice(0, 2)), ...pairs(leaves.slice(0, 2), [A]), not(A)].flatMap((f) => [all("x", "Thing", f), ex("x", "Thing", f)])];
    const three = [...two, ...two.map(not), ...pairs(two, leaves), ...pairs(leaves, two), ...pairs(two.filter((_, i) => i % 3 === 0), two.filter((_, i) => i % 4 === 1))];
    expect(three.length).toBeGreaterThan(5000);
    const said = new Map<string, { f: Formula; truth: string }>();
    for (const f of three) {
      const text = englishStatement(LOGIC, f).replace(/,/g, "");
      const truth = TABLE.map((w) => +holds(f, w)).join("");
      const other = said.get(text);
      if (other && other.truth !== truth) expect.fail(`"${text}" stands for ${printStatement(LOGIC, other.f)} and for ${printStatement(LOGIC, f)}`);
      if (!other) said.set(text, { f, truth });
    }
  });
});

describe("names", () => {
  const forms: ProblemSpec = { theory: ARITH, vars: { n: "Nat" }, goal: "n = 0 ∨ ∃k : Nat. n = k + 1" };

  it("a number is never said to be one more than itself", () => {
    const r = check(forms, n("forms", { on: "n" }));
    const leads = r.steps.map((s) => s.lead).filter(Boolean);
    expect(leads[1]).toMatch(/^Case `n = m \+ 1`\./);
    // k is bound in the goal and m is in use, so both would be confusing.
    expect(check({ ...forms, vars: { n: "Nat", m: "Nat" } }, n("forms", { on: "n" })).steps[2]!.key).toBe("i + 1");
  });

  it("a given's name is not used again further down, even when that given is gone", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ∧ Q ⇒ R" };
    const r = check(spec, n("assume", {}, n("apart", { given: "h1" })));
    const names = r.open[0]!.state.givens.map((g) => g.name);
    expect(names).toHaveLength(2);
    expect(names).not.toContain("h1");
    // Two steps further down, h1 is still taken.
    const later = check(spec, n("assume", {}, n("apart", { given: "h1", names: ["p", "q"] }, n("claim", { statement: "P ⇒ P" }))));
    expect(later.root.sub[0]!.sub[0]!.sub[1]!.state.givens.map((g) => g.name)).toEqual(["p", "q", "h2"]);
    const typed = check(spec, n("assume", {}, n("apart", { given: "h1", names: ["h1", "q"] })));
    expect(typed.status).toBe("wrong");
    for (const f of FIXTURES) {
      const full = check(f, f.proof);
      for (const s of full.steps) for (const x of s.sub) for (const g of x.state.givens) {
        const before = s.state.givens.find((b) => b.name === g.name);
        if (!before) expect(s.state.used ?? [], `${f.name}: ${g.name}`).not.toContain(g.name);
      }
    }
  });

  const size: ProblemSpec = { theory: ARITH, goal: "∀t : Term. t is a value ⇒ 1 ≤ size(t)" };
  it("every move that brings in names of its own lets them be chosen", () => {
    expect(places(size, n("setup", { names: ["w", "val"] }))).toEqual(["val: w is a value ⊢ 1 ≤ size(w)"]);
    expect(places({ theory: ARITH, goal: "∀t : Term. t ⟶ t ⇒ 0 = 1" }, n("induction", { on: "t", names: ["", "", "", "s, hyp"] }))[3]).toBe("hyp: s ⟶ s ⇒ 0 = 1 ⊢ succ s ⟶ succ s ⇒ 0 = 1");
    expect(places({ theory: ARITH, goal: "∀t : Term. size(t) = 0" }, n("strong", { on: "t", measure: "size(t)", names: ["u", "smaller"] }))[0]).toMatch(/^smaller: .* ⊢ size\(u\) = 0$/);
    const steps: ProblemSpec = { theory: ARITH, vars: { t: "Term", u: "Term" }, givens: [{ name: "s", statement: "succ t ⟶ u" }], goal: "size(u) ≤ size(t)" };
    expect(places(steps, n("inversion", { given: "s", names: ["w, step"] }))[0]).toMatch(/step: t ⟶ w/);
    const d = check({ theory: ARITH, goal: "∀t, u : Term. t ⟶ u ⇒ size(u) ≤ size(t)" }, n("derivation", { on: "", names: ["", "", "a, a', b, c, sub, hyp"] }));
    const third = d.root.sub[2]!.state;
    expect(third.givens.map((g) => g.name)).toEqual(["sub", "hyp"]);
    expect(third.vars.map((x) => x.name)).toEqual(["a", "a'", "b", "c"]);
    expect(check({ theory: ARITH, vars: { t: "Term" }, goal: "t = t ⇒ 0 = 1" }, n("forms", { on: "t", names: ["", "", "", "part"] })).root.sub[3]!.state.vars.map((x) => x.name)).toEqual(["part"]);
  });

  it("wrong choices are told, and a blank leaves the choice to the checker", () => {
    expect(trouble(size, n("setup", { names: ["w", "x", "y"] }))).toBe("too-many-names @ ");
    expect(trouble(size, n("setup", { names: ["succ"] }))).toMatch(/ @ $/);
    expect(places(size, n("setup", { names: ["", "val"] }))).toEqual(["val: t is a value ⊢ 1 ≤ size(t)"]);
  });

  it("with the names written out, a step put in before them changes nothing further down", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ⇒ (P ⇒ Q) ⇒ Q" };
    const p = open(spec);
    const args = pinNames(p, p.state, "setup");
    expect(args).toEqual({ names: ["h1", "h2"] });
    const rest = (a: object) => n("setup", { ...a }, n("use", { given: "h2", facts: ["h1"] }));
    expect(check(spec, rest({})).status).toBe("proved");
    const before = (inner: ProofNode) => n("claim", { statement: "R ⇒ R" }, n("setup"), inner);
    expect(check(spec, before(rest({}))).status).not.toBe("proved");
    // The claim is called h1 itself, so its name is chosen away from those below.
    const claim = n("claim", { statement: "R ⇒ R", name: "c" }, n("setup"), rest(args));
    expect(check(spec, claim).status).toBe("proved");
    expect(pinNames(p, p.state, "setup", {}, new Set(["h1"]))).toEqual({ names: [expect.not.stringMatching(/^h1$/), "h2"] });
    // Nothing to write out, or nothing that works: the arguments as they were.
    const bad = { side: "left" };
    expect(pinNames(p, p.state, "choose", bad)).toBe(bad);
    expect(pinNames(p, p.state, "induction", bad)).toBe(bad);
  });

  it("the names written out give the same state in every step of the real proofs", () => {
    let seen = 0;
    for (const f of FIXTURES) {
      const p = open(f);
      for (const s of steps(p, f.proof)) {
        if (!MOVES.get(s.move)?.pins) continue;
        const args = pinNames(p, s.state, s.move, s.args);
        expect(args.names, `${f.name}: ${s.move}`).toBeDefined();
        const [a, b] = [applyMove(p, s.state, s.move, s.args), applyMove(p, s.state, s.move, args)];
        expect("subgoals" in b && b.subgoals.map((g) => g.state)).toEqual("subgoals" in a && a.subgoals.map((g) => g.state));
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it("a case like another one: by key, by constructor or rule, or by number", () => {
    const spec: ProblemSpec = { theory: ARITH, goal: "∀t : Term. 1 ≤ size(t)" };
    const end = n("unfold", { what: ["size"] }, n("arith"));
    for (const to of ["succ t1", "succ", "4", 4]) {
      const r = check(spec, n("induction", { on: "t" }, end, end, end, end, n("similar", { to }), n("similar", { to }), end));
      expect(r.status, `${to}: ${r.problem?.message}`).toBe("proved");
      expect(r.root.sub[4]!.say, String(to)).toMatch(/succ t1/);
    }
    expect(trouble(spec, n("induction", { on: "t" }, end, end, end, end, n("similar", { to: "5" })))).toBe("no-such-case @ 4");
  });
});

describe("a theory that contradicts itself is refused", () => {
  const nat = (equations: string[], more: object = {}) => () => createTheory({ id: "x", title: "x", functions: [{ name: "f", args: ["Nat"], result: "Nat", equations }], ...more });
  it("the left side of an equation takes a thing apart by how it is built, never by adding", () => {
    expect(() => createTheory({ id: "x", title: "x", functions: [{ name: "f", args: ["Nat"], result: "Nat", equations: ["f(n + m) = n"] }] })).toThrow();
    expect(nat(["f(0) = 0", "f(n + 1) = n"])).not.toThrow();
    expect(() => createTheory({ id: "x", title: "x", predicates: [{ name: "p", args: ["Nat"] }], defs: [{ name: "d", statement: "p(n + m)", means: "n = 0" }] })).toThrow();
    // A set has no constructors, so its definitions may speak of a union.
    expect(SETS.defs.length).toBeGreaterThan(0);
  });
  it("no two equations fit the same thing, whichever two they are", () => {
    expect(nat(["f(0) = 0", "f(n + 2) = 0", "f(n) = 1"])).toThrow();
    expect(nat(["f(0) = 0", "f(n + 1) = 0", "f(0) = 1"])).toThrow();
  });

  const pred = (...defs: [string, string][]) => () =>
    createTheory({ id: "x", title: "x", predicates: [{ name: "p", args: ["Nat"] }, { name: "q", args: ["Nat"] }], defs: defs.map(([statement, means], i) => ({ name: `d${i}`, statement, means })) });
  it("no two definitions fit the same thing", () => {
    expect(pred(["p(0)", "q(0)"], ["p(n)", "¬q(n)"])).toThrow(/same thing/);
    expect(pred(["p(0)", "q(0)"], ["p(n + 1)", "¬q(n)"])).not.toThrow();
  });
  it("a definition uses itself only for something smaller", () => {
    expect(pred(["p(n)", "¬p(n)"])).toThrow(/uses p/);
    expect(pred(["p(0)", "q(0)"], ["p(n + 1)", "¬p(n + 1)"])).toThrow(/not smaller/);
    expect(pred(["p(0)", "q(0)"], ["p(n + 1)", "∀n : Nat. ¬p(n)"])).toThrow(/not smaller/);
    expect(pred(["p(0)", "q(0)"], ["p(n + 1)", "¬p(n)"])).not.toThrow();
  });
  it("a theory that builds on another cannot change what its facts say", () => {
    const base = createTheory({
      id: "b",
      title: "b",
      sorts: [{ name: "Thing", one: "thing", many: "things" }],
      metavariables: { x: "Thing", y: "Thing", z: "Thing" },
      predicates: [{ name: "R", args: ["Thing", "Thing"] }, { name: "S", args: ["Thing"] }],
      rules: [{ name: "R1", conclusion: "R(x, x)" }],
      facts: [{ name: "only", statement: "∀x, y : Thing. R(x, y) ⇒ x = y", summary: "R holds only of a thing and itself." }],
    });
    expect(() => createTheory({ id: "c", title: "c", extends: base, rules: [{ name: "R2", conclusion: "R(x, y)" }] })).toThrow();
    expect(() => createTheory({ id: "c", title: "c", extends: base, rules: [{ name: "S1", conclusion: "S(x)" }] })).not.toThrow();
  });
});

describe("truth in small worlds", () => {
  it("a variable introduced again inside does not limit the outer one", () => {
    for (const [text, truth] of [["∃n : Nat. (∃n : Nat. n = 5) ∧ n = 3", true], ["∃n : Nat. (∃n : Nat. n = 3) ∧ n = 4 ∧ n = 5", false]] as const) {
      const r = new World(NUMBERS).truth(read(NUMBERS, text));
      if (truth) expect(r, text).toBe(true);
      else expect(r, text).not.toBe(true);
    }
  });

  it("looking for a counterexample ends soon, whatever the statement", () => {
    for (const text of ["∀t : Term. ∃u : Term. u ⟶ t", "∀t : Term. ∃u, w : Term. u ⟶ w ∧ w ⟶ t", "∀t, u : Term. (∃w : Term. w ⟶ t ∧ w ⟶ u) ⇒ t = u", "∀t : Term. (∀u : Term. ∃w : Term. w ⟶ u) ⇒ 0 = t"]) {
      const start = performance.now();
      findCounterexample(ARITH, read(ARITH, text));
      // It takes a tenth of this; the rest is for a slow machine that does other things too.
      expect(performance.now() - start, text).toBeLessThan(2500);
    }
    // What is easy to refute is still refuted.
    expect(findCounterexample(ARITH, read(ARITH, "∀t : Term. t : Nat ⇒ t is a value"))).not.toBeNull();
  });

  it("a world is described by what the statement is about", () => {
    const f = read(LOGIC, "P ⇒ Q");
    const state = (goal: Formula) => ({ vars: [], givens: [], goal });
    const w = findWorldAgainst(LOGIC, state(f))!;
    const said = describeWorld(w.world, f);
    expect(said).toMatch(/`P`/);
    expect(said).not.toMatch(/`R`|`S`|Likes|A\(|thing/);
    expect(said).toMatch(/`Q`/);
    const g = read(LOGIC, "∀x : Thing. A(x)");
    expect(findWorldAgainst(LOGIC, state(g))!.message).toMatch(/`x` is /);
  });
});

describe("moves the review asked for", () => {
  it("there is always some thing", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "(∀x : Thing. A(x)) ⇒ ∃x : Thing. A(x)" };
    const proof = (args: object) => n("setup", {}, n("some", { ...args }, n("use", { given: "h1", terms: ["x"] }, n("witness", { terms: ["x"] }))));
    expect(check(spec, proof({})).status).toBe("proved");
    expect(check(spec, proof({ sort: "thing" })).status).toBe("proved");
    expect(trouble(spec, proof({ sort: "dog" }))).toBe("unknown-sort @ 0");
    expect(movesThatFit(open(spec), open(spec).state).map((m) => m.id)).toContain("some");
    // A term can always be written down, so there is no need for one without a name.
    const terms = open({ theory: ARITH, goal: "∃t : Term. t is a value" });
    expect(movesThatFit(terms, terms.state).map((m) => m.id)).not.toContain("some");
  });

  it("a given can go back into the goal, so that an induction can start", () => {
    const spec: ProblemSpec = { theory: NUMBERS, goal: "∀n : Nat. n = n ⇒ n + 0 = n" };
    const early: ProblemSpec = { theory: NUMBERS, vars: { n: "Nat" }, givens: [{ name: "a", statement: "0 < n" }, { name: "b", statement: "1 < n" }], goal: "0 < n + n" };
    expect(message(early, n("induction", { on: "n" }))).toMatch(/put a back into what you want/);
    expect(places(early, n("putBack", { givens: ["a", "b"] }))).toEqual([" ⊢ 0 < n ⇒ 1 < n ⇒ 0 < n + n"]);
    expect(check(early, n("putBack", { givens: ["a", "b"] }, n("induction", { on: "n" }))).status).toBe("unfinished");
    expect(trouble(early, n("putBack", { givens: ["a", "a"] }))).toBe("given-twice @ ");
    // Without the move, nobody is sent to it.
    expect(message({ ...early, moves: ["induction"] }, n("induction", { on: "n" }))).not.toMatch(/put a back/);
    expect(check(spec, n("setup")).status).not.toBe("wrong");
  });

  it("an if-part that says a = a needs nobody to show it", () => {
    const givens = [{ name: "h", statement: "∀m : Nat. m = m ⇒ m < 5 ⇒ n = 5" }, { name: "k", statement: "2 < 5" }];
    const spec: ProblemSpec = { theory: ARITH, vars: { n: "Nat" }, givens, goal: "n = 5" };
    expect(check(spec, n("use", { given: "h", terms: ["2"], facts: ["", "k"] })).status).toBe("proved");
    // With nothing chosen, what is left has no such if-part in front.
    const open_: ProblemSpec = { ...spec, vars: { n: "Nat", j: "Nat" }, givens: [{ name: "h", statement: "∀m : Nat. m = m ⇒ m < j ⇒ n = 5" }] };
    expect(places(open_, n("use", { given: "h", terms: ["2"] }))[0]).toMatch(/h1: 2 < j ⇒ n = 5 ⊢/);
    const other: ProblemSpec = { ...spec, givens: [{ name: "h", statement: "∀m : Nat. m = 3 ⇒ m < 5 ⇒ n = 5" }, { name: "k", statement: "2 < 5" }, { name: "k3", statement: "3 < 5" }] };
    expect(trouble(other, n("use", { given: "h", terms: ["2"], facts: ["", "k"] }))).toBe("incomplete @ ");
    expect(check(other, n("use", { given: "h", terms: ["3"], facts: ["", "k3"] })).status).toBe("proved");
    const cited: ProblemSpec = { theory: ARITH, lemmas: [{ name: "l", statement: "∀m : Nat. m = m ⇒ 0 ≤ m" }], vars: { n: "Nat" }, goal: "0 ≤ n" };
    expect(check(cited, n("cite", { lemma: "l", terms: ["n"] })).status).toBe("proved");
  });
});

describe("a proof as prose", () => {
  const text = (spec: ProblemSpec, proof: ProofNode) => proofText(open(spec), check(spec, proof));
  it("speaks of cases only where there are some", () => {
    expect(text({ theory: LOGIC, goal: "P ⇒ P" }, n("setup"))).not.toMatch(/case/);
    expect(text({ theory: LOGIC, goal: "P ⇒ P" }, n("claim", { statement: "Q ⇒ Q" }, n("setup"), n("setup")))).not.toMatch(/case/);
    expect(text({ theory: LOGIC, goal: "P ∨ P ⇒ P" }, n("setup", {}, n("cases", { given: "h1" })))).toMatch(/Every case is covered/);
    expect(text({ theory: LOGIC, goal: "P ⇒ P ∧ P" }, n("setup", {}, n("split")))).toMatch(/Every part is shown/);
  });
  it("only the proof of a claim is set in", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ⇒ P" };
    const p = proofParagraphs(open(spec), check(spec, n("claim", { statement: "Q ⇒ Q" }, n("setup"), n("setup"))));
    expect(p.find((x) => x.path.join() === "0")!.level).toBe(p[0]!.level + (p[0]!.path.length ? 0 : 1));
    expect(p.find((x) => x.path.join() === "1")?.level ?? 0).toBe(0);
    expect(text(spec, n("claim", { statement: "Q ⇒ Q" }, n("setup"), n("setup")))).toMatch(/\nProof\. \S/);
  });
  it("names an example that has the same name once", () => {
    const spec: ProblemSpec = { theory: LOGIC, vars: { x: "Thing" }, givens: [{ name: "h", statement: "A(x)" }], goal: "∃x : Thing. A(x)" };
    expect(text(spec, n("witness", { terms: ["x"] }))).toMatch(/Take `x`\./);
    expect(text(spec, n("witness", { terms: ["x"] }))).not.toMatch(/`x` for `x`/);
  });
  it("says that a case cannot happen when the givens clash", () => {
    const spec: ProblemSpec = { theory: NUMBERS, vars: { n: "Nat" }, givens: [{ name: "a", statement: "n = 1" }, { name: "b", statement: "n = 2" }], goal: "n = 7" };
    expect(text(spec, n("equal", { using: ["a", "b"] }))).toMatch(/a and b cannot both hold, so this cannot happen/);
    expect(text(spec, n("arith", { using: ["a", "b"] }))).toMatch(/a and b cannot both hold, so this cannot happen/);
    expect(text({ ...spec, goal: "n = 1 + 0" }, n("arith", { using: ["a"] }))).not.toMatch(/cannot/);
  });
  it("strong induction says what the hypothesis is", () => {
    expect(text({ theory: ARITH, goal: "∀t : Term. 1 ≤ size(t)" }, n("strong", { on: "t", measure: "size(t)" }))).toMatch(/the claim already holds for every term `t'` with `size\(t'\) < size\(t\)`/);
  });
});

describe("messages say what to do", () => {
  it("an exactly-when read from the wrong side", () => {
    const spec: ProblemSpec = { theory: LOGIC, givens: [{ name: "a", statement: "P ⇔ Q" }, { name: "b", statement: "Q" }], goal: "P" };
    expect(message(spec, n("use", { given: "a", facts: ["b"] }))).toMatch(/read a backward/);
    expect(check(spec, n("use", { given: "a", facts: ["b"], direction: "backward" })).status).toBe("proved");
  });
  it("an exactly-when read backward, with nothing shown yet", () => {
    const spec: ProblemSpec = { theory: LOGIC, vars: { x: "Thing" }, givens: [{ name: "a", statement: "∀x : Thing. A(x) ⇔ B(x)" }], goal: "P" };
    expect(places(spec, n("use", { given: "a", terms: ["x"], direction: "backward" }))[0]).toMatch(/h1: B\(x\) ⇒ A\(x\) ⊢/);
    expect(places(spec, n("use", { given: "a", terms: ["x"], direction: "forward" }))[0]).toMatch(/h1: A\(x\) ⇒ B\(x\) ⊢/);
  });
  it("a denial of two things together and one of them", () => {
    const spec: ProblemSpec = { theory: LOGIC, givens: [{ name: "a", statement: "¬(P ∧ Q)" }, { name: "b", statement: "Q" }], goal: "R" };
    for (const args of [{ given: "a", other: "b" }, { given: "b", other: "a" }]) expect(message(spec, n("contradiction", args))).toMatch(/not all of its parts hold.*Show `P ∧ Q` first/);
  });
  it("a set operation is spelled out through what is in it", () => {
    const spec: ProblemSpec = { theory: SETS, vars: { x: "Thing", A: "Set", B: "Set" }, goal: "x ∈ A ∪ B" };
    expect(message(spec, n("unfold", { symbols: ["∪"], what: ["∪"] }))).toMatch(/spell out `∈`|Choose what/);
    const field = MOVES.get("unfold")!.fields.find((f) => f.kind === "symbols")!.name;
    expect(message(spec, n("unfold", { [field]: ["∪"] }))).toMatch(/spell out `∈`/);
  });
  it("a rule that needs a variable to have a shape, or the same thing twice", () => {
    const step: ProblemSpec = { theory: ARITH, vars: { t: "Term", u: "Term" }, goal: "t ⟶ u" };
    expect(message(step, n("rule", { rule: "E-If" }))).toMatch(/`t` would have to be `if .*Look at the cases for `t` first/);
    expect(message({ ...step, moves: ["rule"] }, n("rule", { rule: "E-If" }))).not.toMatch(/Look at the cases/);
    expect(message({ theory: RELATIONS, vars: { x: "Thing", y: "Thing" }, goal: "x ⇝* y" }, n("rule", { rule: "R-Refl" }))).toMatch(/needs the same thing for `x` in both places, but here they are `x` and `y`/);
  });
  it("nothing in them is for programmers", () => {
    for (const m of MOVES.values()) expect(`${m.title} ${m.summary}`).not.toMatch(/—|undefined/);
  });
});

describe("what a move still needs", () => {
  const spec: ProblemSpec = { theory: LOGIC, vars: { y: "Thing" }, givens: [{ name: "a", statement: "∀x : Thing. A(x) ⇒ B(x)" }, { name: "b", statement: "A(y)" }], goal: "B(y)" };
  const p = open(spec);
  it("lists the things to put in and the facts to show, and fills in what is settled", () => {
    const blank = slots(p, p.state, "use", { given: "a" });
    expect(blank.map((s) => [s.field, s.index ?? null, s.kind, s.filled])).toContainEqual(["terms", 0, "term", false]);
    const fact = (args: object) => slots(p, p.state, "use", { given: "a", ...args }).find((s) => s.field === "facts")!;
    expect(printStatement(LOGIC, fact({ terms: ["y"] }).statement!)).toBe("A(y)");
    expect(printStatement(LOGIC, fact({}).statement!)).toBe("A(x)");
    expect(fact({ facts: ["b"] }).filled).toBe(true);
    // It says what is wanted, not which given that is.
    expect(fact({ terms: ["y"] }).label).toBe("a fact that shows `A(y)`");
    expect(blank.find((s) => s.field === "terms")).toMatchObject({ sort: "Thing", name: "x" });
  });
  it("one for each thing of a for-some, and the loose variables of a rule", () => {
    const some = open({ theory: ARITH, goal: "∃t : Term. ∃n : Nat. size(t) = n" });
    expect(slots(some, some.state, "witness").map((s) => s.sort)).toEqual(["Term", "Nat"]);
    const typed = open({ theory: LOGIC, givens: [{ name: "h", statement: "¬P" }], goal: "Q" });
    expect(printStatement(LOGIC, slots(typed, typed.state, "contradiction", { given: "h" }).find((s) => s.field === "other")!.statement!)).toBe("P");
  });
  it("never throws, whatever it is given, and offers only what is there", () => {
    for (const f of FIXTURES) {
      const q = open(f);
      for (const s of steps(q, f.proof)) for (const m of MOVES.keys()) for (const args of [{}, s.args, { given: "h1", terms: [null, 7, "("], facts: "x" }, null as never]) expect(Array.isArray(slots(q, s.state, m, args))).toBe(true);
    }
    expect(slots(p, p.state, "no such move")).toEqual([]);
    const forms = open({ theory: ARITH, vars: { t: "Term" }, goal: "size(t) = 1" });
    expect(slots(forms, forms.state, "unfold").filter((s) => s.kind === "symbols").flatMap((s) => s.choices?.map((c) => c.value) ?? [])).toEqual(symbolsToSpellOut(new Work(ARITH, forms.lemmas, forms.state, {})).map((s) => s.id));
  });
  it("only what the statements use can be spelled out", () => {
    const q = open({ theory: ARITH, vars: { t: "Term" }, goal: "size(t) = 1" });
    expect(symbolsToSpellOut(new Work(ARITH, q.lemmas, q.state, {})).map((s) => s.id)).toEqual(["size"]);
    const none = open({ theory: LOGIC, goal: "P" });
    expect(movesThatFit(none, none.state).map((m) => m.id)).not.toContain("unfold");
  });
  it("a move that an earlier result makes possible is offered", () => {
    const q = open({ theory: LOGIC, givens: [], lemmas: [{ name: "l", statement: "¬P" }], goal: "P ⇒ Q" });
    const inside = checkProof(q, n("setup")).open[0]!.state;
    expect(movesThatFit(q, inside).map((m) => m.id)).toContain("contradiction");
    // Bringing one in is what `cite` is for, unless there is no such move.
    expect(movesThatFit(q, inside).map((m) => m.id)).not.toContain("use");
    expect(movesThatFit({ ...q, moves: new Set(["use"]) }, inside).map((m) => m.id)).toEqual(["use"]);
  });
});

describe("nothing makes the checker throw", () => {
  it("a case like another one is a move like the others: it can be left out of an exercise", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ∨ P ⇒ P ∨ Q", moves: ["setup", "cases", "choose"] };
    const proof = n("setup", {}, n("cases", { given: "h1" }, n("choose", { side: "left" }), n("similar", { to: "1" })));
    expect(check(spec, proof).status).toBe("wrong");
    expect(check({ ...spec, moves: [...spec.moves!, "similar"] }, proof).status).toBe("proved");
  });
  it("a problem that is not one", () => {
    for (const x of [null, undefined, 7, "x", [], {}, { theory: LOGIC }, { theory: null, goal: "P" }]) expect(openProblem(x as never).ok).toBe(false);
  });
  it("arguments that fail when they are read", () => {
    const p = open({ theory: LOGIC, givens: [{ name: "h", statement: "P" }], goal: "P" });
    const trap = { get given(): string { throw new Error("trap"); } };
    expect(applyMove(p, p.state, "exact", trap)).toMatchObject({ kind: "wrong" });
    expect(checkProof(p, { move: "exact", args: trap } as never).status).toBe("wrong");
    expect(checkProof(p, { get move(): string { throw new Error("trap"); } } as never).status).toBe("wrong");
  });
  it("names that mean something else are refused", () => {
    for (const name of ["goal", "everywhere", "", " ", "_", "a,b"]) expect(openProblem({ theory: LOGIC, givens: [{ name, statement: "P" }], goal: "P" }).ok, name).toBe(false);
    expect(openProblem({ theory: LOGIC, givens: [{ name: "fine", statement: "P" }], goal: "P" }).ok).toBe(true);
  });
  it("a result that says what is to be proved is refused", () => {
    const goal = "∀x : Thing. A(x) ⇒ A(x) ∨ B(x)";
    expect(openProblem({ theory: LOGIC, lemmas: [{ name: "l", statement: "∀y : Thing. A(y) ⇒ A(y) ∨ B(y)" }], goal }).ok).toBe(false);
    expect(openProblem({ theory: LOGIC, lemmas: [{ name: "l", statement: goal }], vars: { x: "Thing" }, givens: [{ name: "h", statement: "A(x)" }], goal: "A(x) ∨ B(x)" }).ok).toBe(false);
  });
});

describe("mistakes in the checker that no test noticed", () => {
  it("a case cannot be like one that is still open", () => {
    expect(check({ theory: LOGIC, goal: "P ∨ Q ⇒ P" }, n("assume", { names: ["h"] }, n("cases", { given: "h" }, null, n("similar", { to: "1" })))).status).not.toBe("proved");
    const r = check({ theory: LOGIC, goal: "P ∨ Q ⇒ R" }, n("assume", {}, n("cases", { given: "h1" }, null, n("similar", { to: "1" }))));
    expect(r.root.sub[0]!.sub[1]!.status).not.toBe("done");
  });
  it("the hypothesis of strong induction speaks about a variable of its own", () => {
    const spec: ProblemSpec = { theory: NUMBERS, vars: { "n'": "Nat" }, givens: [{ name: "k", statement: "n' = 9" }], goal: "∀n : Nat. n ≠ n' ∧ n ≠ 5" };
    const hyp = check(spec, n("strong", { on: "n" })).open[0]!.state.givens.find((g) => g.name === "IH")!.statement;
    if (hyp.tag !== "all") throw new Error("not a for-all");
    expect(hyp.v).not.toBe("n'");
    expect(printStatement(NUMBERS, hyp)).toMatch(/≠ n'/);
  });
  it("the parts of a thing are new", () => {
    const spec: ProblemSpec = { theory: ARITH, vars: { t1: "Term", t: "Term" }, goal: "t = t1" };
    for (const s of ["forms", "induction"].flatMap((move) => check(spec, n(move, { on: "t" })).root.sub)) {
      const names = s.state.vars.map((x) => x.name);
      expect(new Set(names).size).toBe(names.length);
      expect(names).toContain("t1");
    }
  });
  const EVEN = createTheory({
    id: "q",
    title: "q",
    predicates: [{ name: "Ev", args: ["Nat"] }],
    functions: [{ name: "tw", args: ["Nat"], result: "Nat", equations: ["tw(n) = n + n"] }],
    rules: [{ name: "Ev1", conclusion: "Ev(tw(n))" }],
  });
  it("an equation that inversion cannot solve is given, not taken for impossible and not lost", () => {
    const r = check({ theory: EVEN, goal: "¬Ev(2)" }, n("assume", {}, n("inversion", { given: "h1" })));
    expect(r.status).toBe("unfinished");
    expect(r.open[0]!.state.givens.map((g) => printStatement(EVEN, g.statement)).join()).toMatch(/tw\(\w+\) = 2|2 = tw\(\w+\)/);
  });
  it("not both is not neither", () => {
// To show both parts, it is not enough that they cannot both fail.
    expect(trouble({ theory: NUMBERS, vars: { n: "Nat" }, goal: "0 = 0 ∧ 0 < n" }, n("arith"))).toBe("not-by-arithmetic @ ");
    expect(check({ theory: NUMBERS, vars: { n: "Nat" }, goal: "0 = 0 ∧ 0 < n + 1" }, n("arith")).status).toBe("proved");
  });
  it("what a rule brings in has a name of its own, apart from the variables that are there", () => {
const spec: ProblemSpec = { theory: RELATIONS, vars: { y: "Thing", z: "Thing" }, givens: [{ name: "h", statement: "y ⇝* z" }], goal: "z = y" };
    // One step from y to something, which is not y itself.
    expect(places(spec, n("inversion", { given: "h", names: ["", "w, s, r"] })).join()).toMatch(/s: y ⇝ w, r: w ⇝\* z ⊢ z = y/);
    expect(places(spec, n("inversion", { given: "h" })).join()).not.toMatch(/y ⇝ y[, ]/);
  });
});

describe("what the proof builder needs", () => {
  /** A proof with the names of every step written out, as the builder stores it. */
  const written = (p: Problem, proof: ProofNode): ProofNode => {
    const go = (x: ProofNode | null | undefined, state: Problem["state"]): ProofNode | null => {
      if (!x || x.move === SIMILAR) return x ?? null;
      const args = pinNames(p, state, x.move, x.args);
      const r = applyMove(p, state, x.move, args);
      return { move: x.move, args, sub: "condition" in r ? x.sub : r.subgoals.map((g, i) => go(x.sub?.[i], g.state)) };
    };
    return go(proof, p.state)!;
  };

  it("names written out for one case do not get in the way of a case that is just like it", () => {
    const ex = proofExercises.find((e) => e.id === "px-repeat");
    if (ex?.kind !== "proof") throw new Error("no such sample");
    const p = open({ theory: ARITH, goal: ex.goal, lemmas: ex.lemmas?.map(({ name, statement }) => ({ name, statement })) });
    const proof = written(p, ex.solution!);
    const inversions = JSON.stringify(proof).match(/"move":"inversion","args":\{[^}]*"names"/g);
    expect(inversions!.length).toBeGreaterThan(5);
    const r = checkProof(p, proof);
    expect(r.problem?.message ?? "").toBe("");
    expect(r.status).toBe("proved");
    for (const f of FIXTURES) expect(check(f, written(open(f), f.proof!)).status, f.name).toBe("proved");
  });

  it("a name keeps its kind when the other case brings in fewer variables", () => {
    const T = createTheory({
      id: "boxes",
      title: "Boxes",
      sorts: [{ name: "Thing", one: "thing", many: "things" }, { name: "Box", one: "box", many: "boxes", constructors: [{ name: "box", args: ["Thing"] }] }],
      metavariables: { x: "Thing", y: "Thing", b: "Box" },
      predicates: [{ name: "Full", args: ["Box"] }, { name: "Red", args: ["Thing"] }, { name: "Odd", args: [] }],
      rules: [{ name: "F", premises: ["Red(x)"], conclusion: "Full(box(x))" }],
    });
    const spec: ProblemSpec = { theory: T, vars: { b: "Box", y: "Thing" }, givens: [{ name: "all", statement: "∀x : Thing. Red(x) ⇒ Odd" }, { name: "h", statement: "Full(b) ∨ Full(box(y))" }], goal: "Odd" };
    const proof = (names: string) => n("cases", { given: "h" }, n("inversion", { given: "h", names: [names] }, n("use", { given: "all", facts: ["r"] })), n("similar", { to: "1" }));
    // The box b turns out to be box(w); of box(y) nothing new is learned but r.
    expect(message(spec, proof("w, r"))).toBe("");
    // It can bring in fewer givens too, if one of them is known there already, or find a name in use.
    const spots = createTheory({ id: "spots", title: "Spots", extends: T, predicates: [{ name: "Blue", args: ["Thing"] }, { name: "Tidy", args: ["Box"] }], rules: [{ name: "G", premises: ["Red(x)", "Blue(x)"], conclusion: "Tidy(box(x))" }] });
    const inv = n("inversion", { given: "h", names: ["w, r, s"] }, n("use", { given: "all", facts: ["r"] }));
    const all = { name: "all", statement: "∀x : Thing. Red(x) ⇒ Odd" };
    const tidy: ProblemSpec = { theory: spots, vars: { b: "Box", y: "Thing" }, givens: [all, { name: "k", statement: "Blue(y)" }, { name: "h", statement: "Tidy(b) ∨ Tidy(box(y))" }], goal: "Odd" };
    expect(message(tidy, n("cases", { given: "h" }, inv, n("similar", { to: "1" })))).toBe("");
    const taken: ProblemSpec = { ...tidy, givens: [all, { name: "h", statement: "Tidy(b)" }] };
    expect(message(taken, n("either", { statement: "Odd", names: ["q", "s"] }, inv, n("similar", { to: "1" })))).toBe("");
    // The same for a variable: in the case pred w, the name w is in use.
    const end = n("arith");
    const inner = n("forms", { on: "u", names: ["", "", "", "w"] }, ...Array.from({ length: 7 }, () => end));
    const outer = n("forms", { on: "t", names: ["", "", "", "a", "w"] }, end, end, end, inner, n("similar", { to: "succ" }), end, end);
    expect(message({ theory: ARITH, vars: { t: "Term", u: "Term" }, goal: "0 ≤ size(t) + size(u)" }, outer)).toBe("");
    // The names still have to fit where they are written.
    expect(trouble(spec, proof("w, r, s"))).toBe("too-many-names @ 0");
  });

  it("the repeated proof can still fail", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ∨ Q ⇒ P ∨ R" };
    expect(trouble(spec, n("setup", { names: ["h"] }, n("cases", { given: "h" }, n("choose", { side: "left" }), n("similar", { to: "1" }))))).toBe("not-similar @ 0.1");
  });

  it("`either` takes a name for each case, and still one for both", () => {
    const spec: ProblemSpec = { theory: LOGIC, goal: "P ∨ ¬P" };
    const names = (args: object) => check(spec, n("either", { statement: "Q", ...args })).root.sub.map((s) => s.state.givens.at(-1)!.name);
    expect(names({ name: "q" })).toEqual(["q", "q"]);
    expect(names({ names: ["q", "nq"] })).toEqual(["q", "nq"]);
    expect(names({ names: ["", "nq"], name: "q" })).toEqual(["q", "nq"]);
    expect(names({})).toEqual(["h1", "h1"]);
    const p = open(spec);
    expect(pinNames(p, p.state, "either", { statement: "Q", name: "q" }).names).toEqual(["q", "q"]);
  });

  it("the picker finds what it says about a repeated case, and MOVES has only moves on a state", () => {
    expect(SIMILAR_MOVE.id).toBe(SIMILAR);
    expect(`${SIMILAR_MOVE.title}. ${SIMILAR_MOVE.summary}`).toMatch(/^Just like an earlier case\. .+\.$/);
    expect(MOVES.has(SIMILAR)).toBe(false);
    expect(freshName("h1", new Set(["h1"]))).toBe("h2");
    expect(showStatement(LOGIC, read(LOGIC, "P and Q"))).toBe("P ∧ Q");
  });

  it("a counterexample can be a choice for the letters", () => {
    const f = "P ∨ Q ⇒ P ∧ Q";
    expect(checkCounterexample(LOGIC, f, { P: "true", Q: "false" })).toMatchObject({ ok: true, message: "When `P` is true and `Q` is false, every if-part is true, but `P ∧ Q` is false." });
    expect(checkCounterexample(LOGIC, f, { P: "true", Q: "true" })).toMatchObject({ ok: false, condition: "still-true" });
    expect(checkCounterexample(LOGIC, f, { P: "false", Q: "false" })).toMatchObject({ ok: false, condition: "if-part-false" });
    expect(checkCounterexample(LOGIC, f, { P: "true" })).toMatchObject({ ok: false, condition: "incomplete" });
    expect(checkCounterexample(LOGIC, "⊥ ⇒ ⊥", {})).toMatchObject({ ok: false, condition: "not-for-all" });
  });
});
