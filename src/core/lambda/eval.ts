// Call-by-value small-step evaluation for the untyped lambda calculus (textbook §5.3, Figure 5-3).
import { quote, stuckMessage, total, type Blame, type Classification, type Deriv, type StepHost, type StuckExplanation, type Tagged } from "../derivation";
import { notStuck } from "../arith/eval";
import { app, asLambda, depth, isValue, size, subst, termEq, wellFormed, type Term } from "./ast";
import { print } from "./syntax";

/** The evaluation judgment t → t'. */
export interface Step {
  from: Term;
  to: Term;
}
export type StepDeriv = Deriv<Step>;

/**
 * The step an application of any host calculus can take under call by value,
 * or null: it cannot step, or `t` is not an application at all.
 */
export function stepApp<T extends Tagged, D>(
  t: T,
  h: StepHost<T, D> & { isValue(t: T): boolean; app(fn: T, arg: T): T; subst(x: string, s: T, t: T): T },
): D | null {
  const a = asLambda(t);
  if (a.tag !== "app") return null;
  if (!h.isValue(a.fn)) {
    const p = h.step(a.fn);
    return p && h.node("E-App1", t, h.app(h.result(p), a.arg), p);
  }
  if (!h.isValue(a.arg)) {
    const p = h.step(a.arg);
    return p && h.node("E-App2", t, h.app(a.fn, h.result(p)), p);
  }
  const fn = asLambda(a.fn);
  if (fn.tag !== "abs") return null;
  return h.node("E-AppAbs", t, h.subst(fn.param, a.arg, fn.body));
}

const HOST = {
  step: raw,
  result: (d: StepDeriv) => d.conclusion.to,
  node: (rule: string, from: Term, to: Term, premise?: StepDeriv): StepDeriv => ({ rule, conclusion: { from, to }, premises: premise ? [premise] : [] }),
  isValue,
  app,
  subst,
};
function raw(t: Term): StepDeriv | null {
  return stepApp(t, HOST);
}

/**
 * The derivation of the one step t can take, or null if t is a normal form.
 * Never throws: also null for something that is not a complete term, and for
 * a term nested thousands deep, too deep to work on (neither the parser nor
 * `evaluate` ever produces one).
 */
export function step(t: Term): StepDeriv | null {
  if (!wellFormed(t)) return null;
  return total(
    () => raw(t),
    () => null,
  );
}

/**
 * A value, a term that can step, or a stuck term. Only terms with free
 * variables can be stuck in the pure calculus. Something that is not a
 * complete term counts as stuck; check with `wellFormed` first to tell.
 */
export function classify(t: Term): Classification {
  if (!wellFormed(t)) return "stuck";
  return isValue(t) ? "value" : step(t) ? "steps" : "stuck";
}

/**
 * Why a stuck variable or application of any host calculus cannot step, or
 * null if `t` is neither. `t` must be stuck. `h.lambda` is how the host writes
 * a function, as in "λx. …".
 */
export function blameApp<T extends Tagged>(t: T, h: { blame(t: T): Blame<T>; isValue(t: T): boolean; q(t: T): string; lambda: string }): Blame<T> | null {
  const a = asLambda(t);
  if (a.tag === "var")
    return {
      at: t,
      rules: [],
      why: `\`${a.name}\` is a variable that stands for nothing here: nothing around it says what it is. No rule lets a variable take a step by itself, and a variable is not a value.`,
    };
  if (a.tag !== "app") return null;
  // The left half is worked on first (E-App1), then the right half (E-App2).
  if (!h.isValue(a.fn)) return h.blame(a.fn);
  if (!h.isValue(a.arg)) return h.blame(a.arg);
  return {
    at: t,
    rules: ["E-App1", "E-App2", "E-AppAbs"],
    why: `E-App1 and E-App2 each need one half of the application to take a step, and both halves are values already. E-AppAbs needs the left half to be a function, written \`${h.lambda}\`. Here the left half is ${h.q(a.fn)}, which is not a function.`,
  };
}

const q = (t: Term) => quote(print(t));
function blame(t: Term): Blame<Term> {
  return blameApp(t, { blame, isValue, q, lambda: "λx. …" }) ?? { at: t, rules: [], why: "No rule applies to it." };
}

/**
 * Says in plain words why a stuck term is stuck: which part of it would have
 * to be worked on next and why no rule applies there. For a term that is not
 * stuck it says so (`kind` tells the cases apart). Never throws.
 */
export function explainStuck(t: Term): StuckExplanation<Term> {
  if (!wellFormed(t)) return notStuck("not-a-term", "");
  return total(
    (): StuckExplanation<Term> => {
      if (isValue(t)) return notStuck("value", q(t));
      const d = raw(t);
      return d ? notStuck("steps", q(t), d.rule) : stuckMessage(t, blame(t), q, termEq);
    },
    () => notStuck("too-large", ""),
  );
}

export interface Evaluation {
  steps: StepDeriv[];
  final: Term;
  /** Evaluation need not terminate here, so running out of fuel is an ordinary outcome. */
  outcome: "value" | "stuck" | "out-of-fuel" | "too-large";
}

/** Terms nested deeper than this are not evaluated further; every operation is safe at this depth. */
export const MAX_EVAL_DEPTH = 1000;

/**
 * Runs t for at most `fuel` steps. A step can double the size of a term, so
 * evaluation also stops ("too-large") once a term exceeds `maxSize` nodes or
 * is nested more than `maxDepth` levels deep.
 */
export function evaluate(t: Term, fuel = 1_000, maxSize = 20_000, maxDepth = MAX_EVAL_DEPTH): Evaluation {
  // Never throws: something that is not a complete term is reported as stuck at once.
  if (!wellFormed(t)) return { steps: [], final: t, outcome: "stuck" };
  return run(t, { step: raw, result: (d) => d.conclusion.to, isValue, size, depth }, fuel, maxSize, maxDepth);
}

/**
 * The evaluation loop, for any calculus whose evaluation may not terminate
 * quickly. S is whatever is being run: a term, or a term with a store. It
 * never throws: a state too deep to step is reported as "too-large".
 */
export function run<S, D>(
  s: S,
  h: { step(s: S): D | null; result(d: D): S; isValue(s: S): boolean; size(s: S): number; depth(s: S): number },
  fuel: number,
  maxSize: number,
  maxDepth: number = MAX_EVAL_DEPTH,
): { steps: D[]; final: S; outcome: Evaluation["outcome"] } {
  const steps: D[] = [];
  for (;;) {
    let d: D | null;
    try {
      d = h.step(s);
    } catch (e) {
      if (e instanceof RangeError) return { steps, final: s, outcome: "too-large" };
      throw e;
    }
    if (!d) return { steps, final: s, outcome: h.isValue(s) ? "value" : "stuck" };
    if (steps.length >= fuel) return { steps, final: s, outcome: "out-of-fuel" };
    steps.push(d);
    s = h.result(d);
    if (h.size(s) > maxSize || h.depth(s) > maxDepth) return { steps, final: s, outcome: "too-large" };
  }
}
