// The evaluation rules of `simple` as checkable rule instances. The
// application rules come from the lambda calculus and the arithmetic rules
// from arithmetic, exactly as defined there; the rules of chapters 11 and 13
// are derived from the `EvalSpec`s that also drive the evaluator. Terms are
// compared up to renaming of bound variables, and stores likewise.
//
// The store. Rules written without a store in mind are given their store
// conditions here, once, by `withStore`: a rule with no premise must leave the
// store as it was, and a rule with a premise must start its premise from the
// same store and end where its premise ends. The three rules that really use
// the store (E-RefV, E-DerefLoc, E-Assign) say what they do to it themselves.
// When no reference is ever made every store is empty and none of this shows.
import { arithRules, noStepMessage } from "../arith/rules";
import {
  checkClaim,
  checkDerivation,
  claimFailure,
  fail,
  PLAIN_STEP_TEX,
  quote,
  STORE_STEP_TEX,
  total,
  type ClaimVerdict,
  type Failure,
  type Rule,
  type RuleSet,
  type StepTex,
  type Verdict,
} from "../derivation";
import { appRules } from "../lambda/rules";
import { isFailure } from "../typing";
import { unknownVariantMessage } from "../variant";
import { alphaEq, children, isValue, loc, locations, subst, wellFormed, withChildren, type Term } from "./ast";
import { isStore, repeatedLocation, storeEq, storeLookup, type Store } from "./context";
import { changedSpec, EVAL_SPECS, makeStep, step, storeResult, type EvalSpec, type Step, type StepDeriv } from "./eval";
import { activeFeatures, ALL_FEATURES, type Feature, type LanguageOptions } from "./features";
import { print, printStore, STORE_MEANING, type PrintOptions } from "./syntax";
import { isUnknownVariant, simpleVariant } from "./variants";

const q = (t: Term) => quote(print(t));
const qs = (s: Store | undefined) => quote(printStore(s ?? []));
const sameStore = (a: Store | undefined, b: Store | undefined) => storeEq(a ?? [], b ?? []);

/** Adds the store conditions to a rule that was written without a store in mind. */
function withStore(rule: Rule<Step>): Rule<Step> {
  if (rule.premises === 0)
    return {
      ...rule,
      check(c, ps) {
        const f = rule.check(c, ps);
        if (f || sameStore(c.storeFrom, c.storeTo)) return f;
        return fail(
          "store-unchanged",
          `${rule.name} does not touch the store, so the store must be the same on both sides of the arrow. Before the step it is ${qs(c.storeFrom)}; after it, ${qs(c.storeTo)}. ${STORE_MEANING}`,
        );
      },
    };
  return {
    ...rule,
    check(c, ps) {
      const f = rule.check(c, ps);
      const p = ps[0]!;
      if (f || sameStore(p.storeFrom, c.storeFrom)) return f;
      return fail(
        "premise-store-from",
        `The step above the line must start with the same store as the step below it, which is ${qs(c.storeFrom)}. It starts with ${qs(p.storeFrom)}. ${STORE_MEANING}`,
      );
    },
    after(c, ps) {
      const f = rule.after?.(c, ps) ?? null;
      const p = ps[0]!;
      if (f || sameStore(p.storeTo, c.storeTo)) return f;
      return fail(
        "premise-store-to",
        `The step above the line ends with the store ${qs(p.storeTo)}, so the step below the line must end with the same store. It ends with ${qs(c.storeTo)}. ${STORE_MEANING}`,
      );
    },
  };
}

