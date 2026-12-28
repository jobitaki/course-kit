// What the calculi plug-in adds to the words a course is written in: the
// languages, the claims a test can confirm, rules and derivations in a lesson,
// and the kinds of exercise about terms, steps and types.
import type { Feature } from "../core/simple/features";
import type { Hints } from "../course/types";

/**
 * The language a lesson's rule, example or claim is in. `arith` and `lambda`
 * are chapters 3 and 5; `tyarith` is chapter 8; `simple` is chapters 9, 11 and
 * 13, with the features listed beside it (`features`, all of them when left out).
 */
export type Calculus = "arith" | "lambda" | "tyarith" | "simple";

/** Which language a claim is about. `features` is read only for `simple`. */
interface In {
  calculus: Calculus;
  /** `simple` only: the features of the language in use, e.g. `["bool", "nat"]` for chapter 9. */
  features?: readonly Feature[];
  /**
   * `simple` with references (chapter 13) only: the store the claim starts
   * from, in the store syntax (`l0 ↦ 0`; "" is the empty store). A claim that
   * gives `store` or `sigma` is about a running program, so `l0`, `l1` …
   * are read as locations in its terms.
   */
  store?: string;
  /** `simple` with references only: the store typing Σ of a typing claim, e.g. `l0:Nat` ("" is the empty one). */
  sigma?: string;
}

/**
 * A claim a lesson makes about a term, in a form a test can confirm against
 * the core. Terms are written in the calculus's own syntax.
 */
export type Check =
  /** `term` is well-formed. */
  | (In & { kind: "term"; term: string })
  /** `term` takes exactly one step to `to`; `rule` is the rule at the bottom of the derivation. */
  | (In & { kind: "step"; term: string; to: string; rule: string; /** Rule names from the bottom of the derivation to the top. */ chain?: string[]; /** With `store`: the store after the step. */ storeTo?: string })
  /** Running `term` ends at `result` with the given outcome, after `steps` steps when given. */
  | (In & { kind: "eval"; term: string; result: string; outcome: "value" | "stuck"; steps?: number; /** With `store`: the store the run ends with. */ storeResult?: string })
  /** `term` is a value, can take a step, or is stuck. */
  | (In & { kind: "classify"; term: string; is: "value" | "steps" | "stuck" })
  /** `a` and `b` are the same term (up to the names of bound variables). */
  | (In & { kind: "same"; a: string; b: string })
  /** `a` and `b` are different terms. */
  | (In & { kind: "differs"; a: string; b: string })
  /** The free variables of a lambda term. */
  | { kind: "free"; term: string; vars: string[] }
  /** [x ↦ s] t = result, in the lambda calculus. */
  | { kind: "subst"; x: string; s: string; t: string; result: string }
  /**
   * Typed calculi: `term` has the type `type` (in the context `ctx`, empty when
   * left out). `rule` is the rule at the bottom of the typing derivation and
   * `rules` every rule of it, bottom first, premises left to right.
   */
  | (In & { kind: "type"; term: string; ctx?: string; type: string; rule?: string; rules?: string[] })
  /** Typed calculi: `term` has no type (in `ctx`). `rule` is the rule that cannot be used, `at` the subterm where typing fails. */
  | (In & { kind: "untypable"; term: string; ctx?: string; rule?: string; at?: string })
  /** Two types written differently are the same type (`same: false`: they differ). */
  | (In & { kind: "types"; a: string; b: string; same: boolean })
  /**
   * References: the store `store` is (`ok: true`) or is not (`ok: false`) well
   * typed under the store typing `sigma`. With `readable`, also whether a store
   * typing can be read off the store alone (it cannot when cells refer to each
   * other in a circle).
   */
  | { kind: "store-typed"; calculus: "simple"; features?: readonly Feature[]; store: string; sigma: string; ok: boolean; readable?: boolean };

/** A picture of a derivation drawn from the core: the term's next step, or (with `judgment: "typing"`) its typing in `ctx`. */
export interface DerivationRef extends In {
  term: string;
  judgment?: "eval" | "typing";
  /** `simple` typing only: the context, e.g. `x:Bool`. With references, `store` is the store an evaluation step starts from and `sigma` the store typing of a typing derivation. */
  ctx?: string;
}

/**
 * The language an exercise is set in. `arith` and `lambda` are chapters 3 and
 * 5; `tyarith` is chapter 8; `simple` is chapters 9, 11 and 13 with the listed
 * features (all of them when left out). `variant` names a "break the rule"
 * variant of the core (see core/variants.ts).
 */
