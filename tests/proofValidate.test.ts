// The author's check of proof and counterexample exercises. Each sample here
// is a mistake an author could make; every one has to be named.
import { describe, expect, it } from "vitest";
import type { Exercise } from "../src/course/types.ts";
import type { ProofStage } from "../src/logic/types.ts";
import type { CounterEx } from "../src/logic/counter.ts";
import type { ProofFamily } from "../src/logic/setup.ts";
import { exerciseProblems } from "../src/logic/validate.ts";
import { proofExercises } from "../testing/support/proofExercises";

const by = <T extends Exercise>(id: string): T => proofExercises.find((e) => e.id === id) as T;
const swap = by<ProofFamily>("px-swap");
const long = by<ProofFamily>("px-long");
const hints = ["One.", "Two.", "Three."] as [string, string, string];
const truth = (theory: string, statement: string, more: Partial<CounterEx> = {}): CounterEx => ({ id: "t", kind: "counterexample", title: "T", theory, statement, truth: true, why: "Because.", hints, ...more }) as CounterEx;
const lie = (theory: string, statement: string, breaks: Record<string, string>, more: Partial<CounterEx> = {}): CounterEx => ({ id: "t", kind: "counterexample", title: "T", theory, statement, truth: false, breaks, hints, ...more }) as CounterEx;
const stage = (s: ProofStage, ex = swap): string => exerciseProblems({ ...ex, stages: [s] }).join("\n");

describe("a statement said to be true", () => {
  it.each([
    ["logic", "P ∨ Q ⇒ P ∧ Q"],
    ["logic", "(P ⇒ Q) ⇒ (Q ⇒ P)"],
    ["logic", "∀x, y : Thing. Likes(x, y) ⇒ Likes(y, x)"],
    ["numbers", "∀n : Nat. n < n + n"],
    // False only at 50, and false because no m at all will do.
    ["numbers", "∀n : Nat. n < 50"],
    ["numbers", "∀n : Nat. ∃m : Nat. n = m + m"],
  ])("%s: %s is found out", (theory, statement) => {
    expect(exerciseProblems(truth(theory, statement)).join()).toContain("it is false");
  });
  it.each([
    ["logic", "P ∧ Q ⇒ P ∨ Q"],
    ["logic", "¬(P ∧ ¬P)"],
  ])("%s: %s needs no proof, for every case has been looked at", (theory, statement) => {
    expect(exerciseProblems(truth(theory, statement))).toEqual([]);
  });
  it("needs a proof when the search does not settle it, and the proof is checked", () => {
    // The first is false, only further out than the search goes; nobody can give the proof that is asked for.
    for (const s of ["∀n : Nat. n · n < 60", "∀n : Nat. n ≤ n · n"]) expect(exerciseProblems(truth("numbers", s)).join()).toContain("Give a proof of it");
    const good = by<CounterEx>("px-true");
    expect(exerciseProblems(good)).toEqual([]);
    expect(exerciseProblems({ ...good, proof: undefined }).join()).toContain("Give a proof");
    expect(exerciseProblems({ ...good, proof: { solution: { move: "arith" } } }).join()).toContain("The proof of the statement is");
    // A false result to cite would prove anything.
    const cheat = truth("numbers", "∀n : Nat. n · n < 60", { proof: { lemmas: [{ name: "even", statement: "∀n : Nat. n = 0" }], solution: { move: "arith" } } });
    expect(exerciseProblems(cheat).join("\n")).toContain("`even` is false");
  });
  it("says why, and has no case against it", () => {
    expect(exerciseProblems(truth("logic", "P ⇒ P", { why: " " })).join()).toContain("needs `why`");
    expect(exerciseProblems(truth("logic", "P ⇒ P", { breaks: { P: "true" } })).join()).toContain("leave `breaks` out");
  });
});

