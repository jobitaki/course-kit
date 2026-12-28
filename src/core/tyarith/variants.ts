// Deliberately wrong versions of the chapter 8 rules, for the "break the rule"
// exercises. Each changes one rule and breaks progress or preservation.
//
// A variant carries the changed rule as it is SHOWN too: its TeX and a plain
// summary, so a rule table for the variant states the rule as changed. A
// removed rule is simply absent from the table.
import type { ArithStepHook, Step } from "../arith/eval";
import { asArith, up, zero, type Term } from "../arith/ast";
import { print } from "../arith/syntax";
import { fail, quote, type RuleSet } from "../derivation";
import type { TypingSpec } from "../typing";
import { patch, without, type VariantInfo } from "../variant";
import { Nat, type Type } from "./types";

type Spec = TypingSpec<Term, Type, null>;

export interface TyArithVariant extends VariantInfo {
  calculus: "tyarith";
  /** The change to evaluation, if any. */
  step?: ArithStepHook;
  /** The same change, made to the table of checkable evaluation rules. */
  rules?: (table: RuleSet<Step>) => RuleSet<Step>;
  /** The change to the typing rules, if any. */
  typing?: (specs: readonly Spec[]) => Spec[];
}

const tt = (s: string) => String.raw`\texttt{${s}}`;

const predOf = (t: { tag: string }, inner: string): boolean => {
  const a = asArith(t);
  return a.tag === "pred" && asArith(a.t).tag === inner;
};

export const TYARITH_VARIANTS: readonly TyArithVariant[] = [
  {
    id: "tyarith/if-branches-differ",
    calculus: "tyarith",
    chapter: 8,
    features: [],
    rule: "T-If",
    change: "changes",
    description:
      "T-If no longer asks the two branches of a conditional to have the same type. It only asks the test to have type `Bool`, and gives the whole conditional the type of its then part.",
    breaks: ["preservation"],
    counterexample: "if false then 0 else true",
    typing: (specs) =>
      patch(specs, "T-If", (s) => ({
        ...s,
        summary:
          "Changed rule. A conditional has a type when its test has type `Bool` and each branch has some type. The two branches no longer have to have the same type. The conditional gets the type of its then part.",
        tex: String.raw`\dfrac{t_1 : ${tt("Bool")} \qquad t_2 : T_2 \qquad t_3 : T_3}{${tt("if ")} t_1 ${tt(" then ")} t_2 ${tt(" else ")} t_3 : T_2}`,
        result(t, ctx, types) {
          // Run the usual rule with the else part's type replaced by the then part's: only the test is checked.
          return s.result(t, ctx, [types[0]!, types[1]!, types[1]!]);
        },
      })),
  },
  {
    id: "tyarith/succ-accepts-bool",
    calculus: "tyarith",
    chapter: 8,
    features: [],
    rule: "T-Succ",
    change: "changes",
    description: "T-Succ now accepts a truth value too: `succ t` has type `Nat` when `t` has type `Nat` or type `Bool`.",
    breaks: ["progress"],
    counterexample: "succ true",
    typing: (specs) =>
      patch(specs, "T-Succ", (s) => ({
        ...s,
        summary: "Changed rule. `succ t` has type `Nat` when `t` has type `Nat`, and now also when `t` has type `Bool`.",
        tex: String.raw`\dfrac{t_1 : T_1 \qquad T_1 \in \{${tt("Nat")},\, ${tt("Bool")}\}}{${tt("succ ")} t_1 : ${tt("Nat")}}`,
        result: (t, ctx, types) => (types[0]!.tag === "Bool" ? Nat : s.result(t, ctx, types)),
      })),
  },
  {
    id: "tyarith/pred-zero-false",
    calculus: "tyarith",
    chapter: 8,
    features: [],
    rule: "E-PredZero",
    change: "changes",
    description: "E-PredZero now gives `false` instead of `0`.",
    breaks: ["preservation"],
    counterexample: "pred 0",
    step: (t, h) => (predOf(t, "zero") ? h.node("E-PredZero", t, up({ tag: "false" })) : undefined),
    rules(table) {
      const usual = table["E-PredZero"]!;
      return {
        ...table,
        "E-PredZero": {
          ...usual,
          summary: "Changed rule. `pred 0` now steps to `false` instead of `0`.",
          tex: String.raw`${tt("pred 0")} \;\longrightarrow\; ${tt("false")}`,
          check(c) {
            // The left side is judged as usual; only the right side differs.
            const shape = usual.check({ from: c.from, to: zero }, []);
            if (shape) return shape;
            return c.to.tag === "false" ? null : fail("result", `Under the changed rule, the right side should be \`false\`. It is ${quote(print(c.to))}.`);
          },
        },
      };
    },
  },
  {
    id: "tyarith/no-pred-zero",
    calculus: "tyarith",
    chapter: 8,
    features: [],
    rule: "E-PredZero",
    change: "removes",
    description: "The rule E-PredZero is removed. The other rules for `pred` are unchanged.",
    breaks: ["progress"],
    counterexample: "pred 0",
    step: (t) => (predOf(t, "zero") ? null : undefined),
    rules: (table) => without(table, "E-PredZero"),
  },
];

export const tyarithVariant = (id: string | undefined): TyArithVariant | undefined => TYARITH_VARIANTS.find((v) => v.id === id);

/** Whether `id` names a variant that does not exist for this calculus. No id at all means the standard rules. */
export const isUnknownVariant = (id: unknown): boolean => id !== undefined && !tyarithVariant(id as string);
