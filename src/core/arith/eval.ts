// Small-step evaluation for arithmetic expressions (textbook §3.5, Figures 3-1 and 3-2).
// The evaluator returns the whole derivation of each step, not just the result.
import { quote, stuckMessage, total, type Blame, type Classification, type Deriv, type StepHost, type StuckExplanation, type Tagged } from "../derivation";
import { asArith, isNumeric, isValue, termEq, up, wellFormed, type ArithNode, type Term } from "./ast";
import { print } from "./syntax";

/** The evaluation judgment t → t'. */
export interface Step {
  from: Term;
  to: Term;
}
export type StepDeriv = Deriv<Step>;

/**
 * The step an arithmetic construct of any host calculus can take, or null: it
 * is a normal form, or `t` is not an arithmetic construct at all.
 */
export function stepArith<T extends Tagged, D>(t: T, h: StepHost<T, D>): D | null {
  const a = asArith(t);
  /** Steps the subterm `sub` and rebuilds around the result. */
  const inside = (rule: string, sub: T, rebuild: (to: T) => ArithNode<T>): D | null => {
    const p = h.step(sub);
    return p && h.node(rule, t, up(rebuild(h.result(p))), p);
  };
  switch (a.tag) {
    case "if": {
      const guard = asArith(a.guard);
      if (guard.tag === "true") return h.node("E-IfTrue", t, a.thn);
      if (guard.tag === "false") return h.node("E-IfFalse", t, a.els);
      return inside("E-If", a.guard, (g) => ({ tag: "if", guard: g, thn: a.thn, els: a.els }));
    }
    case "succ":
      return inside("E-Succ", a.t, (x) => ({ tag: "succ", t: x }));
    case "pred": {
      const x = asArith(a.t);
      if (x.tag === "zero") return h.node("E-PredZero", t, up<T>({ tag: "zero" }));
      if (x.tag === "succ" && isNumeric(x.t)) return h.node("E-PredSucc", t, x.t);
      return inside("E-Pred", a.t, (y) => ({ tag: "pred", t: y }));
    }
    case "iszero": {
      const x = asArith(a.t);
      if (x.tag === "zero") return h.node("E-IszeroZero", t, up<T>({ tag: "true" }));
      if (x.tag === "succ" && isNumeric(x.t)) return h.node("E-IszeroSucc", t, up<T>({ tag: "false" }));
      return inside("E-IsZero", a.t, (y) => ({ tag: "iszero", t: y }));
    }
    default:
      return null;
  }
}

/**
 * A change to the stepping rules, used by the "break the rule" exercises: it
 * is asked first about every term and answers with a step, with null ("this
 * term cannot step"), or with undefined to leave the term to the usual rules.
 * It is written for any host, like `stepArith`.
 */
export type ArithStepHook = <T extends Tagged, D>(t: T, h: StepHost<T, D>) => D | null | undefined;

/** The one-step function of the arithmetic language, with an optional change to its rules. */
export function stepper(hook?: ArithStepHook): (t: Term) => StepDeriv | null {
  const host: StepHost<Term, StepDeriv> = {
    step: go,
    result: (d) => d.conclusion.to,
    node: (rule, from, to, premise) => ({ rule, conclusion: { from, to }, premises: premise ? [premise] : [] }),
  };
  function go(t: Term): StepDeriv | null {
    const changed = hook?.(t, host);
    return changed !== undefined ? changed : stepArith(t, host);
  }
  return go;
}
const plain = stepper();

/**
 * The derivation of the one step t can take, or null if t is a normal form.
 * Never throws: also null for something that is not a complete term, and for
 * a term nested thousands deep, too deep to work on (the parser never
 * produces one).
 */
export function step(t: Term): StepDeriv | null {
  if (!wellFormed(t)) return null;
  return total(
    () => plain(t),
    () => null,
  );
}

/**
 * A value, a term that can step, or a stuck term (a normal form that is not a
 * value). Something that is not a complete term counts as stuck; check with
 * `wellFormed` first to tell the two apart.
 */
export function classify(t: Term): Classification {
  if (!wellFormed(t)) return "stuck";
  return isValue(t) ? "value" : step(t) ? "steps" : "stuck";
}

/**
 * Why a stuck arithmetic construct of any host calculus cannot step, or null
 * if `t` is not an arithmetic construct. `t` must be stuck. `h.blame` explains
 * a stuck subterm, `h.q` prints a term in backticks.
 */
