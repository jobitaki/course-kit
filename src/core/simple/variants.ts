// Deliberately wrong versions of the rules of chapters 9, 11 and 13, for the
// "break the rule" exercises. Each changes one rule and breaks progress or
// preservation (see ../variant.ts for what those mean).
//
// A variant changes evaluation through a `StepHook`, which is asked about each
// term before the usual rules, or typing by replacing one entry in the list of
// typing rules. `step`, `evaluate`, `typeOf` and the typing rule tables take a
// variant id and use the change; nothing else in the calculus knows about it.
//
// A variant also carries the changed rule as it is SHOWN: its TeX and a plain
// summary, so that a rule table for the variant states the rule as changed
// and not the book's rule. A removed rule is absent from the table.
import { fail } from "../derivation";
import { isFailure } from "../typing";
import { patch, type VariantInfo } from "../variant";
import { isNumeric, isValue, type Term } from "./ast";
import { extend, lookup } from "./context";
import type { AxiomSpec, EvalSpec, StepHook } from "./eval";
import type { Feature } from "./features";
import { print } from "./syntax";
import type { Spec } from "./typing";
import { arrow, Nat, printType, Unit } from "./types";

export interface SimpleVariant extends VariantInfo {
  calculus: "simple";
  features: readonly Feature[];
  /** A change to evaluation that takes a rule away: asked about each term before the usual rules. */
  step?: StepHook;
  /**
   * A change to an evaluation rule of chapters 11 and 13: the changed
   * description of the rule named `rule`. The stepper and the checkable rule
   * are both made from it, in place of the usual one.
   */
  evalSpec?: (usual: EvalSpec) => EvalSpec;
  /** The change to the typing rules, if any. */
  typing?: (specs: readonly Spec[]) => Spec[];
  /** For a variant that ADDS a typing rule: the name of that rule for the terms it covers (undefined: the usual rule). */
  ruleFor?: (t: Term) => string | undefined;
}

const tt = (s: string) => String.raw`\texttt{${s}}`;
/** The left side of a typing judgment in TeX, written as the rule `s` writes it (with a store typing or without). */
const gamma =
  (s: Spec) =>
  (more = ""): string =>
    String.raw`\Gamma${more ? String.raw`,\, ${more}` : ""}${s.tex.includes(String.raw`\Sigma`) ? String.raw` \mid \Sigma` : ""} \vdash `;

const CH9: readonly Feature[] = ["bool", "nat"];
const CH11: readonly Feature[] = ["bool", "nat", "unit", "seq", "ascribe", "let", "pair", "sum", "fix"];
const CH13: readonly Feature[] = ["bool", "nat", "unit", "seq", "let", "ref"];

