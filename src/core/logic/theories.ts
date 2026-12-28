// The theories that come with the course. A lesson can build its own with
// `lazyTheory`, from nothing or by extending one of these.
import { rules as evalRules } from "../arith/rules";
import type { Rule } from "../derivation";
import { typingRules } from "../tyarith/typing";
import { elements, setOf, valueKey, type Value } from "./model";
import { lazyTheory, TheoryError, type FunctionSpec, type LogicRuleSpec, type PredicateSpec, type Theory, type TheorySpec } from "./theory";

/** Numbers and nothing else. Every theory includes them. */
export const NUMBERS: Theory = lazyTheory({
  id: "numbers",
  title: "Numbers",
  functions: [
    { name: "sum", args: ["Nat"], result: "Nat", equations: ["sum(0) = 0", "sum(n + 1) = sum(n) + (n + 1)"], summary: "All the numbers from 0 up to n, added together." },
    { name: "double", args: ["Nat"], result: "Nat", equations: ["double(0) = 0", "double(n + 1) = double(n) + 2"], summary: "Twice a number." },
  ],
});

/**
 * Plain statements and predicates about an abstract kind of thing, for
 * learning logic itself. `letters` are statements such as P and Q;
 * `predicates` maps a name to how many things it is about.
 */
export function plainLogic(o: { id?: string; letters?: string[]; predicates?: Record<string, number>; thing?: { one: string; many: string }; more?: PredicateSpec[] } = {}): Theory {
  return lazyTheory({
    id: o.id ?? "logic",
    title: "Statements",
    sorts: [{ name: "Thing", one: o.thing?.one ?? "thing", many: o.thing?.many ?? "things" }],
    metavariables: { x: "Thing", y: "Thing", z: "Thing" },
    predicates: [
      ...(o.letters ?? ["P", "Q", "R", "S"]).map((name): PredicateSpec => ({ name })),
      ...Object.entries(o.predicates ?? { A: 1, B: 1, Likes: 2 }).map(([name, n]): PredicateSpec => ({ name, args: Array<string>(n).fill("Thing") })),
      ...(o.more ?? []),
    ],
  });
}
export const LOGIC: Theory = plainLogic();

const has = (set: Value | undefined, x: Value | undefined): boolean => x !== undefined && elements(set).some((y) => valueKey(y) === valueKey(x));

/**
 * One more way to make a set out of two, such as the difference `A ∖ B`. What
 * is in the result has to follow from what is in A and in B, thing by thing.
 */
export interface SetOperation {
  /** A name for it that nothing else has: "diff". It is never shown. */
  name: string;
  /** What is printed, and then what else may be typed: `["∖", "minus"]`. */
  symbols: string[];
  /** How tight it binds: 2 like `∩` if left out, 1 like `∪`. */
  prec?: number;
  summary: string;
  /** What the definition is called: "in a difference". */
  called: string;
  /** What `x ∈ A ∖ B` means, with the letter of the theory for the thing: "x ∈ A ∧ ¬(x ∈ B)". */
  means: string;
  /** The same for one thing, from whether it is in A and whether it is in B. The tests of the theories compare the two. */
  keeps(inFirst: boolean, inSecond: boolean): boolean;
}

/**
 * Finite sets of things of one sort: membership, subset, union, intersection,
 * the empty set, sets of one thing, and how many things a set has, and what
 * `more` adds. A theory that needs another operation gives it here: one that
 * extends a theory with sets cannot say more about what is in them.
 */
