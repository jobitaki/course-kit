// "Break the rule" variants: a calculus with ONE rule deliberately changed so
// that a safety property fails. A student looks for a term that shows the
// failure. This file holds what every variant has in common; the changed
// rules themselves live with their calculus (tyarith/variants.ts,
// simple/variants.ts) and `variants.ts` gathers them and searches for
// violations.

/**
 * The two halves of type safety.
 * Progress: a closed term that has a type is a finished value or can take a step (it is never stuck).
 * Preservation: when a term that has a type takes a step, the result has the same type.
 */
export type Property = "progress" | "preservation";

/** The features of `simple` (see simple/features.ts). */
type Feature = import("./simple/features").Feature;

export interface VariantInfo {
  /** Stable id, e.g. "tyarith/succ-accepts-bool". Saved data may refer to it. */
  id: string;
  calculus: "tyarith" | "simple";
  /** The textbook chapter whose rules it changes. */
  chapter: 8 | 9 | 11 | 13;
  /** The features of `simple` an exercise on it should turn on (empty for tyarith). */
  features: readonly Feature[];
  /** The rule that is changed, added or removed. */
  rule: string;
  /** What happens to that rule: it "changes" (same name, new content), is new ("adds"), or is gone ("removes"). */
  change: "changes" | "adds" | "removes";
  /** What changed, in plain words for a beginner. */
  description: string;
  /** Which property the change breaks. */
  breaks: readonly Property[];
  /** One term that shows the failure, in source form. An answer key: do not show it before the student has tried. */
  counterexample: string;
}

/** Replaces the entry named `name` in a list of rules by `change(entry)`. */
export function patch<S extends { name: string }>(specs: readonly S[], name: string, change: (spec: S) => S): S[] {
  return specs.map((s) => (s.name === name ? change(s) : s));
}

/** The sentence for a variant id that names no rule change of the calculus asked. */
export const unknownVariantMessage = (id: unknown): string =>
  `There is no rule change with the id \`${typeof id === "string" ? (id.length > 60 ? `${id.slice(0, 60)}…` : id) : String(id)}\` for this language.`;

/** A table of rules without the one named. */
export function without<R>(table: Readonly<Record<string, R>>, name: string): Record<string, R> {
  const { [name]: _gone, ...rest } = table;
  return rest;
}
