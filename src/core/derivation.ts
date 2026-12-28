// Derivation trees and the node-by-node checker shared by every calculus.
// A judgment J is whatever sits below the line: `t → t'` for evaluation,
// `Γ ⊢ t : T` for typing.

export interface Deriv<J> {
  rule: string;
  conclusion: J;
  premises: Deriv<J>[];
}

export interface Failure {
  /** Stable id of the condition that failed, e.g. "numeric-value". */
  condition: string;
  /** One sentence for the student, naming the terms involved. */
  message: string;
}

/**
 * One inference rule as something that can be checked. A rule's conditions are
 * split by WHEN they can fairly be checked (see `checkDerivation`):
 *
 * - `check`: conditions that only involve what the conclusion fixes. The shape
 *   of the conclusion, its side conditions, and that each premise is about the
 *   right thing (for evaluation: the premise starts from the right subterm and
 *   store; for typing: it is about the right subterm in the right context).
 * - `before`: a condition on premise `i` that depends on what EARLIER premises
 *   claim (in T-Let, the context of the second premise contains the type the
 *   first premise gives). Checked once those earlier premises are accepted.
 * - `after`: conditions that depend on what the premises claim (where a
 *   premise's step ends, which type a premise gives). Checked once every
 *   premise's own derivation is accepted, so the claims are known to be right.
 */
/**
 * The group of constructs a rule belongs to, so that a rule picker can show
 * the rules in groups. "core" is variables, functions and applications; the
 * others are the features of `simple` (see simple/features.ts).
 */
export type RuleFeature = "core" | "bool" | "nat" | "unit" | "seq" | "ascribe" | "let" | "pair" | "sum" | "fix" | "ref";

/**
 * What kind of rule it is. An evaluation rule is a "computation" rule (it
 * rewrites the term itself and has no step above its line) or a "congruence"
 * rule (a part of the term takes a step and the rest is kept). A typing rule
 * is an "axiom" (nothing above its line) or an "inference" rule.
 */
export type RuleKind = "computation" | "congruence" | "axiom" | "inference";

export interface Rule<J> {
  name: string;
  feature: RuleFeature;
  kind: RuleKind;
  /** Where the textbook states it, e.g. "§3.5, Figure 3-1". */
  section: string;
  /** One plain sentence saying what the rule does, for a reader new to the subject. */
  summary: string;
  /** KaTeX source for the rule. */
  tex: string;
  /** Number of premises that are themselves judgments of this relation. */
  premises: number;
  /**
   * For a rule with premises: the conditions that involve the conclusion and
   * nothing else (its shape, side conditions on it), first failure or null.
   * They are checked even while the premises are still blank, so a rule that
   * does not fit the term is reported at once. `check` need not repeat them.
   * A rule without premises needs no `fits`: its whole `check` is about the
   * conclusion.
   */
  fits?(conclusion: J): Failure | null;
  /** Returns the FIRST structural condition that fails, or null. It does not look inside the premises' own derivations. */
  check(conclusion: J, premises: J[]): Failure | null;
  before?(index: number, conclusion: J, premises: J[]): Failure | null;
  after?(conclusion: J, premises: J[]): Failure | null;
}

export type RuleSet<J> = Readonly<Record<string, Rule<J>>>;

export type Verdict =
  | { ok: true; nodes: number }
  | {
      ok: false;
      /** Child indexes from the root to the failing node; [] is the root. */
      path: number[];
      rule: string;
      condition: string;
      message: string;
    };

/** The words the checker uses for one node of a derivation and for filling it in. */
export interface DerivationWords {
  /** What one node is called, e.g. "step" for evaluation. Its plural adds an "s". */
  item: string;
  /** What to do about an unfinished conclusion. */
  fillIn: string;
}
const STEP_WORDS: DerivationWords = { item: "step", fillIn: "Write the term on each side of the arrow." };