/** The checkable rule for one `EvalSpec`. The store conditions of a rule that leaves the store alone are added by `withStore`. */
function specRule(spec: EvalSpec, tex: StepTex): Rule<Step> {
  const shape = (got: Term) =>
    fail("conclusion-shape", `${spec.name} only applies to a term that looks like \`${spec.form}\`. The term on the left is ${q(got)}.`);
  const common = { name: spec.name, feature: spec.feature, section: spec.section, summary: spec.summary, tex: spec.tex(tex) };
  if (spec.kind === "axiom") {
    const rule: Rule<Step> = {
      ...common,
      kind: "computation",
      premises: 0,
      check(c) {
        const before = c.storeFrom ?? [];
        const r = spec.reduce(c.from, before);
        if (!r) return shape(c.from);
        if (isFailure(r)) return r;
        if (spec.accepts) return spec.accepts(c.from, before, c.to, c.storeTo ?? []);
        if (!alphaEq(c.to, r.to)) return fail("result", `After this step the right side should be ${spec.result === q(r.to) ? spec.result : `${spec.result}, which is ${q(r.to)}`}. It is ${q(c.to)}.`);
        return !r.store || sameStore(c.storeTo, r.store) ? null : storeResult(r.store, c.storeTo ?? []);
      },
    };
    return spec.changesStore ? rule : withStore(rule);
  }
  const focus = (c: Step): { sub: Term; put(sub: Term): Term } | Failure => spec.focus(c.from) ?? shape(c.from);
  return withStore({
    ...common,
    kind: "congruence",
    premises: 1,
    // Whether the left side has the rule's shape and meets its side condition: the conclusion alone decides that.
    fits(c) {
      const f = focus(c);
      return isFailure(f) ? f : null;
    },
    check(c, [p]) {
      const f = focus(c);
      if (isFailure(f)) return f;
      return alphaEq(p!.from, f.sub)
        ? null
        : fail("premise-from", `The step above the line must start from ${spec.part}, which is ${q(f.sub)}. It starts from ${q(p!.from)}.`);
    },
    after(c, [p]) {
      const f = focus(c);
      if (isFailure(f)) return f;
      const want = f.put(p!.to);
      return alphaEq(c.to, want)
        ? null
        : fail(
            "premise-to",
            `The step above the line ends at ${q(p!.to)}, so the right side below the line must be the left side with ${spec.part} replaced by that: ${q(want)}. It is ${q(c.to)}.`,
          );
    },
  });
}

/** The sentence that says what the values are, for the features in use. */
export function valuesSentence(on: ReadonlySet<Feature>): string {
  const kinds = [
    on.has("bool") ? "`true`, `false`" : "",
    on.has("nat") ? "numbers such as `0` and `succ 0`" : "",
    "functions, written `λx:T. …`",
    on.has("unit") ? "`unit`" : "",
    on.has("pair") ? "pairs of values such as `{v1, v2}`" : "",
    on.has("sum") ? "values tagged with `inl` or `inr`" : "",
    on.has("ref") ? "store locations such as `l0`" : "",
  ].filter(Boolean);
  const list = kinds.length === 1 ? kinds[0]! : `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1)}`;
  return `The finished answers (values) of this language are ${list}.`;
}

const ARITH_FEATURE = (name: string): Feature => (name.startsWith("E-If") ? "bool" : "nat");

function build(on: ReadonlySet<Feature>, variant: string | undefined): RuleSet<Step> {
  // Rules are shown with a store exactly when the language in use has references.
  const tex = on.has("ref") ? STORE_STEP_TEX : PLAIN_STEP_TEX;
  const host = { view: (j: Step) => ({ from: j.from, to: j.to }), eq: alphaEq, print: (t: Term) => print(t), tex };
  const apps = appRules<Term, Step>({
    ...host,
    isValue,
    subst,
    section: "§9.2, Figure 9-1",
    values: valuesSentence(on),
    lambda: { text: "λx:T11.", tex: String.raw`\lambda x{:}T_{11}.` },
    app2Summary: "Once the left half of an application is a finished answer (a value), the argument is worked on.",
  });
  const arith = arithRules<Term, Step>(host);
  const out: Record<string, Rule<Step>> = {};
  for (const r of Object.values(apps)) out[r.name] = withStore(r);
  for (const r of Object.values(arith)) if (on.has(ARITH_FEATURE(r.name))) out[r.name] = withStore(r);
  for (const s of EVAL_SPECS) if (on.has(s.feature)) out[s.name] = specRule(s, tex);
  // A variant changes one rule (shown and checked as changed) or takes one away (absent from the table).
  const v = simpleVariant(variant);
  const changed = changedSpec(v);
  if (changed && Object.hasOwn(out, changed.name)) out[changed.name] = specRule(changed, tex);
  if (v?.change === "removes") delete out[v.rule];
  return out;
}

