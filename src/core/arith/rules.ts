// The evaluation rules of chapter 3 as checkable rule instances. Messages are
// written for a student who is new to the subject: they say what the rule
// needs in plain words and show the terms involved.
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
  type Failure,
  type Rule,
  type RuleSet,
  type StepTex,
  type Tagged,
  type Verdict,
} from "../derivation";
import { asArith, isNumeric, isValue, termEq, up, wellFormed, type Term } from "./ast";
import { step, type Step, type StepDeriv } from "./eval";
import { print } from "./syntax";

const tt = (s: string) => String.raw`\texttt{${s}}`;
const SEC_BOOL = "§3.5, Figure 3-1";
const SEC_NAT = "§3.5, Figure 3-2";

/** What the arithmetic evaluation rules need to know about the calculus hosting them. */
export interface EvalRuleHost<T, J> {
  /** The two terms of an evaluation judgment. */
  view(j: J): { from: T; to: T };
  /** Whether two terms count as the same when a rule compares them. */
  eq(a: T, b: T): boolean;
  print(t: T): string;
  /** How to write a judgment in TeX; plain `t ⟶ t'` when left out. */
  tex?: StepTex;
}

/** The rules of Figures 3-1 and 3-2 for any calculus that includes arithmetic. */
export function arithRules<T extends Tagged, J>(h: EvalRuleHost<T, J>): RuleSet<J> {
  const q = (t: T) => quote(total(() => h.print(t), () => TOO_LARGE_TO_SHOW));
  const tex = h.tex ?? PLAIN_STEP_TEX;

  const shape = (rule: string, form: string, got: T) =>
    fail("conclusion-shape", `${rule} only applies to a term that looks like \`${form}\`. The term on the left is ${q(got)}.`);

  const resultIs = (to: T, want: T, what: string): Failure | null =>
    h.eq(to, want) ? null : fail("result", `After this step the right side should be ${what === q(want) ? what : `${what}, which is ${q(want)}`}. It is ${q(to)}.`);

  const notNumber = (t: T) =>
    fail(
      "numeric-value",
      `This rule only applies when the part after \`succ\` is a number: \`0\`, \`succ 0\`, \`succ (succ 0)\` and so on (the book calls these numeric values). ${q(t)} is not a number.`,
    );

  const premiseFrom = (part: string, want: T, got: T) =>
    fail("premise-from", `The step above the line must start from ${part}, which is ${q(want)}. It starts from ${q(got)}.`);

  const premiseTo = (part: string, got: T, used: T) =>
    fail("premise-to", `The step above the line ends at ${q(got)}, so below the line ${part} must become ${q(got)}. It becomes ${q(used)}.`);

  /** A rule that rewrites `op t1` to `op t1'` given t1 → t1'. */
  function congruence(name: string, op: "succ" | "pred" | "iszero"): Rule<J> {
    return {
      name,
      feature: "nat",
      kind: "congruence",
      section: SEC_NAT,
      premises: 1,
      summary: `If the term inside \`${op}\` can take a step, the whole term takes that step and keeps the \`${op}\` around it.`,
      tex: String.raw`\dfrac{${tex.any("t_1", "t_1'")}}{${tex.any(`${tt(op + " ")} t_1`, `${tt(op + " ")} t_1'`)}}`,
      fits(c) {
        const { from: whole, to: result } = h.view(c);
        if (asArith(whole).tag !== op) return shape(name, `${op} t1`, whole);
        if (asArith(result).tag !== op)
          return fail("result-shape", `${name} keeps the \`${op}\` and only changes what is inside it, so the right side must also start with \`${op}\`. It is ${q(result)}.`);
        return null;
      },
      check(c, [pj]) {
        const p = h.view(pj!);
        const from = asArith(h.view(c).from);
        if (from.tag !== op) return null;
        if (!h.eq(p.from, from.t)) return premiseFrom(`the part inside \`${op}\``, from.t, p.from);
        return null;
      },
      after(c, [pj]) {
        const to = asArith(h.view(c).to);
        const p = h.view(pj!);
        return to.tag !== op || h.eq(p.to, to.t) ? null : premiseTo(`the part inside \`${op}\``, p.to, to.t);
      },
    };
  }

  const table: RuleSet<J> = {
    "E-IfTrue": {
      name: "E-IfTrue",
      feature: "bool",
      kind: "computation",
      section: SEC_BOOL,
      premises: 0,
      summary: "When the test is `true`, the conditional becomes its then part.",
      tex: tex.same(String.raw`${tt("if true then ")} t_2 ${tt(" else ")} t_3`, "t_2"),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "if" || from.guard.tag !== "true") return shape("E-IfTrue", "if true then t2 else t3", whole);
        return resultIs(to, from.thn, "the then part");
      },
    },
    "E-IfFalse": {
      name: "E-IfFalse",
      feature: "bool",
      kind: "computation",
      section: SEC_BOOL,
      premises: 0,
      summary: "When the test is `false`, the conditional becomes its else part.",
      tex: tex.same(String.raw`${tt("if false then ")} t_2 ${tt(" else ")} t_3`, "t_3"),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "if" || from.guard.tag !== "false") return shape("E-IfFalse", "if false then t2 else t3", whole);
        return resultIs(to, from.els, "the else part");
      },
    },
    "E-If": {
      name: "E-If",
      feature: "bool",
      kind: "congruence",
      section: SEC_BOOL,
      premises: 1,
      summary: "If the test of a conditional can take a step, the conditional takes that step and leaves its then part and its else part alone.",
      tex: String.raw`\dfrac{${tex.any("t_1", "t_1'")}}{${tex.any(String.raw`${tt("if ")} t_1 ${tt(" then ")} t_2 ${tt(" else ")} t_3`, String.raw`${tt("if ")} t_1' ${tt(" then ")} t_2 ${tt(" else ")} t_3`)}}`,
      fits(c) {
        const { from: whole, to: result } = h.view(c);
        const from = asArith(whole);
        const to = asArith(result);
        if (from.tag !== "if") return shape("E-If", "if t1 then t2 else t3", whole);
        if (to.tag !== "if")
          return fail("result-shape", `E-If only changes the test, so the right side must still be a conditional. It is ${q(result)}.`);
        if (!h.eq(to.thn, from.thn) || !h.eq(to.els, from.els))
          return fail("branches-unchanged", "E-If only changes the test. The then part and the else part must be copied to the right side unchanged.");
        return null;
      },
      check(c, [pj]) {
        const p = h.view(pj!);
        const from = asArith(h.view(c).from);
        if (from.tag !== "if") return null;
        if (!h.eq(p.from, from.guard)) return premiseFrom("the test of the conditional", from.guard, p.from);
        return null;
      },
      after(c, [pj]) {
        const to = asArith(h.view(c).to);
        const p = h.view(pj!);
        return to.tag !== "if" || h.eq(p.to, to.guard) ? null : premiseTo("the test", p.to, to.guard);
      },
    },
    "E-Succ": congruence("E-Succ", "succ"),
    "E-PredZero": {
      name: "E-PredZero",
      feature: "nat",
      kind: "computation",
      section: SEC_NAT,
      premises: 0,
      summary: "The number before `0` is defined to be `0`.",
      tex: tex.same(tt("pred 0"), tt("0")),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "pred" || asArith(from.t).tag !== "zero") return shape("E-PredZero", "pred 0", whole);
        return resultIs(to, from.t, "`0`");
      },
    },
    "E-PredSucc": {
      name: "E-PredSucc",
      feature: "nat",
      kind: "computation",
      section: SEC_NAT,
      premises: 0,
      summary: "`pred` undoes `succ`: when the term inside is `succ` of a numeric value, the result is that numeric value.",
      tex: tex.same(String.raw`${tt("pred (succ ")} nv_1 ${tt(")")}`, "nv_1"),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "pred") return shape("E-PredSucc", "pred (succ nv1)", whole);
        const inner = asArith(from.t);
        if (inner.tag !== "succ") return shape("E-PredSucc", "pred (succ nv1)", whole);
        if (!isNumeric(inner.t)) return notNumber(inner.t);
        return resultIs(to, inner.t, "the number inside the `succ`");
      },
    },
    "E-Pred": congruence("E-Pred", "pred"),
    "E-IszeroZero": {
      name: "E-IszeroZero",
      feature: "nat",
      kind: "computation",
      section: SEC_NAT,
      premises: 0,
      summary: "Asking whether `0` is zero gives `true`.",
      tex: tex.same(tt("iszero 0"), tt("true")),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "iszero" || asArith(from.t).tag !== "zero") return shape("E-IszeroZero", "iszero 0", whole);
        return resultIs(to, up<T>({ tag: "true" }), "the answer");
      },
    },
    "E-IszeroSucc": {
      name: "E-IszeroSucc",
      feature: "nat",
      kind: "computation",
      section: SEC_NAT,
      premises: 0,
      summary: "Asking whether `succ` of a numeric value is zero gives `false`.",
      tex: tex.same(String.raw`${tt("iszero (succ ")} nv_1 ${tt(")")}`, tt("false")),
      check(c) {
        const { from: whole, to } = h.view(c);
        const from = asArith(whole);
        if (from.tag !== "iszero") return shape("E-IszeroSucc", "iszero (succ nv1)", whole);
        const inner = asArith(from.t);
        if (inner.tag !== "succ") return shape("E-IszeroSucc", "iszero (succ nv1)", whole);
        if (!isNumeric(inner.t)) return notNumber(inner.t);
        return resultIs(to, up<T>({ tag: "false" }), "the answer");
      },
    },
    "E-IsZero": congruence("E-IsZero", "iszero"),
  };
  return table;
}