/**
 * Validates a derivation node by node and stops at the first failing
 * condition. The order is chosen so that a mistake is reported where it was
 * made:
 *
 * 1. The node itself is complete and names a rule of the language.
 * 2. The rule fits the conclusion taken alone (`Rule.fits`; for a rule with
 *    no premises, its whole `Rule.check`). This comes before the premises are
 *    even counted, so a rule that is wrong for the term is reported as such
 *    while the premises are still blank or missing. Then: the node has the
 *    number of premises the rule needs, and each premise is about the right
 *    thing (`Rule.check`).
 * 3. The premises, left to right, each checked in full by these same steps
 *    (just before premise i, the rule's `before` condition for it, if any).
 * 4. The rule's conditions that rest on what the premises claim (`Rule.after`).
 *
 * So when a premise claims something false (a wrong type, a wrong result of a
 * step), the premise's own node fails in step 3 and is the one reported; the
 * node below it is only blamed in step 4, when its premises are all sound and
 * it still does not follow from them.
 *
 * A derivation that a student is still building may have empty slots, whatever
 * the types say. `complete` tells whether a conclusion is fully filled in with
 * well-formed parts; a node that is missing, has no rule, or has an unfinished
 * conclusion fails with the condition "incomplete" instead of throwing.
 * A derivation too large to check fails with "too-large". `words` adapts the
 * wording to the kind of judgment (evaluation steps by default). `problem`,
 * when given, is asked about every conclusion before anything else and may
 * report trouble of its own (a type too large to work with, a store that
 * lists a location twice). It must cope with unfinished conclusions.
 */
export function checkDerivation<J>(
  rules: RuleSet<J>,
  d: Deriv<J>,
  complete: (c: J) => boolean = () => true,
  words: DerivationWords = STEP_WORDS,
  problem?: (c: J) => Failure | null,
): Verdict {
  let nodes = 0;
  const tooLarge = fail("too-large", `This ${words.item} is too large to check here. Try it with a smaller term.`);
  /** Runs one of a rule's checks. The judgments are well formed by now, so a rule should never throw. */
  const run = (f: () => Failure | null | undefined): Failure | null => {
    try {
      return f() ?? null;
    } catch (e) {
      if (e instanceof RangeError) return tooLarge;
      // A judgment that slipped past `complete` with a part missing.
      if (e instanceof TypeError) return fail("incomplete", `This ${words.item} is not filled in properly yet. ${words.fillIn}`);
      return fail("internal-error", `The checker itself went wrong on this ${words.item}. That is a fault in this tool, not in your work.`);
    }
  };
  const visit = (n: Deriv<J> | null | undefined, path: number[]): Verdict | null => {
    nodes++;
    const ruleName = typeof n?.rule === "string" ? n.rule : "";
    const bad = (f: Failure): Verdict => ({ ok: false, path, rule: ruleName, ...f });
    if (!n || !ruleName) return bad(fail("incomplete", `This ${words.item} has no rule yet. Choose the rule that justifies it.`));
    if (n.conclusion != null && problem) {
      const f = run(() => problem(n.conclusion));
      if (f) return bad(f);
    }
    if (n.conclusion == null || !complete(n.conclusion))
      return bad(fail("incomplete", `This ${words.item} is not filled in yet. ${words.fillIn}`));
    const rule = Object.hasOwn(rules, ruleName) ? rules[ruleName] : undefined;
    if (!rule) return bad(fail("unknown-rule", `There is no rule named ${clip(ruleName, 40)} in this language.`));
    const premises = Array.from(Array.isArray(n.premises) ? n.premises : []);
    // What the conclusion alone decides comes first: a rule that does not fit the term is the mistake to report,
    // whatever is or is not written above the line yet.
    const alone = rule.premises === 0 ? () => rule.check(n.conclusion, []) : rule.fits ? () => rule.fits!(n.conclusion) : null;
    if (alone) {
      const f = run(alone);
      if (f) return bad(f);
    }
    if (premises.length !== rule.premises) {
      const message =
        rule.premises === 0
          ? `${rule.name} has nothing above its line: it can be used with no conditions. Remove the ${premises.length === 1 ? words.item : `${words.item}s`} above it.`
          : `${rule.name} needs ${rule.premises === 1 ? `one ${words.item}` : `${rule.premises} ${words.item}s`} above its line (its ${rule.premises === 1 ? "premise" : "premises"}), but this one has ${premises.length === 0 ? "none" : premises.length}.`;
      return bad(fail("premise-count", message));
    }
    // With a premise still unfinished, the rule cannot be checked yet; the unfinished premise is reported below.
    const ready = premises.every((p) => !!p && p.conclusion != null && complete(p.conclusion));
    const above = ready ? premises.map((p) => p.conclusion) : [];
    if (ready && rule.premises > 0) {
      const f = run(() => rule.check(n.conclusion, above));
      if (f) return bad(f);
    }
    for (let i = 0; i < premises.length; i++) {
      if (ready && rule.before) {
        const f = run(() => rule.before!(i, n.conclusion, above));
        if (f) return bad(f);
      }
      const v = visit(premises[i], [...path, i]);
      if (v) return v;
    }
    if (ready && rule.after) {
      const f = run(() => rule.after!(n.conclusion, above));
      if (f) return bad(f);
    }
    return null;
  };
  try {
    return visit(d, []) ?? { ok: true, nodes };
  } catch (e) {
    if (e instanceof RangeError) return { ok: false, path: [], rule: "", ...tooLarge };
    throw e;
  }
}