export type Lang =
  | { calculus: "arith" }
  | { calculus: "lambda" }
  | { calculus: "tyarith"; variant?: string }
  | { calculus: "simple"; features?: readonly Feature[]; variant?: string; /** Read `l0`, `l1` … as store locations. */ locations?: boolean };

/** One stage of a derivation family: a term, and how much of its derivation the student has to supply. */
export interface DerivationStage {
  /** The term whose next step (or whose type) the derivation is about. */
  term: string;
  /** `simple` only: the store the step starts from (evaluation), in the store syntax. */
  store?: string;
  /**
   * `simple` only: the context of a typing derivation, e.g. `x:Bool`. With
   * references it may go on with a bar and a store typing, as the left side of
   * a typing statement does: `∅ | l0:Nat`.
   */
  ctx?: string;
  /**
   * How many fading levels are blank. 0 is the fully worked derivation, which
   * the student only reads. 1 leaves out the rule name of the topmost step,
   * 2 also that step's conclusion, and each further level one more whole step,
   * working down towards the bottom line. "all" leaves only the bottom line.
   */
  blanks: number | "all";
  /** For the worked stage: a sentence for each step, bottom line first. Generated from the rule table when left out. */
  notes?: readonly string[];
  /** Generated from the known solution when left out. */
  hints?: Hints;
}

/** What a short answer has to be, checked by the core. */
export type ShortCheck =
  /** The answer is this term (up to the names of bound variables). `term` is an answer key: never shown before the student is right. */
  | { is: "term"; lang: Lang; term: string; /** Send back an answer that writes a number as a digit (the reader takes `2` as shorthand): the exercise is about writing the `succ`s. */ noNumerals?: boolean }
  /**
   * The answer is a function of truth values (the lambda calculus's tru and
   * fls) that behaves as `term` does: the core runs both on every combination
   * of inputs and compares what they pick. `inputs` names the parameters, for
   * messages. `term` is an answer key: never shown before the student is right.
   */
  | { is: "truth"; term: string; inputs: readonly string[] }
  /** The answer is [x ↦ s] t in the lambda calculus, worked out by the core. */
  | { is: "subst"; x: string; s: string; t: string }
  /** The answer is the list of free variables of a lambda term. */
  | { is: "free"; term: string };

declare module "../course/types" {
  interface Concepts {
    /** "Value": a term that counts as a finished answer. */
    "value": true;
    /** "Numeric value": `0` with `succ`s around it. */
    "numeric-value": true;
    /** "Normal form": a term that cannot take a step. */
    "normal-form": true;
    /** "Stuck": a normal form that is not a value. */
    "stuck": true;
    /** "Derivation": the stack of rule uses that justifies one step. */
    "derivation": true;
  }
  interface BlockKinds {
    /** A rule of the core's rule table for `calculus` (evaluation or typing). Its name, TeX and summary come from there. */
    rule: In & { id: string; kind: "rule"; rule: string };
  }
  interface ExampleExtras {
    checks?: Check[];
    /** Draw this derivation under the text. */
    derivation?: DerivationRef;
  }
  interface QuestionExtras {
    checks?: Check[];
  }
  interface ExerciseKinds {
    /** Build a derivation. A family of stages that starts fully worked and fades to a blank tree. */
    derivation: ExerciseBase & { kind: "derivation"; lang: Lang; judgment: "eval" | "typing"; prompt: string; stages: readonly DerivationStage[] };
    /** Step a term to the end, saying the next term and the bottom rule each time, and when it is a value or stuck. */
    step: ExerciseBase & { kind: "step"; lang: Lang; prompt?: string; term: string; store?: string; /** Pick the next term from a list, or type it. */ mode: "choice" | "free"; hints: Hints };
    /** Say of each term whether it is a value, can take a step, or is stuck. */
    classify: ExerciseBase & { kind: "classify"; lang: Lang; prompt?: string; items: readonly { term: string; store?: string }[]; hints: Hints };
    /** Give the term's type, or say that it has none. */
    type: ExerciseBase & { kind: "type"; lang: Lang; prompt?: string; term: string; ctx?: string; hints: Hints };
    /** A rule is changed: say which safety property breaks and give a term that shows it. */
    break: ExerciseBase & { kind: "break"; variant: string; prompt?: string; hints: Hints };
    /** A short answer that the core can check. */
    short: ExerciseBase & { kind: "short"; prompt: string; check: ShortCheck; hints: Hints };
  }
}