export function setsOf(element: string, letter: string, more: readonly SetOperation[] = []): Required<Pick<TheorySpec, "sorts" | "metavariables" | "functions" | "predicates" | "defs" | "facts">> {
  const functions: FunctionSpec[] = [
    { name: "empty", result: "Set", notation: { kind: "constant", symbols: ["∅", "empty"] }, summary: "The set with nothing in it.", compute: () => setOf([]) },
    { name: "only", args: [element], result: "Set", notation: { kind: "around", open: "{", close: "}", several: { join: "union", none: "empty" } }, summary: "The set with just one thing in it.", compute: (x) => (x === undefined ? undefined : setOf([x])) },
    { name: "inter", args: ["Set", "Set"], result: "Set", notation: { kind: "infix", symbols: ["∩", "inter"], prec: 2 }, summary: "What is in both sets.", compute: (a, b) => setOf(elements(a).filter((x) => has(b, x))) },
    { name: "union", args: ["Set", "Set"], result: "Set", notation: { kind: "infix", symbols: ["∪", "union"], prec: 1 }, summary: "What is in one set or the other, or in both.", compute: (a, b) => setOf([...elements(a), ...elements(b)]) },
    { name: "card", args: ["Set"], result: "Nat", notation: { kind: "around", open: "|", close: "|" }, equations: ["|∅| = 0", `|{${letter}}| = 1`], summary: "How many different things a set has.", compute: (a) => elements(a).length },
    ...more.map((o): FunctionSpec => {
      if (o.keeps(false, false)) throw new TheoryError(`Sets: ${o.name} would put a thing into the result that is in neither set. There is no end to those.`);
      return {
        name: o.name,
        args: ["Set", "Set"],
        result: "Set",
        notation: { kind: "infix", symbols: o.symbols, prec: o.prec ?? 2 },
        summary: o.summary,
        compute: (a, b) => setOf([...elements(a), ...elements(b)].filter((x) => o.keeps(has(a, x), has(b, x)))),
      };
    }),
  ];
  return {
    sorts: [{ name: "Set", one: "set", many: "sets", setsOf: element }],
    metavariables: { [letter]: element, A: "Set", B: "Set", C: "Set" },
    functions,
    predicates: [
      { name: "∈", args: [element, "Set"], notation: { kind: "infix", symbols: ["∈", "in"], negated: ["∉"] }, english: "{0} is in {1}", negated: "{0} is not in {1}", decide: (x, a) => has(a, x) },
      { name: "⊆", args: ["Set", "Set"], notation: { kind: "infix", symbols: ["⊆", "subset"] }, english: "{0} is a subset of {1}", negated: "{0} is not a subset of {1}", decide: (a, b) => elements(a).every((x) => has(b, x)) },
    ],
    defs: [
      { name: "in the empty set", statement: `${letter} ∈ ∅`, means: "⊥", summary: "Nothing is in the empty set." },
      { name: "in a set of one", statement: `${letter}1 ∈ {${letter}2}`, means: `${letter}1 = ${letter}2` },
      { name: "in a union", statement: `${letter} ∈ A ∪ B`, means: `${letter} ∈ A ∨ ${letter} ∈ B` },
      { name: "in an intersection", statement: `${letter} ∈ A ∩ B`, means: `${letter} ∈ A ∧ ${letter} ∈ B` },
      ...more.map((o) => ({ name: o.called, statement: `${letter} ∈ A ${o.symbols[0]} B`, means: o.means })),
      { name: "subset", statement: "A ⊆ B", means: `∀${letter} : ${element}. ${letter} ∈ A ⇒ ${letter} ∈ B`, summary: "Everything in the first set is also in the second." },
      { name: "equal sets", statement: "A = B", means: `∀${letter} : ${element}. ${letter} ∈ A ⇔ ${letter} ∈ B`, summary: "Two sets are equal when they have the same things in them." },
    ],
    facts: [
      { name: "count-union", statement: "∀A, B : Set. |A ∪ B| ≤ |A| + |B|", summary: "Putting two sets together gives at most as many things as they have separately. Something in both is counted once." },
      { name: "count-subset", statement: "∀A, B : Set. A ⊆ B ⇒ |A| ≤ |B|", summary: "A subset has at most as many things." },
    ],
  };
}

const THING = { name: "Thing", one: "thing", many: "things" };
export const SETS: Theory = (() => {
  const s = setsOf("Thing", "x");
  return lazyTheory({ id: "sets", title: "Sets", ...s, sorts: [THING, ...s.sorts], metavariables: { ...s.metavariables, y: "Thing", z: "Thing" } });
})();