export const fail = (condition: string, message: string): Failure => ({ condition, message });

/** Shortens a long piece of text for a message by leaving out its middle. */
export function clip(text: string, max = 160): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 3) * 0.6);
  return `${text.slice(0, head)} … ${text.slice(text.length - (max - 3 - head))}`;
}

/** A term, type or the like as it appears inside a message: in backticks, shortened if very long. */
export const quote = (text: string): string => `\`${clip(text)}\``;

/**
 * Runs `f`, and gives `fallback` instead if the term is nested so deeply that
 * the work overflows the stack. Nothing a person can type gets near that (the
 * parser refuses terms nested more than a few hundred levels and evaluation
 * stops before a term grows that deep), but a term built by other code can.
 */
export function total<R>(f: () => R, fallback: () => R): R {
  try {
    return f();
  } catch (e) {
    if (e instanceof RangeError) return fallback();
    throw e;
  }
}

export const TOO_LARGE_TO_SHOW = "(a term too large to show)";

export type Classification = "value" | "steps" | "stuck";

/**
 * How the stepping logic of one group of constructs talks to the calculus that
 * hosts it. T is the host's term type and D its step derivation, so the same
 * logic serves a small calculus and a larger one that includes it. `node`
 * builds the derivation; a host whose judgment carries more than two terms
 * (a store) fills that in there.
 */
export interface StepHost<T, D> {
  step(t: T): D | null;
  /** The term a step derivation ends at. */
  result(d: D): T;
  node(rule: string, from: T, to: T, premise?: D): D;
}

/**
 * How a calculus writes an evaluation judgment in TeX. `same` is for a step
 * that cannot change the store (a rule with no premise); `any` is for a step
 * that may (a premise, and the conclusion drawn from it). Without a store the
 * two are alike.
 */
export interface StepTex {
  same(from: string, to: string): string;
  any(from: string, to: string): string;
}
const ARROW = String.raw`\;\longrightarrow\;`;
export const PLAIN_STEP_TEX: StepTex = { same: (a, b) => `${a} ${ARROW} ${b}`, any: (a, b) => `${a} ${ARROW} ${b}` };
export const STORE_STEP_TEX: StepTex = {
  same: (a, b) => String.raw`${a} \mid \mu ${ARROW} ${b} \mid \mu`,
  any: (a, b) => String.raw`${a} \mid \mu ${ARROW} ${b} \mid \mu'`,
};

/** A term of any calculus: constructs are told apart by `tag`. */
export interface Tagged {
  tag: string;
}

/**
 * What a printer shows where a part of a term is missing or is not a term: a
 * question mark. Printers first swap every such part for `HOLE` and then print
 * as usual, so a half-built term prints as far as it goes (`succ ?`).
 */
export const HOLE_TEXT = "?";
export const HOLE: Tagged = { tag: HOLE_TEXT };
export const isHole = (t: Tagged): boolean => t.tag === HOLE_TEXT;

// ---- A claimed step, checked without a whole derivation ---------------------

/**
 * What is wrong with a claim "this term steps to that term by this rule":
 * - "not-a-term": something given is not a complete term (or store);
 * - "unknown-variant": the rule change named does not exist for this calculus;
 * - "unknown-rule": no rule of that name in the language in use;
 * - "no-step": the term cannot take a step at all (it is a value or stuck);
 * - "wrong-rule": the term steps, but not by the rule named;
 * - "wrong-result": the rule is right, the result (term or store) is not.
 */
