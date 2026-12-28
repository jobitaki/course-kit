// Statements: reading, printing, substitution, English, and how all of it
// copes with nonsense.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { alphaEq, ARITH, badName, englishStatement, LOGIC, parseStatement, parseTerm, printStatement, printTerm, RELATIONS, SETS, subst, THEORIES, World, type Formula, type Theory } from "../src/core/logic/index.ts";
import { exactEq, freeVars, fn, replaceAll, substAll, v } from "../src/core/logic/ast.ts";
import { randomFormula, randomTerm, Rng, type Shape, type Vars } from "../testing/support/logicGen";

const seeds = fc.integer({ min: 0, max: 2 ** 30 });
const read = (theory: Theory, text: string, vars: Record<string, string> = {}): Formula => {
  const r = parseStatement(theory, text, { sortOf: (n) => (Object.hasOwn(vars, n) ? vars[n] : undefined), names: Object.keys(vars) });
  if (!r.ok) throw new Error(`${text}: ${r.message}`);
  return r.value;
};
const err = (theory: Theory, text: string, vars: Record<string, string> = {}): string => {
  const r = parseStatement(theory, text, { sortOf: (n) => vars[n], names: Object.keys(vars) });
  if (r.ok) throw new Error(`${text} was read as ${printStatement(theory, r.value)}`);
  return r.message;
};
const SHAPES: { shape: Shape; vars: Vars }[] = [
  { shape: { theory: LOGIC, sorts: ["Thing", "Nat"], preds: ["P", "Q", "A", "Likes", "≤"], equalities: ["Thing", "Nat"] }, vars: [{ name: "x", sort: "Thing" }, { name: "n", sort: "Nat" }] },
  { shape: { theory: SETS, sorts: ["Thing", "Set", "Nat"], preds: ["∈", "⊆", "<", "≤"], equalities: ["Set", "Nat", "Thing"] }, vars: [{ name: "x", sort: "Thing" }, { name: "A", sort: "Set" }, { name: "n", sort: "Nat" }] },
  { shape: { theory: RELATIONS, sorts: ["Thing"], preds: ["goes", "reaches"], equalities: ["Thing"] }, vars: [{ name: "x", sort: "Thing" }] },
  { shape: { theory: ARITH, sorts: ["Term", "Type", "Nat", "Set"], preds: ["step", "typing", "value", "numeric", "≤", "∈", "⊆"], equalities: ["Term", "Type", "Nat", "Set"] }, vars: [{ name: "t", sort: "Term" }, { name: "T", sort: "Type" }, { name: "n", sort: "Nat" }, { name: "A", sort: "Set" }] },
];

