// The call-by-value evaluation rules of chapter 5 as checkable rule instances.
// Terms are compared up to renaming of bound variables, so a student's
// substitution result may choose different bound names than the evaluator's.
// Messages are written for a student who is new to the subject.
import {
  checkClaim,
  checkDerivation,
  claimFailure,
  fail,
  PLAIN_STEP_TEX,
  quote,
  TOO_LARGE_TO_SHOW,
  total,
  type ClaimVerdict,
  type RuleSet,
  type StepTex,
  type Tagged,
  type Verdict,
} from "../derivation";
import { noStepMessage } from "../arith/rules";
import { alphaEq, asLambda, isValue, subst, wellFormed, type Term } from "./ast";
import { step, type Step, type StepDeriv } from "./eval";
import { print } from "./syntax";

/** What the application rules need to know about the calculus hosting them. */
export interface AppRuleHost<T, J> {
  /** The two terms of an evaluation judgment. */
  view(j: J): { from: T; to: T };
  /** Whether two terms count as the same when a rule compares them. */
  eq(a: T, b: T): boolean;
  isValue(t: T): boolean;
  subst(x: string, s: T, t: T): T;
  print(t: T): string;
  section: string;
  /** One sentence saying what the values of the host calculus are. */
  values: string;
  /** How the host writes a function in schematic form: plain text, then TeX. */
  lambda: { text: string; tex: string };
  /** What E-App2 waits for before it works on the argument, as a sentence for its summary. */
  app2Summary: string;
  /** How to write a judgment in TeX; plain `t ⟶ t'` when left out. */
  tex?: StepTex;
}