export type ClaimProblem = "not-a-term" | "unknown-variant" | "unknown-rule" | "no-step" | "wrong-rule" | "wrong-result";
export type ClaimVerdict =
  | { ok: true; rule: string }
  | {
      ok: false;
      problem: ClaimProblem;
      /** The id of the condition that failed, as in a derivation checker's verdict. */
      condition: string;
      /** One or two sentences for the student. */
      message: string;
    };

export const claimFailure = (problem: ClaimProblem, condition: string, message: string): ClaimVerdict => ({ ok: false, problem, condition, message });

/**
 * The shared logic of every calculus's `checkClaimedStep`. `actual` is the
 * derivation of the step the term really takes (null: none). `claimed` is the
 * judgment the student claims; `probe` is a judgment from the term to itself,
 * used to ask a rule with premises whether it fits the left side; `real` is
 * the true judgment, used to ask a rule without premises why it does not apply.
 */
export function checkClaim<J>(o: {
  rules: RuleSet<J>;
  rule: string;
  actual: Deriv<J> | null;
  claimed: J;
  probe: J;
  noStep: string;
  complete: (c: J) => boolean;
  problem?: (c: J) => Failure | null;
}): ClaimVerdict {
  const name = typeof o.rule === "string" ? o.rule : "";
  const rule = Object.hasOwn(o.rules, name) ? o.rules[name] : undefined;
  if (!rule)
    return claimFailure("unknown-rule", "unknown-rule", name ? `There is no rule named ${clip(name, 40)} in this language.` : "Choose the rule that justifies this step.");
  if (!o.actual) return claimFailure("no-step", "no-step", o.noStep);
  const real = o.actual;
  if (real.rule !== rule.name) {
    const f = total(
      () => (rule.premises === 0 ? rule.check(real.conclusion, []) : (rule.fits?.(o.probe) ?? null)),
      () => null,
    );
    if (f) return claimFailure("wrong-rule", f.condition, f.message);
    return claimFailure(
      "wrong-rule",
      "wrong-rule",
      rule.premises === 0
        ? `This step is not made by ${rule.name}. Look at the shape of the term again.`
        : `${rule.name} has the right shape for this term, but it needs a step above its line: the part it works on would have to take a step first, and here that part cannot. Another rule is the one that applies.`,
    );
  }
  const v = checkDerivation(o.rules, { rule: rule.name, conclusion: o.claimed, premises: real.premises }, o.complete, STEP_WORDS, o.problem);
  if (v.ok) return { ok: true, rule: rule.name };
  return claimFailure(v.condition === "incomplete" ? "not-a-term" : "wrong-result", v.condition, v.message);
}

// ---- Why a term is stuck ----------------------------------------------------

/** The part of a stuck term where evaluation cannot go on, the rules that were closest to applying, and why none does. */
export interface Blame<T> {
  at: T;
  rules: string[];
  why: string;
}

/** What `explainStuck` says about a term. `at` and `rules` are filled in for a stuck term. */
export interface StuckExplanation<T> {
  kind: "stuck" | "value" | "steps" | "not-a-term" | "unknown-variant" | "too-large";
  /** For a stuck term: the part of it (possibly the whole term) that has to be worked on next and cannot be. */
  at: T | null;
  /** For a stuck term: the rules for that part, none of which applies. For a term that steps: the rule it steps by. */
  rules: string[];
  /** Plain sentences for the student. */
  message: string;
}

/** Puts a `Blame` into words. `q` prints a term in backticks. */
export function stuckMessage<T>(t: T, b: Blame<T>, q: (t: T) => string, same: (a: T, b: T) => boolean): StuckExplanation<T> {
  const lead = same(t, b.at)
    ? `${q(t)} is stuck: it is not a finished answer, and no rule lets it take a step.`
    : `${q(t)} is stuck. The part that has to be worked on next is ${q(b.at)}, and no rule lets that part take a step.`;
  return { kind: "stuck", at: b.at, rules: b.rules, message: `${lead} ${b.why}` };
}