describe("reading and printing", () => {
  it("what is printed reads back as the same statement", async () => {
    await fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const { shape, vars } = r.pick(SHAPES);
        const f = randomFormula(r, shape, vars, r.int(5));
        const text = printStatement(shape.theory, f);
        const again = read(shape.theory, text, Object.fromEntries(vars.map((x) => [x.name, x.sort])));
        expect(exactEq(again, f), text).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });

  it("symbols and typed words say the same", () => {
    const pairs: [Theory, string, string][] = [
      [LOGIC, "P ∧ Q ⇒ R ∨ ¬S", "P /\\ Q => R \\/ ~S"],
      [LOGIC, "P ∧ Q ⇒ R ∨ ¬S", "if P and Q then R or not S"],
      [LOGIC, "P ⇔ Q", "P if and only if Q"],
      [LOGIC, "P ⇔ Q", "P <=> Q"],
      [LOGIC, "P ⇒ ⊥", "P implies contradiction"],
      [LOGIC, "∀x, y : Thing. Likes(x, y) ⇒ ∃z : Thing. A(z)", "for all x : Thing, for all y : Thing, if Likes(x, y) then there exists z : Thing. A(z)"],
      [LOGIC, "∀x : Thing. ¬A(x)", "forall x:Thing. not A(x)"],
      [LOGIC, "∀n : Nat. 0 ≤ n", "forall n:Nat. n >= 0"],
      [SETS, "∀A, B : Set. A ∩ B ⊆ A ∪ B", "forall A, B : Set. A inter B subset A union B"],
      [SETS, "∀x : Thing. x ∈ {x}", "forall x : Thing. x in {x}"],
      [SETS, "∀x : Thing. ¬(x ∈ ∅)", "forall x : Thing. not (x in empty)"],
      [ARITH, "∀t : Term. t is a value ⇒ ¬∃u : Term. t ⟶ u", "forall t : Term. if t is a value then not exists u : Term. t --> u"],
      [ARITH, "∀t : Term. ¬(t is a value)", "forall t : Term. t is not a value"],
      [ARITH, "∀t : Term. if t then 0 else succ t ⟶ 0", "forall t : Term. (if t then 0 else succ t) → 0"],
    ];
    for (const [theory, a, b] of pairs) {
      expect(exactEq(read(theory, a), read(theory, b)), `${a} | ${b}`).toBe(true);
      expect(printStatement(theory, read(theory, a))).toBe(a);
    }
  });

  it("each sign binds as the grammar says", () => {
    const same = (a: string, b: string) => expect(exactEq(read(LOGIC, a), read(LOGIC, b)), `${a} | ${b}`).toBe(true);
    same("P ⇒ Q ⇒ R", "P ⇒ (Q ⇒ R)");
    same("P ∧ Q ∨ R", "(P ∧ Q) ∨ R");
    same("¬P ∧ Q", "(¬P) ∧ Q");
    same("∀x : Thing. A(x) ⇒ P", "∀x : Thing. (A(x) ⇒ P)");
    same("P ∧ Q ∧ R", "P ∧ (Q ∧ R)");
    same("P ⇒ Q ⇔ R", "(P ⇒ Q) ⇔ R");
  });

  it("a numeral is read as the kind of thing that is needed", () => {
    expect(printStatement(ARITH, read(ARITH, "size(2) = 3"))).toBe("size(succ (succ 0)) = 3");
    expect(read(ARITH, "0 = 0")).toMatchObject({ sort: "Nat" });
    expect(read(ARITH, "succ 0 = 1")).toMatchObject({ sort: "Term" });
    expect(printStatement(ARITH, read(ARITH, "0 =[Term] 0"))).toBe("0 =[Term] 0");
  });

  it("an `if` can be a term or a statement", () => {
    expect(read(ARITH, "if true then 0 else 0 ⟶ 0").tag).toBe("atom");
    expect(read(ARITH, "if true ⟶ 0 then 0 ⟶ 0").tag).toBe("imp");
    expect(read(ARITH, "if if true then true else true ⟶ true then 0 : Nat").tag).toBe("imp");
  });

  it("mistakes get a sentence that helps", () => {
    const said: [Theory, string, RegExp][] = [
      [LOGIC, "", /Expected/],
      [LOGIC, "P and", /^A statement is missing after `and`\.$/],
      [LOGIC, "(P ∨ ) ∧ Q", /^A statement is missing after `∨`\.$/],
      [LOGIC, "P ⇒ and Q", /^A statement is missing after `⇒`\.$/],
      [LOGIC, "not", /^A statement is missing after `not`\.$/],
      [LOGIC, "P if and only if", /^A statement is missing after `if and only if`\.$/],
      [ARITH, "0 = 0 and", /^A statement is missing after `and`\.$/],
      [LOGIC, "A(x)", /nothing called `x`.*must be introduced first/],
      [LOGIC, "∀x : Thing. A(y)", /nothing called `y`.*The variables you can use are `x`/],
      [LOGIC, "∀x. A(x)", /what `x` ranges over/],
      [LOGIC, "∀x : thing. A(x)", /Write `Thing`, not `thing`/],
      [LOGIC, "∀x : Dog. A(x)", /kind of thing: .*`Thing`/],
      [LOGIC, "∀x : Thing. x", /names a thing, not a statement/],
      [LOGIC, "∀x : Thing. Likes(x)", /takes 2 things/],
      [LOGIC, "P ⇔ Q ⇔ R", /parentheses/],
      [LOGIC, "∀P : Thing. A(P)", /already means something/],
      [LOGIC, "∀x, x : Thing. A(x)", /twice/],
      [LOGIC, "P Q", /Expected the end/],
      [LOGIC, "P ∧ (Q", /Expected `\)`/],
      [LOGIC, "p", /Write `P`, with a capital letter/],
      [LOGIC, "p ∧ Q", /Write `P`, with a capital letter/],
      [LOGIC, "∀x : Thing. a(x)", /Write `A`, with a capital letter/],
      [LOGIC, "w", /nothing called `w`/],
      [SETS, "∀A : Set. A ∈ A", /A thing is needed here, but this is a set/],
      [ARITH, "∀t : Term. t is value", /^Write `is a value` here\.$/],
      [ARITH, "∀t : Term. t is not a numeric", /^Write `is not a numeric value` here\.$/],
      [ARITH, "∀t : Term. t", /names a thing/],
      [ARITH, "false", /write `contradiction`/],
      [ARITH, "∀t : Term. t is a value ⇒ false", /write `contradiction`/],
      [ARITH, "∀T : Type. T ⟶ T", /A term is needed here, but this is a type/],
      [ARITH, "True ⟶ 0", /`true`, all in lower case/],
      [ARITH, "succ if true then 0 else 0 ⟶ 0", /needs parentheses/],
      [ARITH, "size(true) = 500", /above 100/],
      [ARITH, "0 ⟶ @", /Unexpected character `@`/],
    ];
    for (const [theory, text, message] of said) {
      expect(err(theory, text), text).toMatch(message);
      expect(err(theory, text)).not.toMatch(/—|undefined|\[object/);
    }
  });

  it("names for new variables", () => {
    for (const bad of ["and", "succ", "Nat", "x y", "9", "", "true", "is", "size", "a".repeat(30)]) expect(badName(ARITH, bad), bad).toMatch(/\.$/);
    for (const good of ["x", "t1", "t1'", "T"]) expect(badName(ARITH, good)).toBeNull();
  });
});

describe("no input is too strange or too large", () => {
  it("any text at all gives a result or a message", async () => {
    const pieces = ["∀", "∃", "x", "y", ":", "Term", ".", "(", ")", "if", "then", "else", "is", "a", "value", "⟶", "=", "≠", "∧", "or", "not", "0", "7", "+", "|", "{", "}", ",", "succ", "[", "]", "@", "size", "¬", " "];
    await fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary" }), fc.array(fc.constantFrom(...pieces), { maxLength: 40 }).map((x) => x.join(" "))), (text) => {
        for (const t of Object.values(THEORIES)) {
          const r = parseStatement(t, text);
          if (!r.ok) expect(r.message.length).toBeGreaterThan(5);
          else expect(exactEq(read(t, printStatement(t, r.value)), r.value), text).toBe(true);
          void parseTerm(t, text, "Nat");
        }
      }),
      { numRuns: 1500 },
    );
    for (const junk of [undefined, null, 5, {}, []]) expect(parseStatement(LOGIC, junk as unknown as string).ok).toBe(false);
  });

  it("long and deep input is refused quickly", () => {
    const n = 1500;
    const texts = [
      "(".repeat(n) + "0 ⟶ 0" + ")".repeat(n),
      "¬".repeat(n) + "0 ⟶ 0",
      "if ".repeat(n) + "0",
      "if (".repeat(400) + "0 ⟶ 0",
      "0 ⟶ 0 ⇒ ".repeat(400) + "0 ⟶ 0",
      "∀t : Term. ".repeat(300) + "t ⟶ t",
      "succ (".repeat(5000) + "0",
      "{".repeat(n),
      "|".repeat(n),
      "size(".repeat(n) + "0",
      "0 + ".repeat(900) + "0 = 0",
      "x".repeat(2_000_000),
      "(0 ⟶ 0) ∧ ".repeat(300),
    ];
    for (const text of texts) {
      const start = performance.now();
      const r = parseStatement(ARITH, text);
      if (r.ok) printStatement(ARITH, r.value);
      expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(1000);
    }
  });

  it("printing half-built or deep statements does not throw", () => {
    let deep: Formula = { tag: "false" };
    for (let i = 0; i < 30_000; i++) deep = { tag: "not", body: deep };
    for (const f of [deep, null, undefined, {}, { tag: "and" }, { tag: "atom", pred: "step", args: [] }, { tag: "eq", sort: "Term" }, { tag: "all", v: "x", sort: "Term" }]) {
      expect(typeof printStatement(ARITH, f as Formula)).toBe("string");
      expect(typeof englishStatement(ARITH, f as Formula)).toBe("string");
      expect(typeof printTerm(ARITH, f as never)).toBe("string");
    }
  });
});

