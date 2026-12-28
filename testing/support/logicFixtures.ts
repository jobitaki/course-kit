// Complete proofs, written the way content will write them. Used by several
// test files: they must be accepted, read well as prose, and break when changed.
import { ARITH, LOGIC, node as n, NUMBERS, SETS, SIMILAR, type ProblemSpec, type ProofNode } from "../../src/core/logic/index.ts";

export interface Fixture extends ProblemSpec {
  name: string;
  proof: ProofNode | null;
}
const like = (to: string) => n(SIMILAR, { to });

const DISTINCT_SAME = "∀t, u, v : Term. t ⟶ u ⇒ t ⟶ v ⇒ u = v";
const NUMERIC_NO_STEP = "∀t, u : Term. t is a numeric value ⇒ ¬(t ⟶ u)";

export const FIXTURES: Fixture[] = [
  {
    name: "and distributes over or",
    theory: LOGIC,
    goal: "P ∧ (Q ∨ R) ⇔ (P ∧ Q) ∨ (P ∧ R)",
    proof: n(
      "split",
      {},
      n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["p", "qr"] }, n("cases", { given: "qr" }, n("choose", { side: "left" }, n("split")), n("choose", { side: "right" }, n("split"))))),
      n("assume", { names: ["h"] }, n("cases", { given: "h" }, n("apart", { given: "h", names: ["p", "q"] }, n("split", {}, null, n("choose", { side: "left" }))), n("apart", { given: "h", names: ["p", "r"] }, n("split", {}, null, n("choose", { side: "right" }))))),
    ),
  },
  {
    name: "contrapositive",
    theory: LOGIC,
    goal: "(P ⇒ Q) ⇒ (¬Q ⇒ ¬P)",
    proof: n("assume", { names: ["pq", "nq", "p"] }, n("use", { given: "pq", facts: ["p"], name: "q" }, n("contradiction", { given: "q", other: "nq" }))),
  },
  {
    name: "contrapositive, the direction that needs a contradiction",
    theory: LOGIC,
    goal: "(¬Q ⇒ ¬P) ⇒ (P ⇒ Q)",
    proof: n("assume", { names: ["c", "p"] }, n("byContradiction", { name: "nq" }, n("use", { given: "c", facts: ["nq"], name: "np" }, n("contradiction", { given: "np", other: "p" })))),
  },
  {
    name: "one for all gives, for each, one",
    theory: LOGIC,
    goal: "(∃y : Thing. ∀x : Thing. Likes(x, y)) ⇒ (∀x : Thing. ∃y : Thing. Likes(x, y))",
    proof: n("assume", { names: ["h"] }, n("apart", { given: "h", names: ["b", "all"] }, n("take", { names: ["a"] }, n("witness", { terms: ["b"] }, n("use", { given: "all", terms: ["a"] }))))),
  },
  {
    name: "subset is transitive",
    theory: SETS,
    goal: "∀A, B, C : Set. A ⊆ B ⇒ B ⊆ C ⇒ A ⊆ C",
    proof: n("setup", {}, n("unfold", { what: "⊆", in: "everywhere" }, n("setup", {}, n("use", { given: "h1", facts: ["h3"], name: "b" }, n("use", { given: "h2", facts: ["b"] }))))),
  },
  {
    name: "twice the sum of the first numbers",
    theory: NUMBERS,
    goal: "∀n : Nat. 2 · sum(n) = n · (n + 1)",
    proof: n("induction", { on: "n" }, n("unfold", { what: "sum" }, n("arith")), n("unfold", { what: "sum" }, n("arith"))),
  },
  {
    name: "a term has no more constants than its size",
    theory: ARITH,
    goal: "∀t : Term. |consts(t)| ≤ size(t)",
    proof: n(
      "induction",
      { on: "t" },
      n("unfold", { what: ["consts", "size", "card"] }, n("arith")),
      like("true"),
      like("true"),
      n("unfold", { what: ["consts", "size"] }, n("arith")),
      like("succ t1"),
      like("succ t1"),
      n(
        "unfold",
        { what: ["consts", "size"] },
        n("cite", { lemma: "count-union", terms: ["consts(t1) ∪ consts(t2)", "consts(t3)"] }, n("cite", { lemma: "count-union", terms: ["consts(t1)", "consts(t2)"] }, n("arith"))),
      ),
    ),
  },
  {
    name: "depth is at most size",
    theory: ARITH,
    goal: "∀t : Term. depth(t) ≤ size(t)",
    proof: n("induction", { on: "t" }, n("unfold", { what: ["depth", "size"] }, n("arith")), like("true"), like("true"), like("true"), like("true"), like("true"), like("true")),
  },
  {
    name: "numeric values are values",
    theory: ARITH,
    goal: "∀t : Term. t is a numeric value ⇒ t is a value",
    proof: n("setup", {}, n("rule", { rule: "V-Num" })),
  },
  {
    name: "numeric values do not step",
    theory: ARITH,
    goal: NUMERIC_NO_STEP,
    proof: n("derivation", {}, n("take", {}, n("assume", {}, n("inversion", { given: "h1" }))), n("take", {}, n("assume", { names: ["s"] }, n("inversion", { given: "s" }, n("use", { given: "IH", terms: ["t1'"], facts: ["h2"] }))))),
  },
  {
    name: "values are normal forms",
    theory: ARITH,
    goal: "∀t : Term. t is a value ⇒ ¬∃u : Term. t ⟶ u",
    lemmas: [{ name: "numeric-stops", statement: NUMERIC_NO_STEP }],
    proof: n(
      "setup",
      {},
      n(
        "assume",
        { names: ["e"] },
        n("apart", { given: "e", names: ["u", "s"] }, n("inversion", { given: "h1" }, n("cite", { lemma: "numeric-stops", facts: ["h2", "s"] }))),
      ),
    ),
  },
  {
    name: "one-step evaluation is deterministic",
    theory: ARITH,
    goal: DISTINCT_SAME,
    lemmas: [{ name: "numeric-stops", statement: NUMERIC_NO_STEP }],
    proof: (() => {
      const sameRule = n("use", { given: "IH", facts: ["h3"] }, n("equal"));
      return n(
        "derivation",
        { setup: true },
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h2" }, sameRule),
        n("inversion", { given: "h2" }, sameRule),
        n("inversion", { given: "h1" }),
        n("inversion", { given: "h2" }, null, n("inversion", { given: "h3" }, n("cite", { lemma: "numeric-stops", facts: ["h1", "h4"] }))),
        n("inversion", { given: "h2" }, n("inversion", { given: "h1" }, n("cite", { lemma: "numeric-stops", facts: ["h3", "h4"] })), sameRule),
        n("inversion", { given: "h1" }),
        like("E-PredSucc"),
        like("E-Pred"),
      );
    })(),
  },
  {
    name: "a term has at most one type",
    theory: ARITH,
    goal: "∀t : Term. ∀S, T : Type. t : S ⇒ t : T ⇒ S = T",
    proof: n("derivation", { setup: true }, n("inversion", { given: "h1" }), like("T-True"), n("inversion", { given: "h4" }, n("use", { given: "IH2", facts: ["h5"] })), like("T-True"), n("inversion", { given: "h2" }), like("T-Succ"), like("T-Succ")),
  },
  {
    name: "a value of type Bool is true or false",
    theory: ARITH,
    goal: "∀t : Term. t is a value ⇒ t : Bool ⇒ t = true ∨ t = false",
    proof: n("setup", {}, n("inversion", { given: "h1" }, n("choose", { side: "left" }), n("choose", { side: "right" }), n("inversion", { given: "h3" }))),
  },
  {
    name: "a value of type Nat is a numeric value",
    theory: ARITH,
    goal: "∀t : Term. t is a value ⇒ t : Nat ⇒ t is a numeric value",
    proof: n("setup", {}, n("inversion", { given: "h1" })),
  },
  {
    name: "progress",
    theory: ARITH,
    goal: "∀t : Term. ∀T : Type. t : T ⇒ t is a value ∨ ∃u : Term. t ⟶ u",
    lemmas: [
      { name: "bool-values", statement: "∀t : Term. t is a value ⇒ t : Bool ⇒ t = true ∨ t = false" },
      { name: "nat-values", statement: "∀t : Term. t is a value ⇒ t : Nat ⇒ t is a numeric value" },
    ],
    proof: (() => {
      const inside = (rule: string, given = "IH") => n("apart", { given, names: ["w", "s"] }, n("rule", { rule, terms: ["w"] }));
      const op = (zero: string, succ: string, rule: string) =>
        n("cases", { given: "IH" }, n("cite", { lemma: "nat-values", facts: ["IH", "h1"], name: "num" }, n("inversion", { given: "num" }, n("rule", { rule: zero }), n("rule", { rule: succ }))), inside(rule));
      return n(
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
      );
    })(),
  },
  {
    name: "preservation",
    theory: ARITH,
    goal: "∀t : Term. ∀T : Type. t : T ⇒ ∀u : Term. t ⟶ u ⇒ u : T",
    proof: (() => {
      const inside = (rule: string, h: string) => n("rule", { rule }, n("use", { given: "IH", facts: [h] }));
      return n(
        "derivation",
        { setup: true },
        n("inversion", { given: "h1" }),
        like("T-True"),
        n("inversion", { given: "h4" }, null, null, n("rule", { rule: "T-If" }, n("use", { given: "IH1", facts: ["h5"] }))),
        like("T-True"),
        n("inversion", { given: "h2" }, inside("T-Succ", "h3")),
        n("inversion", { given: "h2" }, null, n("inversion", { given: "h1" }), inside("T-Pred", "h3")),
        n("inversion", { given: "h2" }, n("rule", { rule: "T-True" }), n("rule", { rule: "T-False" }), inside("T-IsZero", "h3")),
      );
    })(),
  },
];