export const SIMPLE_VARIANTS: readonly SimpleVariant[] = [
  // ---- chapter 9 ----
  {
    id: "simple/app-any-argument",
    calculus: "simple",
    chapter: 9,
    features: CH9,
    rule: "T-App",
    change: "changes",
    description:
      "T-App no longer checks the argument. `t1 t2` has type `T12` whenever `t1` has a function type `T11→T12`, whatever type `t2` has.",
    breaks: ["preservation"],
    counterexample: "(λx:Nat. succ x) true",
    typing: (specs) =>
      patch(specs, "T-App", (s) => ({
        ...s,
        summary:
          "Changed rule. An application `t1 t2` has a type when `t1` has a function type `T11→T12` and the argument `t2` has some type, any type at all. The application then has the type `T12` that the function gives back.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : T_{11} \to T_{12} \qquad ${G()}t_2 : T_2}{${G()}t_1\; t_2 : T_{12}}`)(gamma(s)),
        // Run the usual rule as if the argument had exactly the type the function takes.
        result: (t, env, types) => (types[0]!.tag === "Arrow" ? s.result(t, env, [types[0]!, types[0]!.from]) : s.result(t, env, types)),
      })),
  },
  {
    id: "simple/abs-arrow-swapped",
    calculus: "simple",
    chapter: 9,
    features: CH9,
    rule: "T-Abs",
    change: "changes",
    description:
      "T-Abs writes the function type backwards. `λx:T1. t2` gets the type `T2→T1` (from the body's type to the argument's type) instead of `T1→T2`.",
    breaks: ["preservation"],
    counterexample: "(λx:Nat. true) true",
    typing: (specs) =>
      patch(specs, "T-Abs", (s) => ({
        ...s,
        summary:
          "Changed rule. A function `λx:T1. t2` whose body `t2` has type `T2` (with `x:T1` added to the context) gets the type `T2→T1`: the function type written the wrong way round.",
        tex: ((G) => String.raw`\dfrac{${G("x{:}T_1")}t_2 : T_2}{${G()}\lambda x{:}T_1.\, t_2 : T_2 \to T_1}`)(gamma(s)),
        result: (t, _env, types) => (t.tag === "abs" ? arrow(types[0]!, t.type) : types[0]!),
      })),
  },
  {
    id: "simple/apply-number",
    calculus: "simple",
    chapter: 9,
    features: CH9,
    rule: "T-AppNat",
    change: "adds",
    description:
      "A typing rule, T-AppNat, is added. It lets a number be used like a function: `nv t2` has type `Nat` when `nv` is a number such as `0` or `succ 0` and `t2` has some type.",
    breaks: ["progress"],
    counterexample: "0 true",
    typing(specs) {
      const app = specs.find((s) => s.name === "T-App")!;
      const G = String.raw`\Gamma${app.tex.includes(String.raw`\Sigma`) ? String.raw` \mid \Sigma` : ""} \vdash `;
      return [
        // T-App itself is unchanged, but what it says when the left half is no function must not deny the added rule.
        ...patch(specs, "T-App", (s) => ({
          ...s,
          result(t, env, types) {
            const r = s.result(t, env, types);
            if (!isFailure(r) || r.condition !== "function-type" || t.tag !== "app") return r;
            const left = `\`${print(t.fn)}\``;
            return fail(
              "function-type",
              isNumeric(t.fn)
                ? `The left half ${left} is a number written out, not a function, so T-App does not fit this application. Under the changed rules T-AppNat is the rule for a number applied to an argument.`
                : `Under the changed rules, the left half of an application must have a function type, written \`T1→T2\` (rule T-App), or be a number written out with \`0\` and \`succ\` (rule T-AppNat). Here ${left} has type \`${printType(types[0]!)}\`, which is not a function type, and ${left} is not a number written out.`,
            );
          },
        })),
        {
          name: "T-AppNat",
          feature: "nat",
          section: "Not in the book: added for this exercise",
          summary: "A number written out, such as `0` or `succ 0`, may be applied to an argument. The application `nv t2` has type `Nat` whenever `t2` has some type.",
          tex: String.raw`\dfrac{${G}t_2 : T_2}{${G}nv\; t_2 : \mathtt{Nat}}`,
          arity: 1,
          form: "nv t2",
          premises: (t, env) => (t.tag === "app" && isNumeric(t.fn) ? [{ ctx: env, term: t.arg, what: "the argument (the right half of the application)" }] : null),
          result: () => Nat,
        },
      ];
    },
    // The added rule is the one to use when the left half is a number; T-App covers every other application.
    ruleFor: (t) => (t.tag === "app" && isNumeric(t.fn) ? "T-AppNat" : undefined),
  },
  {
    id: "simple/no-app2",
    calculus: "simple",
    chapter: 9,
    features: CH9,
    rule: "E-App2",
    change: "removes",
    description: "The rule E-App2 is removed. In an application `v1 t2` whose left half is finished, nothing lets the argument `t2` take a step any more.",
    breaks: ["progress"],
    counterexample: "(λx:Nat. x) (pred 0)",
    step: (t) => (t.tag === "app" && isValue(t.fn) && !isValue(t.arg) ? null : undefined),
  },
  // ---- chapter 11 ----
  {
    id: "simple/case-branches-swapped",
    calculus: "simple",
    chapter: 11,
    features: CH11,
    rule: "T-Case",
    change: "changes",
    description:
      "T-Case gives the branch variables the wrong sides of the sum. When the examined term has type `T1+T2`, the `inl` branch is typed with its variable at type `T2` and the `inr` branch with its variable at type `T1`.",
    breaks: ["preservation"],
    counterexample: "case inl 0 as Nat+Bool of inl x ⇒ x | inr y ⇒ true",
    typing: (specs) =>
      patch(specs, "T-Case", (s) => ({
        ...s,
        summary:
          "Changed rule. A `case` examines a term of a sum type `T1+T2`. The `inl` branch is given a type with its variable at type `T2`, and the `inr` branch with its variable at type `T1`: the two are swapped. Both branches must have the same type, which is the type of the whole `case`.",
        tex: ((G) =>
          String.raw`\dfrac{${G()}t_0 : T_1 + T_2 \qquad ${G("x_1{:}T_2")}t_1 : T \qquad ${G("x_2{:}T_1")}t_2 : T}{${G()}${tt("case ")} t_0 ${tt(" of inl ")} x_1 \Rightarrow t_1 \mid ${tt("inr ")} x_2 \Rightarrow t_2 : T}`)(
          gamma(s),
        ),
        premises(t, env) {
          const usual = s.premises(t, env);
          if (!usual || t.tag !== "case") return usual;
          const [examined, left, right] = usual;
          /** The branch `mine`, typed with its variable given the type the usual rule gives the OTHER branch's variable. */
          const swapped = (mine: typeof left, name: string, other: typeof right, otherName: string): NonNullable<typeof left> => ({
            term: mine!.term,
            what: mine!.what,
            ctxFrom(earlier) {
              const theirs = other!.ctxFrom!(earlier);
              if ("condition" in theirs) return theirs;
              const given = lookup(theirs.ctx.ctx, otherName)!;
              return { ctx: { ...env, ctx: extend(env.ctx, name, given) }, ctxNote: () => "the context this changed rule asks for" };
            },
          });
          return [examined!, swapped(left, t.lname, right, t.rname), swapped(right, t.rname, left, t.lname)];
        },
      })),
  },
  {
    id: "simple/proj1-second-type",
    calculus: "simple",
    chapter: 11,
    features: CH11,
    rule: "T-Proj1",
    change: "changes",
    description: "T-Proj1 gives the wrong part's type. When `t` has the pair type `T1×T2`, `t.1` gets the type `T2` of the second part instead of `T1`.",
    breaks: ["preservation"],
    counterexample: "{0, true}.1",
    typing: (specs) =>
      patch(specs, "T-Proj1", (s) => ({
        ...s,
        summary: "Changed rule. `t.1` takes the first part of a pair, so `t` must have a pair type `T1×T2`. But `t.1` now gets the type `T2` of the second part.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : T_1 \times T_2}{${G()}t_1.1 : T_2}`)(gamma(s)),
        result: (t, env, types) => (types[0]!.tag === "Prod" ? types[0]!.second : s.result(t, env, types)),
      })),
  },
  {
    id: "simple/fix-drops-substitution",
    calculus: "simple",
    chapter: 11,
    features: CH11,
    rule: "E-FixBeta",
    change: "changes",
    description:
      "E-FixBeta forgets the substitution. `fix (λx:T. t)` steps to the body `t` as it stands, without putting the `fix` term in place of `x`.",
    breaks: ["preservation"],
    counterexample: "fix (λx:Nat. x)",
    evalSpec: (usual): AxiomSpec => ({
      ...(usual as AxiomSpec),
      result: "the function's body exactly as it is written",
      summary: "Changed rule. `fix` applied to a function steps to the function's body as it stands. Nothing is put in place of the function's variable.",
      tex: (j) => j.same(String.raw`${tt("fix ")} (\lambda x{:}T_1.\, t_2)`, "t_2"),
      reduce: (t) => (t.tag === "fix" && t.t.tag === "abs" ? { to: t.t.body } : null),
    }),
  },
  {
    id: "simple/ascribe-unchecked",
    calculus: "simple",
    chapter: 11,
    features: CH11,
    rule: "T-Ascribe",
    change: "changes",
    description: "T-Ascribe no longer checks the claim. `t as T` has type `T` whenever `t` has some type, even a different one.",
    breaks: ["preservation"],
    counterexample: "true as Nat",
    typing: (specs) =>
      patch(specs, "T-Ascribe", (s) => ({
        ...s,
        summary: "Changed rule. `t as T` has type `T` whenever `t` has some type. The claim is no longer checked against the type `t` really has.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : T_1}{${G()}t_1 ${tt(" as ")} T : T}`)(gamma(s)),
        result: (t, _env, types) => (t.tag === "ascribe" ? t.type : types[0]!),
      })),
  },
  {
    id: "simple/seq-any-first",
    calculus: "simple",
    chapter: 11,
    features: CH11,
    rule: "T-Seq",
    change: "changes",
    description: "T-Seq no longer asks the first part to have type `Unit`. `t1; t2` has the type of `t2` whenever `t1` has some type.",
    breaks: ["progress"],
    counterexample: "0; true",
    typing: (specs) =>
      patch(specs, "T-Seq", (s) => ({
        ...s,
        summary: "Changed rule. `t1; t2` has the type of `t2` whenever `t1` has some type. The first part no longer has to have type `Unit`.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : T_1 \qquad ${G()}t_2 : T_2}{${G()}t_1;\, t_2 : T_2}`)(gamma(s)),
        result: (_t, _env, types) => types[1]!,
      })),
  },
  // ---- chapter 13 ----
  {
    id: "simple/deref-gives-ref",
    calculus: "simple",
    chapter: 13,
    features: CH13,
    rule: "T-Deref",
    change: "changes",
    description: "T-Deref gives the cell's type instead of the content's type. When `t` has type `Ref T`, `!t` gets the type `Ref T` instead of `T`.",
    breaks: ["preservation"],
    counterexample: "!(ref 0)",
    typing: (specs) =>
      patch(specs, "T-Deref", (s) => ({
        ...s,
        summary: "Changed rule. `!t` reads what a cell holds, so `t` must have a reference type `Ref T`. But `!t` now gets the cell's own type `Ref T` instead of the type `T` of what is kept in it.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : ${tt("Ref ")} T_1}{${G()}!t_1 : ${tt("Ref ")} T_1}`)(gamma(s)),
        result: (t, env, types) => (types[0]!.tag === "Ref" ? types[0]! : s.result(t, env, types)),
      })),
  },
  {
    id: "simple/assign-unchecked",
    calculus: "simple",
    chapter: 13,
    features: CH13,
    rule: "T-Assign",
    change: "changes",
    description:
      "T-Assign no longer checks what is put in the cell. `t1 := t2` has type `Unit` whenever `t1` has a reference type `Ref T`, whatever type `t2` has.",
    breaks: ["preservation"],
    counterexample: "(ref 0) := true",
    typing: (specs) =>
      patch(specs, "T-Assign", (s) => ({
        ...s,
        summary:
          "Changed rule. `t1 := t2` has type `Unit` when `t1` has a reference type `Ref T` and `t2` has some type, any type at all. What is put in the cell is no longer checked against `T`.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : ${tt("Ref ")} T_1 \qquad ${G()}t_2 : T_2}{${G()}t_1 := t_2 : ${tt("Unit")}}`)(gamma(s)),
        result: (t, env, types) => (types[0]!.tag === "Ref" ? s.result(t, env, [types[0]!, types[0]!.of]) : s.result(t, env, types)),
      })),
  },
  {
    id: "simple/ref-gives-content-type",
    calculus: "simple",
    chapter: 13,
    features: CH13,
    rule: "T-Ref",
    change: "changes",
    description: "T-Ref forgets the `Ref`. When `t` has type `T`, `ref t` gets the type `T` instead of `Ref T`.",
    breaks: ["preservation"],
    counterexample: "ref 0",
    typing: (specs) =>
      patch(specs, "T-Ref", (s) => ({
        ...s,
        summary: "Changed rule. `ref t` makes a new cell holding the value of `t`. If `t` has type `T`, `ref t` now gets the type `T` too, instead of `Ref T`.",
        tex: ((G) => String.raw`\dfrac{${G()}t_1 : T_1}{${G()}${tt("ref ")} t_1 : T_1}`)(gamma(s)),
        result: (_t, _env, types) => types[0]!,
      })),
  },
  {
    id: "simple/assign-to-anything",
    calculus: "simple",
    chapter: 13,
    features: CH13,
    rule: "T-Assign",
    change: "changes",
    description:
      "T-Assign no longer asks its left side to be a reference cell. `t1 := t2` has type `Unit` whenever `t1` and `t2` both have some type (if `t1` does have a type `Ref T`, `t2` must still have type `T`).",
    breaks: ["progress"],
    counterexample: "0 := 0",
    typing: (specs) =>
      patch(specs, "T-Assign", (s) => ({
        ...s,
        summary:
          "Changed rule. `t1 := t2` has type `Unit` whenever `t1` and `t2` both have some type. The left side no longer has to be a reference cell. Only if `t1` does have a type `Ref T` must `t2` have that type `T`.",
        tex: ((G) =>
          String.raw`\dfrac{${G()}t_1 : T_1 \qquad ${G()}t_2 : T_2 \qquad \text{if } T_1 = ${tt("Ref ")} T \text{ then } T_2 = T}{${G()}t_1 := t_2 : ${tt("Unit")}}`)(gamma(s)),
        result: (t, env, types) => (types[0]!.tag === "Ref" ? s.result(t, env, types) : Unit),
      })),
  },
];

export const simpleVariant = (id: string | undefined): SimpleVariant | undefined => SIMPLE_VARIANTS.find((v) => v.id === id);

/** Whether `id` names a variant that does not exist for this calculus. No id at all means the standard rules. */
export const isUnknownVariant = (id: unknown): boolean => id !== undefined && !simpleVariant(id as string);
