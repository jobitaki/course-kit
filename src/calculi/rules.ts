// The rules of the calculi as a lesson shows them, from the core's own tables. No React.
import { rules as arithRules } from "../core/arith";
import { rules as lambdaRules } from "../core/lambda";
import * as simple from "../core/simple";
import type { Feature } from "../core/simple/features";
import * as tyarith from "../core/tyarith";
import type { Section } from "../course/types";
import type { Calculus } from "./types";

export interface RuleInfo {
  name: string;
  /** Where the rule is in the book, e.g. "§3.5, Figure 3-1". */
  section: string;
  /** One plain sentence saying what the rule does. */
  summary: string;
  tex: string;
}

type Table = Record<string, RuleInfo>;
const UNTYPED: Record<"arith" | "lambda", Table> = { arith: arithRules, lambda: lambdaRules };

/** The rule tables of a language: its evaluation rules, then (typed languages) its typing rules. */
function tables(calculus: Calculus, features?: readonly Feature[]): Table[] {
  if (calculus === "arith" || calculus === "lambda") return [UNTYPED[calculus]];
  if (calculus === "tyarith") return [tyarith.evalRulesFor(), tyarith.typingRules];
  return [simple.evalRulesFor({ features }), simple.typingRulesFor({ features })];
}

/**
 * The core's entry for a rule: the single source of its name, TeX and summary.
 * `features` is for `simple`: the rule is shown as that language states it.
 */
export function ruleInfo(calculus: Calculus, rule: string, features?: readonly Feature[]): RuleInfo | null {
  for (const table of tables(calculus, features)) if (Object.hasOwn(table, rule)) return table[rule]!;
  return null;
}

/**
 * The language a section's prose is about: the one its first rule, picture or
 * checked claim names. Tests use it to check terms and steps quoted in prose.
 */
export function lessonLang(section: Section): { calculus: Calculus; features?: readonly Feature[] } | null {
  const pick = (x: { calculus: Calculus; features?: readonly Feature[] }) => (x.calculus === "simple" ? { calculus: x.calculus, features: x.features } : { calculus: x.calculus });
  for (const b of section.blocks) {
    if (b.kind === "rule") return pick(b);
    if (b.kind !== "example") continue;
    if (b.derivation) return pick(b.derivation);
    for (const c of b.checks ?? []) if ("calculus" in c) return pick(c);
  }
  for (const q of section.questions) for (const c of q.checks ?? []) if ("calculus" in c) return pick(c);
  return null;
}