export const rules: RuleSet<Step> = arithRules<Term, Step>({ view: (j) => j, eq: termEq, print });

const complete = (c: Step) => wellFormed(c.from) && wellFormed(c.to);

export function checkStep(d: StepDeriv): Verdict {
  return checkDerivation(rules, d, complete);
}

/** The sentence for a claimed step from a term that cannot step. */
export const noStepMessage = (value: boolean, shown: string): string =>
  value
    ? `${shown} is a value: a finished answer. It takes no step, so no rule applies to it.`
    : `${shown} cannot take a step: no rule applies to it. It is stuck.`;

/** `checkClaimedStep` for a given rule table and one-step function (typed arithmetic passes a variant's). */
export function claimedStep(from: Term, to: Term, rule: string, table: RuleSet<Step>, stepOnce: (t: Term) => StepDeriv | null): ClaimVerdict {
  if (!wellFormed(from) || !wellFormed(to)) return claimFailure("not-a-term", "incomplete", "Write the term on each side of the arrow first.");
  return checkClaim({
    rules: table,
    rule,
    actual: stepOnce(from),
    claimed: { from, to },
    probe: { from, to: from },
    noStep: noStepMessage(isValue(from), quote(print(from))),
    complete,
  });
}

/**
 * Checks a claim "`from` steps to `to` by the rule named `rule`" without a
 * whole derivation: `rule` is the rule at the bottom of the derivation. The
 * verdict is ok, or the first problem: the rule is not the right one
 * ("wrong-rule"), or the rule is right and the result is not
 * ("wrong-result"). See `ClaimProblem` for the other cases. Never throws.
 */
export const checkClaimedStep = (from: Term, to: Term, rule: string): ClaimVerdict => claimedStep(from, to, rule, rules, step);
