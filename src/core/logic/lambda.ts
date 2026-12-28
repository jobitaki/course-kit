// The theories for proofs about evaluation and typing (functions and binders): the Booleans
// of chapter 3, evaluation in many steps, and the simply typed lambda calculus
// of chapter 9 with contexts and substitution.
//
// A term is taken up to the names of its bound variables (§5.3.4), so
// `λx:T. t` has no name of its own, and substitution never captures.
import { rules as arithEval } from "../arith/rules";
import type { Rule } from "../derivation";
import { evalRules, typingRulesFor } from "../simple";
import { substitute } from "./binders";
import { elements, setOf, valueKey, type Value } from "./model";
import { ARITH } from "./theories";
import { lazyTheory, type DefSpec, type FunctionSpec, type LogicRuleSpec, type PredicateSpec, type SortSpec, type Theory } from "./theory";

/** A rule of the core, restated as a pattern. Its words and its TeX come from the core's own table. */
const from = <J>(table: Readonly<Record<string, Rule<J>>>, name: string, conclusion: string, ...premises: string[]): LogicRuleSpec => {
  const r = table[name]!;
  return { name, premises, conclusion, summary: r.summary, section: r.section, tex: r.tex, feature: r.feature, kind: r.kind };
};

// ---- evaluation in many steps, for any theory with terms and `t ⟶ u`

const STEP: PredicateSpec = { name: "step", args: ["Term", "Term"], notation: { kind: "infix", symbols: ["⟶", "-->"] }, english: "{0} steps to {1}", negated: "{0} does not step to {1}" };
const VALUE: PredicateSpec = { name: "value", args: ["Term"], notation: { kind: "phrase", text: "is a value" }, english: "{0} is a value", negated: "{0} is not a value" };
const MANY: { predicates: PredicateSpec[]; rules: LogicRuleSpec[]; defs: DefSpec[] } = {
  predicates: [
    { name: "steps", args: ["Term", "Term"], notation: { kind: "infix", symbols: ["⟶*", "-->*"] }, english: "{0} evaluates to {1} in some number of steps", negated: "{0} does not evaluate to {1}, in any number of steps" },
    { name: "normal", args: ["Term"], notation: { kind: "phrase", text: "is a normal form" }, english: "{0} is a normal form", negated: "{0} is not a normal form" },
  ],
  rules: [
    { name: "M-Refl", conclusion: "t ⟶* t", summary: "Every term evaluates to itself, in no steps.", section: "§3.5" },
    { name: "M-Step", premises: ["t ⟶ t'", "t' ⟶* t''"], conclusion: "t ⟶* t''", summary: "Take one step, and then any number of steps.", section: "§3.5" },
  ],
  defs: [{ name: "normal form", statement: "t is a normal form", means: "¬∃u : Term. t ⟶ u", summary: "A term is a normal form when it cannot take a step." }],
};

const BOOL_TERMS: NonNullable<SortSpec["constructors"]> = [{ name: "true" }, { name: "false" }, { name: "if", args: ["Term", "Term", "Term"], notation: { kind: "if" }, parts: ["t1", "t2", "t3"] }];
const BOOL_VALUES: LogicRuleSpec[] = [
  { name: "V-True", conclusion: "true is a value", summary: "`true` is a value.", feature: "bool" },
  { name: "V-False", conclusion: "false is a value", summary: "`false` is a value.", feature: "bool" },
];
const BOOL_STEPS: LogicRuleSpec[] = [
  from(arithEval, "E-IfTrue", "if true then t2 else t3 ⟶ t2"),
  from(arithEval, "E-IfFalse", "if false then t2 else t3 ⟶ t3"),
  from(arithEval, "E-If", "if t1 then t2 else t3 ⟶ if t1' then t2 else t3", "t1 ⟶ t1'"),
];

/** The language of Figure 3-1: `true`, `false` and `if`. Three rules, so a proof about steps has three cases. */
export const BOOLS: Theory = lazyTheory({
  id: "bools",
  title: "Booleans",
  sorts: [{ name: "Term", one: "term", many: "terms", constructors: BOOL_TERMS }],
  metavariables: { t: "Term", u: "Term" },
  predicates: [VALUE, STEP, ...MANY.predicates],
  rules: [...BOOL_VALUES, ...BOOL_STEPS, ...MANY.rules],
  defs: MANY.defs,
});

/** The arithmetic of `ARITH`, with evaluation in many steps and normal forms. */
export const ARITH_STEPS: Theory = lazyTheory({ id: "arith-steps", title: "Evaluation of arithmetic", extends: ARITH, metavariables: { u: "Term" }, ...MANY });

// ---- the simply typed lambda calculus

const isIn = (x: Value | undefined, a: Value | undefined): boolean => x !== undefined && elements(a).some((y) => valueKey(y) === valueKey(x));