export interface EvalRuleOptions extends LanguageOptions {
  /** The id of a "break the rule" variant: its changed evaluation rule replaces the usual one, a removed rule is absent. */
  variant?: string;
}

const built = new Map<string, RuleSet<Step>>();
/**
 * The evaluation rules of the language with the given features (all of them
 * when left out), as a variant changes them if one is named. The rules' TeX
 * shows a store exactly when references are among the features. An id that
 * names no variant of this calculus gives an empty table.
 */
export function evalRulesFor(opts: EvalRuleOptions = {}): RuleSet<Step> {
  if (isUnknownVariant(opts?.variant)) return {};
  const on = activeFeatures(opts ?? {});
  const variant = simpleVariant(opts?.variant)?.id;
  const key = `${ALL_FEATURES.filter((f) => on.has(f)).join(",")}/${variant ?? ""}`;
  let table = built.get(key);
  if (!table) built.set(key, (table = build(on, variant)));
  return table;
}
/** The standard evaluation rules of the language with the given features. The same as `evalRulesFor` without a variant. */
export const evalRules = (opts: LanguageOptions = {}): RuleSet<Step> => evalRulesFor({ features: opts?.features });

/** Every evaluation rule of the whole language. */
export const rules: RuleSet<Step> = evalRules();

const complete = (c: Step) =>
  wellFormed(c.from) && wellFormed(c.to) && (c.storeFrom === undefined || isStore(c.storeFrom)) && (c.storeTo === undefined || isStore(c.storeTo));

/** Trouble with a judgment that deserves its own message: a store that lists a location twice. */
const repeats = (twice: string | null): Failure | null =>
  twice ? fail("store-repeats-location", `A store lists each location once, and this one lists \`${twice}\` twice. ${STORE_MEANING}`) : null;
const problem = (c: Step): Failure | null => repeats(repeatedLocation(c?.storeFrom) ?? repeatedLocation(c?.storeTo));

const unknownVariant = (id: unknown): Verdict => ({ ok: false, path: [], rule: "", condition: "unknown-variant", message: unknownVariantMessage(id) });

/**
 * Checks a derivation of one evaluation step. With `features`, only the rules
 * of those features exist (and the messages list only their values). With
 * `variant`, the derivation is checked against that variant's rules, as
 * `step` builds it under the same variant.
 */
export function checkStep(d: StepDeriv, opts: EvalRuleOptions = {}): Verdict {
  if (isUnknownVariant(opts?.variant)) return unknownVariant(opts.variant);
  return checkDerivation(evalRulesFor(opts), d, complete, undefined, problem);
}

/** `t` with the location `a` renamed to `b`. */
const renameLoc = (t: Term, a: string, b: string): Term =>
  t.tag === "loc"
    ? t.name === a
      ? loc(b)
      : t
    : withChildren(
        t,
        children(t).map((k) => renameLoc(k, a, b)),
      );

/** A step derivation that makes a new cell named `a`, with the cell named `b` instead, all the way up. */
function renameNewCell(d: StepDeriv, a: string, b: string): StepDeriv {
  const c = d.conclusion;
  const storeTo = (c.storeTo ?? []).map((cell) => (cell.loc === a ? { ...cell, loc: b } : cell));
  return { rule: d.rule, conclusion: makeStep(c.from, renameLoc(c.to, a, b), c.storeFrom ?? [], storeTo), premises: d.premises.map((p) => renameNewCell(p, a, b)) };
}

