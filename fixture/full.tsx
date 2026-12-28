// The same course with both plug-ins, and an exercise of each of their kinds.
import { node, THEORIES } from "../src/core/logic";
import { calculi } from "../src/calculi";
import type { CourseDefinition, Hints, Section } from "../src/index";
import { logic } from "../src/logic";
import { bread } from "./course";

const hints: Hints = ["Look at the shape.", "One rule fits.", "Try it on a small case."];
const lang = { calculus: "arith" } as const;

const terms: Section = {
  id: "more.kinds.terms",
  slug: "terms",
  title: "Small programs",
  ref: "An extra",
  teaches: ["value", "normal-form", "stuck", "derivation"],
  blocks: [
    { id: "rule-if", kind: "rule", calculus: "arith", rule: "E-IfTrue" },
    { id: "ex-true-test", kind: "example", text: "`if true then 0 else succ 0` ⟶ `0`.", derivation: { calculus: "arith", term: "if true then 0 else succ 0" }, checks: [{ kind: "step", calculus: "arith", term: "if true then 0 else succ 0", to: "0", rule: "E-IfTrue" }] },
  ],
  questions: [{ id: "q-step", prompt: "What does a true test choose?", answer: "The then part." }],
  exercises: [
    { id: "x-build", kind: "derivation", title: "Build it", lang, judgment: "eval", prompt: "Derive the step.", stages: [{ term: "if iszero 0 then 0 else succ 0", blanks: "all", hints }] },
    {
      id: "x-build-more",
      kind: "derivation",
      title: "Build it in stages",
      lang,
      judgment: "eval",
      prompt: "Derive the step of the inner test.",
      stages: [
        { term: "if iszero 0 then 0 else succ 0", blanks: 0, hints },
        { term: "if iszero 0 then succ 0 else 0", blanks: 1, hints },
        { term: "if iszero (succ 0) then 0 else succ 0", blanks: "all", hints },
      ],
    },
    { id: "x-step", kind: "step", title: "Step it", lang, term: "if true then 0 else succ 0", mode: "free", hints },
    { id: "x-classify", kind: "classify", title: "Sort them", lang, items: [{ term: "0" }, { term: "succ true" }], hints },
    { id: "x-type", kind: "type", title: "Type it", lang: { calculus: "tyarith" }, term: "iszero 0", hints },
    { id: "x-short", kind: "short", title: "Write it", prompt: "Write a test of zero.", check: { is: "term", lang, term: "iszero 0" }, hints },
    { id: "x-break", kind: "break", title: "Break it", variant: "simple/app-any-argument", hints },
  ],
};
const proofs: Section = {
  id: "more.kinds.proofs",
  slug: "small-proofs",
  title: "Small proofs",
  ref: "An extra",
  blocks: [{ id: "and", kind: "p", text: "To show two things, show each of them." }],
  questions: [{ id: "q-two-things", prompt: "How do you show two things?", answer: "One after the other." }],
  exercises: [
    {
      id: "x-swap",
      kind: "proof",
      title: "Swap",
      prompt: "Prove that the order does not matter.",
      theory: "logic",
      goal: "P ∧ Q ⇒ Q ∧ P",
      solution: node("assume", { names: ["h"] }, node("apart", { given: "h", names: ["p", "q"] }, node("split", {}, node("exact", { given: "q" }), node("exact", { given: "p" })))),
      stages: [{ blanks: "all", hints }],
    },
    {
      id: "x-swap-more",
      kind: "proof",
      title: "Swap in stages",
      prompt: "Prove that the order does not matter. Each stage leaves out more of the proof.",
      theory: "logic",
      goal: "P ∧ Q ⇒ Q ∧ P",
      solution: node("assume", { names: ["h"] }, node("apart", { given: "h", names: ["p", "q"] }, node("split", {}, node("exact", { given: "q" }), node("exact", { given: "p" })))),
      stages: [
        { blanks: 1, hints },
        { blanks: "all", hints },
      ],
    },
    { id: "x-every-number", kind: "counterexample", title: "Every number", theory: "numbers", statement: "∀n : Nat. 1 ≤ n", truth: false, breaks: { n: "0" }, hints },
    {
      id: "x-write-swap",
      kind: "written",
      title: "Swap in words",
      prompt: "Write the proof as you would on paper.",
      theory: "logic",
      statement: "P ∧ Q ⇒ Q ∧ P",
      claim: { goal: "P ∧ Q ⇒ Q ∧ P", solution: node("assume", { names: ["h"] }, node("apart", { given: "h", names: ["p", "q"] }, node("split", {}, node("exact", { given: "q" }), node("exact", { given: "p" })))) },
      rubric: [
        { id: "assumes", text: "begins with the two facts together" },
        { id: "parts", text: "takes them apart" },
        { id: "both", text: "shows both sides" },
      ],
      hints,
    },
  ],
};

export const full: CourseDefinition = {
  ...bread,
  title: "Bread, and small programs",
  units: [...bread.units, { id: "more", number: 3, title: "Small programs", chapters: [{ id: "more.kinds", number: 3, title: "Programs", sections: [terms, proofs], planned: [] }] }],
  plugins: [...(bread.plugins ?? []), calculi(), logic({ theories: THEORIES })],
};