describe("a statement said to be false", () => {
  it.each([
    ["a case that does not break it", lie("numbers", "∀n : Nat. n < n + n", { n: "3" }), "does not break"],
    ["an unknown name", lie("numbers", "∀n : Nat. n < n + n", { n: "0", m: "0" }), "names `m`"],
    ["a name left out", lie("logic", "P ∨ Q ⇒ P ∧ Q", { P: "true" }), "does not say what `Q` is"],
    ["no case", { ...lie("logic", "P", {}), breaks: undefined } as CounterEx, "needs `breaks`"],
    ["two hints", lie("logic", "P", { P: "false" }, { hints: ["a", "b"] as never }), "2 hints and needs three"],
    ["a blank hint", lie("logic", "P", { P: "false" }, { hints: ["a", " ", "c"] }), "hint 2 is blank"],
    ["a statement that does not read", lie("logic", "P ∧", { P: "false" }), ""],
    ["a theory there is none of", lie("nonsense", "P", { P: "false" }), "no theory called"],
  ])("%s", (_name, ex, message) => {
    const found = exerciseProblems(ex);
    expect(found).not.toEqual([]);
    expect(found.join("\n")).toContain(message);
  });
});

describe("a proof family", () => {
  it("has whole numbers of blanks that its proof has room for", () => {
    for (const blanks of [-1, 1.5, 99, Number.NaN, "some" as never]) expect(stage({ blanks })).toContain("`blanks` is");
    for (const blanks of [1, 5, "all"] as const) expect(stage({ blanks })).toBe("");
    // With the page closing what is at hand, two of the five steps are not the student's.
    const auto = { ...swap, autoClose: true };
    expect(stage({ blanks: 3 }, auto)).toBe("");
    expect(stage({ blanks: 4 }, auto)).toContain("from 0 to 3");
  });
  it("has one note for each step, and only where it shows", () => {
    expect(stage({ blanks: 0, notes: ["a", "b", "c", "d", "e"] })).toBe("");
    expect(stage({ blanks: 0, notes: ["a"] })).toContain("1 note for 5 steps");
    expect(stage({ blanks: 0, notes: ["a", "b", "", "d", "e"] })).toContain("note 3 is blank");
    expect(stage({ blanks: 1, notes: ["a", "b", "c", "d", "e"] })).toContain("only a worked stage");
  });
  it("has three hints that say something", () => {
    expect(stage({ blanks: "all", hints })).toBe("");
    expect(stage({ blanks: "all", hints: ["a"] as never })).toContain("1 hint and needs three");
    expect(stage({ blanks: "all", hints: ["a", "b", ""] })).toContain("hint 3 is blank");
  });
  it("names arguments and moves that there are", () => {
    const [assume] = [swap.solution];
    expect(exerciseProblems({ ...swap, solution: { ...assume, args: { nams: ["h"] } } as never }).join("\n")).toContain("has no argument `nams`");
    expect(exerciseProblems({ ...long, solution: { move: "derivation", args: { naems: ["a"] }, sub: long.solution.sub } as never }).join("\n")).toContain("has no argument `naems`");
    expect(exerciseProblems({ ...swap, solution: { move: "assum" } as never }).join("\n")).toContain("no move called `assum`");
    expect(exerciseProblems({ ...swap, moves: ["assume", "aply"] }).join("\n")).toContain("no move called `aply`");
  });
  it("has a proof that proves it, results that are not false, and words", () => {
    expect(exerciseProblems({ ...swap, goal: "P ∧ Q ⇒ R" })).not.toEqual([]);
    expect(exerciseProblems({ ...long, lemmas: [...long.lemmas!, { name: "wrong", statement: "∀n : Nat. n = 0" }] }).join("\n")).toContain("`wrong` is false");
    expect(exerciseProblems({ ...swap, prompt: " " }).join()).toContain("prompt is blank");
    expect(exerciseProblems({ ...swap, title: "" }).join()).toContain("title is blank");
    expect(exerciseProblems({ ...swap, stages: [] }).join()).toContain("no stages");
  });
  it("never throws, whatever it is given", () => {
    for (const x of [{ ...swap, stages: [null] }, { ...swap, solution: null }, { ...swap, theory: 3 }, { ...truth("logic", "P"), hints: null }, { ...truth("logic", "P"), statement: null }]) expect(exerciseProblems(x as never)).not.toEqual([]);
  });
});