/** One abstract relation `x ⇝ y`, and "any number of steps" built from it by rules. */
export const RELATIONS: Theory = lazyTheory({
  id: "relations",
  title: "Relations",
  sorts: [THING],
  metavariables: { x: "Thing", y: "Thing", z: "Thing" },
  predicates: [
    { name: "goes", args: ["Thing", "Thing"], notation: { kind: "infix", symbols: ["⇝", "~>"] }, english: "{0} goes to {1}", negated: "{0} does not go to {1}" },
    { name: "reaches", args: ["Thing", "Thing"], notation: { kind: "infix", symbols: ["⇝*", "~>*"] }, english: "{0} reaches {1}", negated: "{0} does not reach {1}" },
  ],
  rules: [
    { name: "R-Refl", conclusion: "x ⇝* x", summary: "Everything reaches itself, in no steps." },
    { name: "R-Step", premises: ["x ⇝ y", "y ⇝* z"], conclusion: "x ⇝* z", summary: "Take one step, and then any number of steps." },
  ],
});

// ---- terms of arithmetic, evaluation and types

/** A rule of the core, restated as a pattern. Its words and its TeX come from the core's own table. */
function fromCore<J>(r: Rule<J>, premises: string[], conclusion: string): LogicRuleSpec {
  return { name: r.name, premises, conclusion, summary: r.summary, section: r.section, tex: r.tex, feature: r.feature, kind: r.kind };
}
const steps = (name: string, conclusion: string, ...premises: string[]) => fromCore(evalRules[name]!, premises, conclusion);
const types = (name: string, conclusion: string, ...premises: string[]) => fromCore(typingRules[name]!, premises, conclusion);

/**
 * The terms of chapter 3 with their size, depth and constants, one-step
 * evaluation, values, and the types of chapter 8. tests/logicTheories.test.ts
 * checks all of it against `core/arith` and `core/tyarith`.
 */