export interface ClaimOptions extends EvalRuleOptions {
  /** The store the step starts from. Empty when left out. */
  store?: Store;
  /** The store claimed after the step. When left out the store is not checked, only the term. */
  storeTo?: Store;
}

/**
 * Checks a claim "`from` (with the store `opts.store`) steps to `to` (with
 * the store `opts.storeTo`) by the rule named `rule`" without a whole
 * derivation: `rule` is the rule at the bottom of the derivation.
 *
 * Terms and stores are compared up to the names of bound variables. When the
 * step makes a new reference cell (E-RefV somewhere in its derivation), any
 * location that is not yet in the store is accepted as its name, not only the
 * one the evaluator would pick.
 *
 * The verdict is ok, or the first problem: the rule is not the right one
 * ("wrong-rule"), or the rule is right and the result is not
 * ("wrong-result"). See `ClaimProblem` for the other cases. Never throws.
 */
export function checkClaimedStep(from: Term, to: Term, rule: string, opts: ClaimOptions = {}): ClaimVerdict {
  if (isUnknownVariant(opts?.variant)) return claimFailure("unknown-variant", "unknown-variant", unknownVariantMessage(opts.variant));
  const storeFrom = opts?.store ?? [];
  const claimedStore = opts?.storeTo;
  const twice = repeats(repeatedLocation(storeFrom) ?? repeatedLocation(claimedStore));
  if (twice) return claimFailure("not-a-term", twice.condition, twice.message);
  if (!wellFormed(from) || !wellFormed(to) || !isStore(storeFrom) || (claimedStore !== undefined && !isStore(claimedStore)))
    return claimFailure("not-a-term", "incomplete", "Write the term on each side of the arrow first.");
  return total(
    (): ClaimVerdict => {
      let actual = step(from, { store: storeFrom, variant: opts.variant });
      if (actual) {
        // The new cell of an E-RefV step may be given any unused name: use the name the claim uses.
        let leaf = actual;
        while (leaf.premises[0]) leaf = leaf.premises[0];
        const made = leaf.rule === "E-RefV" && leaf.conclusion.to.tag === "loc" ? leaf.conclusion.to.name : null;
        if (made) {
          const unused = (name: string) => storeLookup(storeFrom, name) === null;
          const used = locations(from);
          const candidates = claimedStore ? claimedStore.map((c) => c.loc).filter(unused) : [...locations(to)].filter((l) => unused(l) && !used.has(l));
          if (candidates.length === 1 && candidates[0] !== made) actual = renameNewCell(actual, made, candidates[0]!);
        }
      }
      const real = actual?.conclusion;
      return checkClaim({
        rules: evalRulesFor(opts),
        rule,
        actual,
        claimed: makeStep(from, to, storeFrom, claimedStore ?? real?.storeTo ?? storeFrom),
        probe: makeStep(from, from, storeFrom, storeFrom),
        noStep: noStepMessage(isValue(from), quote(print(from))),
        complete,
        problem,
      });
    },
    () => claimFailure("wrong-result", "too-large", "This step is too large to check here. Try it with a smaller term."),
  );
}

/**
 * Prints an evaluation judgment: `t ⟶ t'`, or `t | μ ⟶ t' | μ'` when a store
 * holds something or `stores` asks for the stores to be shown regardless.
 * Never throws: a missing part prints as `?`.
 */
export function printStep(j: Step, opts: PrintOptions & { stores?: boolean } = {}): string {
  const arrow = opts?.ascii ? "-->" : "⟶";
  const has = (s: unknown) => (Array.isArray(s) ? s.length > 0 : s != null);
  const show = !!opts?.stores || has(j?.storeFrom) || has(j?.storeTo);
  const side = (t: Term, s: Store | undefined) => (show ? `${print(t, opts)} | ${printStore(s ?? [], opts)}` : print(t, opts));
  return `${side(j?.from, j?.storeFrom)} ${arrow} ${side(j?.to, j?.storeTo)}`;
}