/** The call-by-value rules for applications, for any calculus that has functions. */
export function appRules<T extends Tagged, J>(h: AppRuleHost<T, J>): RuleSet<J> {
  const q = (t: T) => quote(total(() => h.print(t), () => TOO_LARGE_TO_SHOW));
  const tex = h.tex ?? PLAIN_STEP_TEX;

  const shape = (rule: string, form: string, got: T) =>
    fail("conclusion-shape", `${rule} only applies to a term that looks like \`${form}\`. The term on the left is ${q(got)}.`);

  const premiseFrom = (part: string, want: T, got: T) =>
    fail("premise-from", `The step above the line must start from ${part}, which is ${q(want)}. It starts from ${q(got)}.`);

  const premiseTo = (part: string, got: T, used: T) =>
    fail("premise-to", `The step above the line ends at ${q(got)}, so below the line ${part} must become ${q(got)}. It becomes ${q(used)}.`);

  return {
    "E-App1": {
      name: "E-App1",
      feature: "core",
      kind: "congruence",
      section: h.section,
      premises: 1,
      summary: "In an application `t1 t2`, the function part `t1` is worked on first; the argument waits.",
      tex: String.raw`\dfrac{${tex.any("t_1", "t_1'")}}{${tex.any(String.raw`t_1\; t_2`, String.raw`t_1'\; t_2`)}}`,
      fits(c) {
        const { from: whole, to: result } = h.view(c);
        const from = asLambda(whole);
        const to = asLambda(result);
        if (from.tag !== "app") return shape("E-App1", "t1 t2", whole);
        if (to.tag !== "app")
          return fail("result-shape", `E-App1 only changes the function part, so the right side must still be an application. It is ${q(result)}.`);
        if (!h.eq(to.arg, from.arg))
          return fail("argument-unchanged", `E-App1 only changes the function part. The argument must stay ${q(from.arg)}.`);
        return null;
      },
      check(c, [pj]) {
        const p = h.view(pj!);
        const from = asLambda(h.view(c).from);
        if (from.tag !== "app") return null;
        if (!h.eq(p.from, from.fn)) return premiseFrom("the function part (the left half of the application)", from.fn, p.from);
        return null;
      },
      after(c, [pj]) {
        const to = asLambda(h.view(c).to);
        const p = h.view(pj!);
        return to.tag !== "app" || h.eq(p.to, to.fn) ? null : premiseTo("the function part", p.to, to.fn);
      },
    },
    "E-App2": {
      name: "E-App2",
      feature: "core",
      kind: "congruence",
      section: h.section,
      premises: 1,
      summary: h.app2Summary,
      tex: String.raw`\dfrac{${tex.any("t_2", "t_2'")}}{${tex.any(String.raw`v_1\; t_2`, String.raw`v_1\; t_2'`)}}`,
      fits(c) {
        const { from: whole, to: result } = h.view(c);
        const from = asLambda(whole);
        const to = asLambda(result);
        if (from.tag !== "app") return shape("E-App2", "v1 t2", whole);
        if (!h.isValue(from.fn))
          return fail("function-is-value", `E-App2 works on the argument only after the left half of the application is finished. ${h.values} ${q(from.fn)} is not one yet.`);
        if (to.tag !== "app")
          return fail("result-shape", `E-App2 only changes the argument, so the right side must still be an application. It is ${q(result)}.`);
        if (!h.eq(to.fn, from.fn))
          return fail("function-unchanged", `E-App2 only changes the argument. The function part must stay ${q(from.fn)}.`);
        return null;
      },
      check(c, [pj]) {
        const p = h.view(pj!);
        const from = asLambda(h.view(c).from);
        if (from.tag !== "app") return null;
        if (!h.eq(p.from, from.arg)) return premiseFrom("the argument (the right half of the application)", from.arg, p.from);
        return null;
      },
      after(c, [pj]) {
        const to = asLambda(h.view(c).to);
        const p = h.view(pj!);
        return to.tag !== "app" || h.eq(p.to, to.arg) ? null : premiseTo("the argument", p.to, to.arg);
      },
    },
    "E-AppAbs": {
      name: "E-AppAbs",
      feature: "core",
      kind: "computation",
      section: h.section,
      premises: 0,
      summary: "A function applied to a value: the result is the function's body with the value put in place of the parameter.",
      tex: tex.same(String.raw`(${h.lambda.tex}\, t_{12})\; v_2`, String.raw`[x \mapsto v_2]\, t_{12}`),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asLambda(whole);
        const fn = from.tag === "app" ? asLambda(from.fn) : null;
        if (from.tag !== "app" || fn?.tag !== "abs") return shape("E-AppAbs", `(${h.lambda.text} t12) v2`, whole);
        if (!h.isValue(from.arg))
          return fail("argument-is-value", `A function is only called once its argument is finished (this order is named call by value). ${h.values} The argument ${q(from.arg)} is not one yet.`);
        const want = h.subst(fn.param, from.arg, fn.body);
        if (!h.eq(to, want))
          return fail("result", `The right side should be the function's body with every \`${fn.param}\` replaced by ${q(from.arg)}, which is ${q(want)}. It is ${q(to)}.`);
        return null;
      },
    },
  };
}

export const rules: RuleSet<Step> = appRules<Term, Step>({
  view: (j) => j,
  eq: alphaEq,
  isValue,
  subst,
  print,
  section: "§5.3, Figure 5-3",
  values: "In this language the only finished answers (values) are functions, written `λx. …`.",
  lambda: { text: "λx.", tex: String.raw`\lambda x.` },
  app2Summary: "Once the function part `v1` is a value (in this language, a function), the argument is worked on.",
});

const complete = (c: Step) => wellFormed(c.from) && wellFormed(c.to);

export function checkStep(d: StepDeriv): Verdict {
  return checkDerivation(rules, d, complete);
}

/**
 * Checks a claim "`from` steps to `to` by the rule named `rule`" without a
 * whole derivation: `rule` is the rule at the bottom of the derivation. The
 * result is compared up to the names of bound variables. The verdict is ok,
 * or the first problem: the rule is not the right one ("wrong-rule"), or the
 * rule is right and the result is not ("wrong-result"). Never throws.
 */
export function checkClaimedStep(from: Term, to: Term, rule: string): ClaimVerdict {
  if (!wellFormed(from) || !wellFormed(to)) return claimFailure("not-a-term", "incomplete", "Write the term on each side of the arrow first.");
  return checkClaim({
    rules,
    rule,
    actual: step(from),
    claimed: { from, to },
    probe: { from, to: from },
    noStep: noStepMessage(isValue(from), quote(print(from))),
    complete,
  });
}
