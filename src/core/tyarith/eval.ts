// Evaluation for typed arithmetic is the evaluation of chapter 3. The only
// addition is that a caller may name a "break the rule" variant, whose changed
// evaluation rule is then used: by the stepper, by the rule table, and by the
// checkers, which all take `{ variant }`.
//
// A variant id that names no variant of this calculus is never read as "the
// standard rules". `step` gives null, `classify` "stuck" (for a non-value),
// `evaluate` the outcome "unknown-variant", the rule table is empty, and the
// checkers answer with the condition "unknown-variant".
import * as arith from "../arith/eval";
import { isValue, termEq, wellFormed, type Term } from "../arith/ast";
import { claimedStep, rules as standardRules } from "../arith/rules";
import { print } from "../arith/syntax";
import { checkDerivation, claimFailure, quote, stuckMessage, total, type Blame, type Classification, type ClaimVerdict, type RuleSet, type StuckExplanation, type Verdict } from "../derivation";
import { unknownVariantMessage } from "../variant";
import { isUnknownVariant, tyarithVariant } from "./variants";

export interface EvalOptions {
  /** The id of a "break the rule" variant (see variants.ts). */
  variant?: string;
}

type Stepper = (t: Term) => arith.StepDeriv | null;
const steppers = new Map<string, Stepper>();
/** The raw one-step function for the standard rules or a variant; null for an unknown variant id. */
function stepperFor(variant: string | undefined): Stepper | null {
  if (isUnknownVariant(variant)) return null;
  const v = tyarithVariant(variant);
  if (!v?.step) return standard;
  let s = steppers.get(v.id);
  if (!s) steppers.set(v.id, (s = arith.stepper(v.step)));
  return s;
}
const standard = arith.stepper();

/** The derivation of the one step t can take, or null if it cannot step. Never throws. */
export function step(t: Term, opts: EvalOptions = {}): arith.StepDeriv | null {
  const s = stepperFor(opts?.variant);
  if (!s || !wellFormed(t)) return null;
  return total(
    () => s(t),
    () => null,
  );
}

/** A value, a term that can step, or a stuck term. Something that is not a complete term counts as stuck. */
export function classify(t: Term, opts: EvalOptions = {}): Classification {
  if (!wellFormed(t)) return "stuck";
  return isValue(t) ? "value" : step(t, opts) ? "steps" : "stuck";
}

export interface Evaluation extends Omit<arith.Evaluation, "outcome"> {
  /** "unknown-variant": the variant id names no variant of this calculus, so nothing was run. */
  outcome: arith.Evaluation["outcome"] | "unknown-variant";
}

export function evaluate(t: Term, fuel = 10_000, opts: EvalOptions = {}): Evaluation {
  const s = stepperFor(opts?.variant);
  if (!s) return { steps: [], final: t, outcome: "unknown-variant" };
  return arith.evaluate(t, fuel, s);
}

const tables = new Map<string | undefined, RuleSet<arith.Step>>();
/**
 * The evaluation rules, standard or as a variant changes them: a changed
 * rule's TeX and summary state the rule as changed, and a removed rule is
 * absent. An id that names no variant of this calculus gives an empty table.
 */
export function evalRulesFor(opts: EvalOptions = {}): RuleSet<arith.Step> {
  if (isUnknownVariant(opts?.variant)) return {};
  const v = tyarithVariant(opts?.variant);
  let table = tables.get(v?.id);
  if (!table) tables.set(v?.id, (table = v?.rules ? v.rules(standardRules) : standardRules));
  return table;
}

const complete = (c: arith.Step) => wellFormed(c.from) && wellFormed(c.to);

/** Checks a derivation of one evaluation step, under the standard rules or a variant's. */
export function checkStep(d: arith.StepDeriv, opts: EvalOptions = {}): Verdict {
  if (isUnknownVariant(opts?.variant)) return { ok: false, path: [], rule: "", condition: "unknown-variant", message: unknownVariantMessage(opts.variant) };
  return checkDerivation(evalRulesFor(opts), d, complete);
}

/** `checkClaimedStep` of arithmetic, under the standard rules or a variant's. */
export function checkClaimedStep(from: Term, to: Term, rule: string, opts: EvalOptions = {}): ClaimVerdict {
  const s = stepperFor(opts?.variant);
  if (!s) return claimFailure("unknown-variant", "unknown-variant", unknownVariantMessage(opts.variant));
  return claimedStep(from, to, rule, evalRulesFor(opts), (t) => step(t, opts));
}

const q = (t: Term) => quote(print(t));

/** `explainStuck` of arithmetic, under the standard rules or a variant's. */
export function explainStuck(t: Term, opts: EvalOptions = {}): StuckExplanation<Term> {
  const s = stepperFor(opts?.variant);
  if (!s) return { kind: "unknown-variant", at: null, rules: [], message: unknownVariantMessage(opts.variant) };
  const v = tyarithVariant(opts?.variant);
  if (!v?.step) return arith.explainStuck(t);
  if (!wellFormed(t)) return arith.notStuck("not-a-term", "");
  const hook = v.step;
  // The variant is asked first about every term, as in the stepper: null means its change leaves this term with no rule.
  const host = { step: s, result: (d: arith.StepDeriv) => d.conclusion.to, node: (rule: string, from: Term, to: Term): arith.StepDeriv => ({ rule, conclusion: { from, to }, premises: [] }) };
  function blame(x: Term): Blame<Term> {
    if (hook(x, host) === null) return { at: x, rules: [v!.rule], why: `That is the effect of the changed rules. ${v!.description}` };
    return arith.blameArith(x, { blame, isValue, q }) ?? { at: x, rules: [], why: "No rule applies to it." };
  }
  return total(
    (): StuckExplanation<Term> => {
      if (isValue(t)) return arith.notStuck("value", q(t));
      const d = s(t);
      return d ? arith.notStuck("steps", q(t), d.rule) : stuckMessage(t, blame(t), q, termEq);
    },
    () => arith.notStuck("too-large", ""),
  );
}
