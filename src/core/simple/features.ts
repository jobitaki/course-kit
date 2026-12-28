// `simple` is one language with switchable parts. Variables, functions and
// applications are always there; every other group of constructs is a feature
// that a caller turns on. A chapter 9 exercise turns on Booleans and numbers
// and nothing else, so its terms cannot use constructs from later chapters.
//
// Only the parsers look at the feature set: a word or symbol of a feature that
// is off is refused with a message naming the feature (and stays reserved: it
// never becomes a variable). The rule tables can be cut down to a feature set
// for display (`evalRules`, `typingRulesFor`). Everything else works on the
// whole language.
//
// Adding a feature: add its name here, its words and symbols to the tables at
// the top of syntax.ts, its constructs to ast.ts, its evaluation rules to
// eval.ts and its typing rules to typing.ts. Nothing existing has to change.

import type { RuleFeature } from "../derivation";

/** Every group of rules except "core" (variables, functions and applications, which are always there). */
export type Feature = Exclude<RuleFeature, "core">;

export const ALL_FEATURES: readonly Feature[] = ["bool", "nat", "unit", "seq", "ascribe", "let", "pair", "sum", "fix", "ref"];

/** How a message names each feature (a plural phrase: "… are not part of the language in use"). */
export const FEATURE_NAMES: Readonly<Record<Feature, string>> = {
  bool: "truth values (`true`, `false`, `if` and the type `Bool`)",
  nat: "numbers (`0`, `succ`, `pred`, `iszero` and the type `Nat`)",
  unit: "the value `unit` and its type `Unit`",
  seq: "sequences (`t1; t2`, which runs `t1` and then `t2`)",
  ascribe: "type ascriptions (`t as T`)",
  let: "`let` bindings (`let x = t1 in t2`)",
  pair: "pairs (`{t1, t2}`, `t.1`, `t.2` and the types `T1×T2`)",
  sum: "sums (`inl`, `inr`, `case` and the types `T1+T2`)",
  fix: "recursive definitions (`fix`)",
  ref: "references (`ref`, `!`, `:=` and the types `Ref T`)",
};

/**
 * Features that cannot be used without another one. Sequencing and assignment
 * both need `unit`: `t1; t2` asks `t1` to have type `Unit`, and `t1 := t2`
 * gives back `unit`.
 */
const NEEDS: Readonly<Partial<Record<Feature, readonly Feature[]>>> = { seq: ["unit"], ref: ["unit"] };

export interface LanguageOptions {
  /** The features that may be used. All of them when left out. A feature brings along the ones it needs (`ref` and `seq` bring `unit`). */
  features?: readonly Feature[];
  /**
   * Whether names such as `l0`, `l1` are read as store locations instead of
   * variables. A location is where a reference cell lives in the store. No
   * program a person writes mentions one; they only appear while a program
   * runs, so this is off unless a derivation about a running program is being
   * written.
   */
  locations?: boolean;
}

/** The features in force for some options: those listed and the ones they need. */
export function activeFeatures(opts: LanguageOptions = {}): ReadonlySet<Feature> {
  const on = new Set<Feature>(opts.features ?? ALL_FEATURES);
  for (const f of [...on]) for (const needed of NEEDS[f] ?? []) on.add(needed);
  return on;
}