describe("substitution", () => {
  it("does not capture", () => {
    const f = read(LOGIC, "∀y : Thing. Likes(x, y)", { x: "Thing" });
    expect(printStatement(LOGIC, subst("x", v("y"), f))).toBe("∀y' : Thing. Likes(y, y')");
    expect(printStatement(LOGIC, subst("y", v("x"), f))).toBe("∀y : Thing. Likes(x, y)");
    const swap = new Map([["x", v("y")], ["y", v("x")]]);
    expect(printStatement(LOGIC, substAll(swap, read(LOGIC, "Likes(x, y)", { x: "Thing", y: "Thing" })))).toBe("Likes(y, x)");
  });

  it("means the same as evaluating what is put in first", async () => {
    // Truth in small worlds is the judge: A[x := t] holds exactly when A holds with x standing for the value of t.
    const shape: Shape = { theory: SETS, sorts: ["Thing", "Set"], preds: ["∈", "⊆"], equalities: ["Set", "Thing"] };
    const vars: Vars = [{ name: "x", sort: "Thing" }, { name: "y", sort: "Thing" }, { name: "z", sort: "Set" }, { name: "w", sort: "Set" }];
    const world = new World(SETS, { Thing: ["a", "b"] });
    await fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const env = Object.fromEntries(vars.map((x) => [x.name, r.pick(world.things(x.sort).values)]));
        const f = randomFormula(r, shape, vars, 3);
        const by = new Map(vars.filter(() => r.chance(0.6)).map((x) => [x.name, randomTerm(r, SETS, x.sort, vars, 2)]));
        const inside = { ...env, ...Object.fromEntries([...by].map(([x, t]) => [x, world.value(t, env)!])) };
        expect(world.fresh().truth(substAll(by, f), env), printStatement(SETS, f)).toBe(world.truth(f, inside));
      }),
      { numRuns: 2000 },
    );
  });

  it("swapping equal things keeps a statement's truth, also under for-alls", async () => {
    const shape: Shape = { theory: SETS, sorts: ["Thing", "Set"], preds: ["∈", "⊆"], equalities: ["Set"] };
    const vars: Vars = [{ name: "x", sort: "Thing" }, { name: "y", sort: "Thing" }, { name: "z", sort: "Set" }, { name: "w", sort: "Set" }];
    const world = new World(SETS, { Thing: ["a", "b"] });
    let changed = 0;
    await fc.assert(
      fc.property(seeds, (seed) => {
        const r = new Rng(seed);
        const env = Object.fromEntries(vars.map((x) => [x.name, r.pick(world.things(x.sort).values)]));
        const [a, b] = [randomTerm(r, SETS, "Set", vars, 1), randomTerm(r, SETS, "Set", vars, 1)];
        if (JSON.stringify(world.value(a, env)) !== JSON.stringify(world.value(b, env))) return;
        const f = randomFormula(r, shape, vars, 3);
        const g = replaceAll(f, a, b);
        if (g.count) changed++;
        expect(world.fresh().truth(g.result, env)).toBe(world.truth(f, env));
      }),
      { numRuns: 2500 },
    );
    expect(changed).toBeGreaterThan(100);
  });

  it("equality up to bound names", () => {
    const a = read(LOGIC, "∀x : Thing. ∃y : Thing. Likes(x, y)");
    expect(alphaEq(a, read(LOGIC, "∀y : Thing. ∃x : Thing. Likes(y, x)"))).toBe(true);
    expect(alphaEq(a, read(LOGIC, "∀y : Thing. ∃x : Thing. Likes(x, y)"))).toBe(false);
    expect(alphaEq(read(LOGIC, "∀x : Thing. P"), read(LOGIC, "∀x : Nat. P"))).toBe(false);
    expect([...freeVars(read(LOGIC, "A(x) ∧ ∀x : Thing. A(x)", { x: "Thing" }))]).toEqual(["x"]);
  });

  it("n + 1 is the number after n, however it came about", () => {
    const n1 = parseTerm(LOGIC, "n + 1", "Nat", { sortOf: () => "Nat" });
    if (!n1.ok) throw new Error();
    expect(subst("m", fn("+1", fn("0")), fn("+", v("n"), v("m")))).toEqual(n1.value);
    expect(printTerm(LOGIC, subst("n", fn("+1", fn("0")), n1.value))).toBe("2");
  });
});

