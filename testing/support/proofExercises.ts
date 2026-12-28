// Throwaway samples for the proof builder. They are not course content: only
// the tests use them, and the browser tests put them on the page through the
// `__courseTestUnits` hook (course/current.ts). Plain data with type imports only.
import type { ProofNode } from "../../src/core/logic/index.ts";
import type { Exercise } from "../../src/course/types.ts";

type Sub = ProofNode | null;
const n = (move: string, args: Record<string, unknown> = {}, ...sub: Sub[]): ProofNode => ({ move, args, sub }) as ProofNode;
const like = (to: string): ProofNode => n("similar", { to });
const NUMERIC_NO_STEP = "∀t, u : Term. t is a numeric value ⇒ ¬(t ⟶ u)";

const inside = (rule: string, given = "IH") => n("apart", { given, names: ["w", "s"] }, n("rule", { rule, terms: ["w"] }));
const op = (zero: string, succ: string, rule: string) =>
  n("cases", { given: "IH" }, n("cite", { lemma: "nat-values", facts: ["IH", "h1"], name: "num" }, n("inversion", { given: "num" }, n("rule", { rule: zero }), n("rule", { rule: succ }))), inside(rule));

export const proofExercises: Exercise[] = [
  {
    id: "px-swap",
    kind: "proof",
    title: "Sample: swap",
    prompt: "Sample prompt. Prove the statement.",
    theory: "logic",
    goal: "P ∧ Q ⇒ Q ∧ P",
    solution: n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["p", "q"] }, n("split", {}, n("exact", { given: "q" }), n("exact", { given: "p" })))),
    autoClose: false,
    stages: [{ blanks: 0 }, { blanks: 1 }, { blanks: 3, claim: { goal: "Q ∧ R ⇒ R ∧ Q", solution: n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["q", "r"] }, n("split", {}, n("exact", { given: "r" }), n("exact", { given: "q" })))) } }, { blanks: "all" }],
  },
  {
    id: "px-chain",
    kind: "proof",
    title: "Sample: chain",
    prompt: "Sample prompt. Prove the statement.",
    theory: "logic",
    goal: "(P ⇒ Q) ⇒ (Q ⇒ R) ⇒ (P ⇒ R)",
    moves: ["assume", "use", "enough", "exact", "claim"],
    solution: n("assume", { names: ["pq", "qr", "p"] }, n("use", { given: "pq", facts: ["p"], name: "q" }, n("use", { given: "qr", facts: ["q"], name: "r" }))),
    stages: [{ blanks: "all", hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."] }],
  },
  {
    id: "px-subset",
    kind: "proof",
    title: "Sample: subset",
    prompt: "Sample prompt. Prove the statement.",
    theory: "sets",
    goal: "∀A, B, C : Set. A ⊆ B ⇒ B ⊆ C ⇒ A ⊆ C",
    solution: n("setup", {}, n("unfold", { what: "⊆", in: "everywhere" }, n("setup", {}, n("use", { given: "h1", facts: ["h3"], name: "b" }, n("use", { given: "h2", facts: ["b"] }))))),
    stages: [{ blanks: 2 }, { blanks: "all" }],
  },
  {
    id: "px-depth",
    kind: "proof",
    title: "Sample: depth",
    prompt: "Sample prompt. Prove the statement.",
    theory: "arith",
    goal: "∀t : Term. depth(t) ≤ size(t)",
    solution: n("induction", { on: "t" }, n("unfold", { what: ["depth", "size"] }, n("arith")), like("true"), like("true"), like("true"), like("true"), like("true"), like("true")),
    stages: [{ blanks: "all" }],
  },
  {
    id: "px-long",
    kind: "proof",
    title: "Sample: long",
    prompt: "Sample prompt. Prove the statement.",
    theory: "arith",
    goal: "∀t : Term. ∀T : Type. t : T ⇒ t is a value ∨ ∃u : Term. t ⟶ u",
    lemmas: [
      { name: "bool-values", statement: "∀t : Term. t is a value ⇒ t : Bool ⇒ t = true ∨ t = false" },
      { name: "nat-values", statement: "∀t : Term. t is a value ⇒ t : Nat ⇒ t is a numeric value" },
    ],
    solution: n(
      "derivation",
      {},
      n("rule", { rule: "V-True" }),
      n("rule", { rule: "V-False" }),
      n(
        "cases",
        { given: "IH1" },
        n("cite", { lemma: "bool-values", facts: ["IH1", "h1"], name: "tf" }, n("cases", { given: "tf" }, n("rewrite", { given: "tf" }, n("rule", { rule: "E-IfTrue" })), n("rewrite", { given: "tf" }, n("rule", { rule: "E-IfFalse" })))),
        inside("E-If", "IH1"),
      ),
      n("rule", { rule: "V-Num" }, n("rule", { rule: "N-Zero" })),
      n("cases", { given: "IH" }, n("cite", { lemma: "nat-values", facts: ["IH", "h1"], name: "num" }, n("rule", { rule: "V-Num" }, n("rule", { rule: "N-Succ" }))), inside("E-Succ")),
      op("E-PredZero", "E-PredSucc", "E-Pred"),
      op("E-IszeroZero", "E-IszeroSucc", "E-IsZero"),
    ),
    stages: [{ blanks: 0 }, { blanks: 6 }, { blanks: "all" }],
  },
  {
    id: "px-repeat",
    kind: "proof",
    title: "Sample: repeat",
    prompt: "Sample prompt. Prove the statement.",
    theory: "arith",
    goal: "∀t, u, v : Term. t ⟶ u ⇒ t ⟶ v ⇒ u = v",
    lemmas: [{ name: "numeric-stops", statement: NUMERIC_NO_STEP }],
    solution: (() => {
      const same = n("use", { given: "IH", facts: ["h3"] }, n("equal"));
      return n(
        "derivation",
        { setup: true },
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h2" }, same),
        n("inversion", { given: "h2" }, same),
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h2" }, null, n("inversion", { given: "h3" }, n("cite", { lemma: "numeric-stops", facts: ["h1", "h4"] }))),
        n("inversion", { given: "h2" }, n("inversion", { given: "h1" }, n("cite", { lemma: "numeric-stops", facts: ["h3", "h4"] })), same),
        n("inversion", { given: "h1" }),
        like("E-PredSucc"),
        like("E-Pred"),
      );
    })(),
    stages: [{ blanks: 4 }, { blanks: "all" }],
  },
  {
    id: "px-letters",
    kind: "counterexample",
    title: "Sample: letters",
    theory: "logic",
    statement: "P ∨ Q ⇒ P ∧ Q",
    truth: false,
    breaks: { P: "true", Q: "false" },
    hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."],
  },
  {
    id: "px-number",
    kind: "counterexample",
    title: "Sample: number",
    theory: "numbers",
    statement: "∀n : Nat. n < n + n",
    truth: false,
    breaks: { n: "0" },
    hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."],
  },
  {
    id: "px-world",
    kind: "counterexample",
    title: "Sample: world",
    theory: "logic",
    statement: "∀x, y : Thing. Likes(x, y) ⇒ Likes(y, x)",
    world: { things: { Thing: ["ann", "bob", "cy"] }, holds: ["Likes(ann, bob)", "Likes(bob, ann)", "Likes(ann, cy)"] },
    truth: false,
    breaks: { x: "ann", y: "cy" },
    hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."],
  },
  {
    id: "px-order",
    kind: "counterexample",
    title: "Sample: what holds",
    theory: "logic",
    statement: "(∀x : Thing. ∃y : Thing. Likes(x, y)) ⇒ ∃y : Thing. ∀x : Thing. Likes(x, y)",
    world: { things: { Thing: ["ann", "bob"] }, holds: [] },
    truth: false,
    breaks: { "Likes(ann, ann)": "true", "Likes(ann, bob)": "false", "Likes(bob, ann)": "false", "Likes(bob, bob)": "true" },
    hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."],
  },
  {
    id: "px-true",
    kind: "counterexample",
    title: "Sample: true",
    theory: "numbers",
    statement: "∀n : Nat. n ≤ n · n",
    truth: true,
    why: "Sample reason.",
    proof: { solution: n("induction", { on: "n" }, n("arith"), n("arith")) },
    hints: ["Sample hint one.", "Sample hint two.", "Sample hint three."],
  },
];