export const ARITH: Theory = (() => {
  const s = setsOf("Term", "t");
  return lazyTheory({
    id: "arith",
    title: "Terms of arithmetic",
    sorts: [
      {
        name: "Term",
        one: "term",
        many: "terms",
        numerals: { zero: "zero", succ: "succ" },
        constructors: [
          { name: "true" },
          { name: "false" },
          { name: "zero", notation: { kind: "constant", symbols: ["0"] } },
          { name: "succ", args: ["Term"], notation: { kind: "prefix" }, parts: ["t1"] },
          { name: "pred", args: ["Term"], notation: { kind: "prefix" }, parts: ["t1"] },
          { name: "iszero", args: ["Term"], notation: { kind: "prefix" }, parts: ["t1"] },
          { name: "if", args: ["Term", "Term", "Term"], notation: { kind: "if" }, parts: ["t1", "t2", "t3"] },
        ],
      },
      { name: "Type", one: "type", many: "types", constructors: [{ name: "Bool" }, { name: "Nat" }] },
      ...s.sorts,
    ],
    metavariables: { ...s.metavariables, t: "Term", nv: "Term", v: "Term", T: "Type" },
    functions: [
      ...s.functions,
      {
        name: "size",
        args: ["Term"],
        result: "Nat",
        summary: "How many constructs a term is made of.",
        equations: ["size(true) = 1", "size(false) = 1", "size(0) = 1", "size(succ t1) = size(t1) + 1", "size(pred t1) = size(t1) + 1", "size(iszero t1) = size(t1) + 1", "size(if t1 then t2 else t3) = size(t1) + size(t2) + size(t3) + 1"],
      },
      {
        name: "depth",
        args: ["Term"],
        result: "Nat",
        summary: "How deeply the constructs of a term are nested.",
        equations: ["depth(true) = 1", "depth(false) = 1", "depth(0) = 1", "depth(succ t1) = depth(t1) + 1", "depth(pred t1) = depth(t1) + 1", "depth(iszero t1) = depth(t1) + 1", "depth(if t1 then t2 else t3) = max(depth(t1), max(depth(t2), depth(t3))) + 1"],
      },
      {
        name: "consts",
        args: ["Term"],
        result: "Set",
        summary: "The set of constants that appear in a term.",
        equations: ["consts(true) = {true}", "consts(false) = {false}", "consts(0) = {0}", "consts(succ t1) = consts(t1)", "consts(pred t1) = consts(t1)", "consts(iszero t1) = consts(t1)", "consts(if t1 then t2 else t3) = consts(t1) ∪ consts(t2) ∪ consts(t3)"],
      },
    ],
    predicates: [
      ...s.predicates,
      { name: "numeric", args: ["Term"], notation: { kind: "phrase", text: "is a numeric value" }, english: "{0} is a numeric value", negated: "{0} is not a numeric value" },
      { name: "value", args: ["Term"], notation: { kind: "phrase", text: "is a value" }, english: "{0} is a value", negated: "{0} is not a value" },
      { name: "step", args: ["Term", "Term"], notation: { kind: "infix", symbols: ["⟶", "-->", "→"] }, english: "{0} steps to {1}", negated: "{0} does not step to {1}" },
      { name: "typing", args: ["Term", "Type"], notation: { kind: "infix", symbols: [":"] }, english: "{0} has type {1}", negated: "{0} does not have type {1}" },
    ],
    defs: s.defs,
    facts: s.facts,
    rules: [
      { name: "N-Zero", conclusion: "0 is a numeric value", summary: "`0` is a numeric value.", feature: "nat" },
      { name: "N-Succ", premises: ["nv1 is a numeric value"], conclusion: "succ nv1 is a numeric value", summary: "`succ` of a numeric value is a numeric value.", feature: "nat" },
      { name: "V-True", conclusion: "true is a value", summary: "`true` is a value.", feature: "bool" },
      { name: "V-False", conclusion: "false is a value", summary: "`false` is a value.", feature: "bool" },
      { name: "V-Num", premises: ["nv1 is a numeric value"], conclusion: "nv1 is a value", summary: "Every numeric value is a value.", feature: "nat" },

      steps("E-IfTrue", "if true then t2 else t3 ⟶ t2"),
      steps("E-IfFalse", "if false then t2 else t3 ⟶ t3"),
      steps("E-If", "if t1 then t2 else t3 ⟶ if t1' then t2 else t3", "t1 ⟶ t1'"),
      steps("E-Succ", "succ t1 ⟶ succ t1'", "t1 ⟶ t1'"),
      steps("E-PredZero", "pred 0 ⟶ 0"),
      steps("E-PredSucc", "pred (succ nv1) ⟶ nv1", "nv1 is a numeric value"),
      steps("E-Pred", "pred t1 ⟶ pred t1'", "t1 ⟶ t1'"),
      steps("E-IszeroZero", "iszero 0 ⟶ true"),
      steps("E-IszeroSucc", "iszero (succ nv1) ⟶ false", "nv1 is a numeric value"),
      steps("E-IsZero", "iszero t1 ⟶ iszero t1'", "t1 ⟶ t1'"),

      types("T-True", "true : Bool"),
      types("T-False", "false : Bool"),
      types("T-If", "if t1 then t2 else t3 : T", "t1 : Bool", "t2 : T", "t3 : T"),
      types("T-Zero", "0 : Nat"),
      types("T-Succ", "succ t1 : Nat", "t1 : Nat"),
      types("T-Pred", "pred t1 : Nat", "t1 : Nat"),
      types("T-IsZero", "iszero t1 : Bool", "t1 : Nat"),
    ],
  });
})();

export const THEORIES: Readonly<Record<string, Theory>> = Object.fromEntries([LOGIC, NUMBERS, SETS, RELATIONS, ARITH].map((t) => [t.id, t]));