export function blameArith<T extends Tagged>(t: T, h: { blame(t: T): Blame<T>; isValue(t: T): boolean; q(t: T): string }): Blame<T> | null {
  const a = asArith(t);
  switch (a.tag) {
    case "if": {
      // The test is worked on first (E-If); if it is not finished, the trouble is inside it.
      if (!h.isValue(a.guard)) return h.blame(a.guard);
      return {
        at: t,
        rules: ["E-IfTrue", "E-IfFalse", "E-If"],
        why: `E-IfTrue needs the test to be \`true\` and E-IfFalse needs it to be \`false\`. E-If needs the test to take a step. Here the test is ${h.q(a.guard)}: it is a value, so it cannot step, and it is neither \`true\` nor \`false\`.`,
      };
    }
    case "succ":
      if (!h.isValue(a.t)) return h.blame(a.t);
      return {
        at: t,
        rules: ["E-Succ"],
        why: `E-Succ is the only rule for \`succ\`, and it needs the part inside to take a step. ${h.q(a.t)} is a value, so it cannot step. And only a number may sit inside \`succ\` in a finished answer, which ${h.q(a.t)} is not.`,
      };
    case "pred":
    case "iszero": {
      if (!h.isValue(a.t)) return h.blame(a.t);
      const [zero, more, inside] = a.tag === "pred" ? ["E-PredZero", "E-PredSucc", "E-Pred"] : ["E-IszeroZero", "E-IszeroSucc", "E-IsZero"];
      return {
        at: t,
        rules: [zero!, more!, inside!],
        why: `${zero} needs \`0\` inside the \`${a.tag}\`, and ${more} needs \`succ\` of a number there. ${inside} needs the part inside to take a step. Here the part inside is ${h.q(a.t)}: it is a value, so it cannot step, and it is not a number.`,
      };
    }
    default:
      return null;
  }
}

const q = (t: Term) => quote(print(t));
function blame(t: Term): Blame<Term> {
  return blameArith(t, { blame, isValue, q }) ?? { at: t, rules: [], why: "No rule applies to it." };
}

/** The standard answers of `explainStuck` for anything that is not stuck. `stepRule` is the rule a stepping term steps by. */
export function notStuck<T>(kind: "value" | "steps" | "not-a-term" | "too-large", shown: string, stepRule = ""): StuckExplanation<T> {
  const message =
    kind === "value"
      ? `${shown} is a value: a finished answer. It needs no step, so it is not stuck.`
      : kind === "steps"
        ? `${shown} is not stuck: it can take a step, by the rule ${stepRule}.`
        : kind === "not-a-term"
          ? "This is not a complete term yet, so there is nothing to explain."
          : "This term is too large to explain here. Try a smaller one.";
  return { kind, at: null, rules: kind === "steps" ? [stepRule] : [], message };
}

/**
 * Says in plain words why a stuck term is stuck: which part of it would have
 * to be worked on next, which rules are for that part, and what each of them
 * needs that is not there. For a term that is not stuck it says so (`kind`
 * tells the cases apart). Never throws.
 */
export function explainStuck(t: Term): StuckExplanation<Term> {
  if (!wellFormed(t)) return notStuck("not-a-term", "");
  return total(
    (): StuckExplanation<Term> => {
      if (isValue(t)) return notStuck("value", q(t));
      const d = plain(t);
      return d ? notStuck("steps", q(t), d.rule) : stuckMessage(t, blame(t), q, termEq);
    },
    () => notStuck("too-large", ""),
  );
}

export interface Evaluation {
  /** One derivation per step taken, in order. */
  steps: StepDeriv[];
  final: Term;
  /** "too-large" only for a term nested too deeply to work on. */
  outcome: "value" | "stuck" | "out-of-fuel" | "too-large";
}

/**
 * Runs t until it is a value or stuck, for at most `fuel` steps. Never throws.
 * Something that is not a complete term is reported as stuck at once.
 */
export function evaluate(t: Term, fuel = 10_000, stepOnce: (t: Term) => StepDeriv | null = plain): Evaluation {
  const steps: StepDeriv[] = [];
  if (!wellFormed(t)) return { steps, final: t, outcome: "stuck" };
  for (;;) {
    let d: StepDeriv | null;
    try {
      d = stepOnce(t);
    } catch (e) {
      if (e instanceof RangeError) return { steps, final: t, outcome: "too-large" };
      throw e;
    }
    if (!d) return { steps, final: t, outcome: isValue(t) ? "value" : "stuck" };
    if (steps.length >= fuel) return { steps, final: t, outcome: "out-of-fuel" };
    steps.push(d);
    t = d.conclusion.to;
  }
}