/** Sets of variables: just what `FV(t)` and `dom(Γ)` need. */
const NAME_SETS: { functions: FunctionSpec[]; predicates: PredicateSpec[]; defs: DefSpec[] } = {
  functions: [
    { name: "empty", result: "Set", notation: { kind: "constant", symbols: ["∅", "empty"] }, summary: "The set with nothing in it.", compute: () => setOf([]) },
    { name: "only", args: ["Var"], result: "Set", notation: { kind: "around", open: "{", close: "}", several: { join: "union", none: "empty" } }, summary: "The set with just one variable in it.", compute: (x) => (x === undefined ? undefined : setOf([x])) },
    { name: "union", args: ["Set", "Set"], result: "Set", notation: { kind: "infix", symbols: ["∪", "union"], prec: 1 }, summary: "What is in one set or the other, or in both.", compute: (a, b) => setOf([...elements(a), ...elements(b)]) },
    { name: "diff", args: ["Set", "Set"], result: "Set", notation: { kind: "infix", symbols: ["∖", "minus"], prec: 2 }, summary: "What is in the first set and not in the second.", compute: (a, b) => setOf(elements(a).filter((x) => !isIn(x, b))) },
  ],
  predicates: [{ name: "∈", args: ["Var", "Set"], notation: { kind: "infix", symbols: ["∈", "in"], negated: ["∉"], printsNegated: true }, english: "{0} is in {1}", negated: "{0} is not in {1}", decide: isIn }],
  defs: [
    { name: "in the empty set", statement: "x ∈ ∅", means: "⊥", summary: "Nothing is in the empty set." },
    { name: "in a set of one", statement: "x1 ∈ {x2}", means: "x1 = x2" },
    { name: "in a union", statement: "x ∈ M ∪ N", means: "x ∈ M ∨ x ∈ N" },
    { name: "in a difference", statement: "x ∈ M ∖ N", means: "x ∈ M ∧ ¬(x ∈ N)" },
  ],
};

/**
 * λ→ with contexts (Figure 9-1). With `bool` it has `true`, `false` and `if`
 * and the type `Bool`; without, one type `A` about which nothing is known
 * (§11.1), and just the three kinds of terms.
 */