describe("English", () => {
  it("reads as a sentence", () => {
    const says = (theory: Theory, text: string, english: string) => expect(englishStatement(theory, read(theory, text))).toBe(english);
    says(ARITH, "∀t : Term. t is a value ⇒ ¬∃u : Term. t ⟶ u", "for every term `t`, if `t` is a value, then there is no term `u` such that `t` steps to `u`");
    says(ARITH, "∀t, u : Term. t ⟶ u ⇒ size(u) < size(t)", "for all terms `t` and `u`, if `t` steps to `u`, then `size(u)` is less than `size(t)`");
    says(SETS, "∃x : Thing. ∀A : Set. ¬(x ∈ A)", "there is a thing `x` such that for every set `A`, `x` is not in `A`");
    says(LOGIC, "P ∨ Q", "`P` holds or `Q` holds, or both");
    // One of the two is a longer sentence: numbered, so that it is clear where it ends and that both may hold.
    says(ARITH, "∀t : Term. t is a value ∨ ∃u : Term. t ⟶ u", "for every term `t`, at least one of these holds: (1) `t` is a value; or (2) there is a term `u` such that `t` steps to `u`");
    says(LOGIC, "P ∧ (Q ∨ R)", "`P ∧ (Q ∨ R)`");
    says(ARITH, "0 ≠[Term] 0", "`0 ≠ 0`");
  });
});