function lambdaCalculus(o: { id: string; title: string; bool: boolean }): Theory {
  const features = o.bool ? (["bool"] as const) : [];
  const steps = evalRules({ features: [...features] });
  const types = typingRulesFor({ features: [...features] });
  const both = (always: string[], withBool: string[]) => [...always, ...(o.bool ? withBool : [])];
  return lazyTheory({
    id: o.id,
    title: o.title,
    sorts: [
      { name: "Var", one: "variable", many: "variables", names: ["x", "y", "z"] },
      {
        name: "Type",
        one: "type",
        many: "types",
        constructors: [{ name: o.bool ? "Bool" : "A" }, { name: "arrow", args: ["Type", "Type"], notation: { kind: "infix", symbols: ["→", "->"], right: true, tight: true }, parts: ["T1", "T2"] }],
      },
      {
        name: "Term",
        one: "term",
        many: "terms",
        constructors: [
          { name: "var", args: ["Var"], notation: { kind: "name" }, parts: ["x"] },
          { name: "abs", args: ["Var", "Type", "Term"], notation: { kind: "lambda" }, parts: ["x", "T1", "t1"], binds: { name: 0, body: 2 } },
          { name: "app", args: ["Term", "Term"], notation: { kind: "apply" }, parts: ["t1", "t2"] },
          ...(o.bool ? BOOL_TERMS : []),
        ],
      },
      { name: "Context", one: "context", many: "contexts", constructors: [{ name: "nothing", notation: { kind: "constant", symbols: ["∅"] } }, { name: "extend", args: ["Context", "Var", "Type"], notation: { kind: "extend" }, parts: ["Γ", "x", "T"] }] },
      { name: "Set", one: "set", many: "sets", setsOf: "Var" },
    ],
    metavariables: { Γ: "Context", Δ: "Context", x: "Var", y: "Var", z: "Var", t: "Term", s: "Term", u: "Term", v: "Term", T: "Type", S: "Type", R: "Type", M: "Set", N: "Set" },
    anyName: ["FV", "subst", "V-Abs", "E-AppAbs", "T-Abs"],
    functions: [
      ...NAME_SETS.functions,
      {
        name: "FV",
        args: ["Term"],
        result: "Set",
        summary: "The free variables of a term: those that no λ around them binds.",
        equations: both(["FV(x) = {x}", "FV(λx:T. t1) = FV(t1) ∖ {x}", "FV(t1 t2) = FV(t1) ∪ FV(t2)"], ["FV(true) = ∅", "FV(false) = ∅", "FV(if t1 then t2 else t3) = FV(t1) ∪ FV(t2) ∪ FV(t3)"]),
      },
      { name: "dom", args: ["Context"], result: "Set", summary: "The variables that a context gives a type to.", equations: ["dom(∅) = ∅", "dom(Γ, x:T) = dom(Γ) ∪ {x}"] },
      {
        name: "subst",
        args: ["Var", "Term", "Term"],
        result: "Term",
        notation: { kind: "substitution" },
        summary: "The term t with s in place of every free x.",
        equations: [
          { equation: "[x ↦ s]y = s", when: ["y = x"] },
          { equation: "[x ↦ s]y = y", when: ["y ≠ x"] },
          { equation: "[x ↦ s](λy:T. t1) = λy:T. t1", when: ["y = x"] },
          { equation: "[x ↦ s](λy:T. t1) = λy:T. [x ↦ s]t1", when: ["y ≠ x", "y ∉ FV(s)"] },
          "[x ↦ s](t1 t2) = ([x ↦ s]t1) ([x ↦ s]t2)",
          ...(o.bool ? ["[x ↦ s]true = true", "[x ↦ s]false = false", "[x ↦ s](if t1 then t2 else t3) = if [x ↦ s]t1 then [x ↦ s]t2 else [x ↦ s]t3"] : []),
        ],
        compute: (x, s, t) => (typeof x === "string" && s !== undefined && t !== undefined ? substitute(calculus(), "var", x, s, t) : undefined),
      },
    ],
    predicates: [
      ...NAME_SETS.predicates,
      VALUE,
      STEP,
      { name: "bound", args: ["Var", "Type", "Context"], notation: { kind: "binding" }, summary: "The last binding of the variable in the context gives it this type." },
      { name: "typing", args: ["Context", "Term", "Type"], notation: { kind: "judgment", none: "nothing" }, fixed: [0] },
      { name: "within", args: ["Context", "Context"], notation: { kind: "infix", symbols: ["⊆", "subset"] }, summary: "The second context gives every variable of the first the same type." },
      ...MANY.predicates,
    ],
    newNames: { new: "y", to: { Var: "y ≠ x", Term: "y ∉ FV(t)", Context: "y ∉ dom(Γ)" } },
    defs: [...NAME_SETS.defs, { name: "contained", statement: "Γ ⊆ Δ", means: "∀x : Var. ∀T : Type. x:T ∈ Γ ⇒ x:T ∈ Δ", summary: "Every binding of the first context is one of the second." }, ...MANY.defs],
    rules: [
      { name: "Ctx-Last", conclusion: "x:T ∈ (Γ, x:T)", summary: "The last binding of a variable is the one that counts.", section: "§9.2" },
      { name: "Ctx-Earlier", premises: ["x:T ∈ Γ", "x ≠ y"], conclusion: "x:T ∈ (Γ, y:S)", summary: "A binding for another variable changes nothing for this one.", section: "§9.2" },
      ...(o.bool ? BOOL_VALUES : []),
      { name: "V-Abs", conclusion: "(λx:T1. t2) is a value", summary: "Every function is a value, whatever its body is.", section: "§9.2, Figure 9-1" },
      from(steps, "E-App1", "t1 t2 ⟶ t1' t2", "t1 ⟶ t1'"),
      from(steps, "E-App2", "v1 t2 ⟶ v1 t2'", "v1 is a value", "t2 ⟶ t2'"),
      from(steps, "E-AppAbs", "(λx:T11. t12) v2 ⟶ [x ↦ v2]t12", "v2 is a value"),
      ...(o.bool ? BOOL_STEPS : []),
      from(types, "T-Var", "Γ ⊢ x : T", "x:T ∈ Γ"),
      from(types, "T-Abs", "Γ ⊢ λx:T1. t2 : T1→T2", "Γ, x:T1 ⊢ t2 : T2"),
      from(types, "T-App", "Γ ⊢ t1 t2 : T12", "Γ ⊢ t1 : T11→T12", "Γ ⊢ t2 : T11"),
      ...(o.bool ? [from(types, "T-True", "Γ ⊢ true : Bool"), from(types, "T-False", "Γ ⊢ false : Bool"), from(types, "T-If", "Γ ⊢ if t1 then t2 else t3 : T", "Γ ⊢ t1 : Bool", "Γ ⊢ t2 : T", "Γ ⊢ t3 : T")] : []),
      ...MANY.rules,
    ],
  });
  /** Read only when something is computed, which is after the theory is there. */
  function calculus(): Theory {
    return o.bool ? STLC : LAMBDA_ARROW;
  }
}

/** λ→ alone: variables, functions and applications, and one type `A` to start from. The shortest proofs. */
export const LAMBDA_ARROW: Theory = lambdaCalculus({ id: "lambda", title: "Simply typed functions", bool: false });
/** λ→ with Booleans, as in chapter 9. */
export const STLC: Theory = lambdaCalculus({ id: "stlc", title: "Simply typed functions and Booleans", bool: true });

export const LAMBDA_THEORIES: readonly Theory[] = [BOOLS, ARITH_STEPS, LAMBDA_ARROW, STLC];
