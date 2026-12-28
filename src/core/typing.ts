// Typing rules, written once and used twice: to check one node of a typing
// derivation a student has built, and to build the derivation for a term
// (typeOf). Both come from the same `TypingSpec`, so they cannot disagree.
//
// In every calculus here the typing rules are syntax directed: the shape of
// the term picks the rule, and the rule says which subterms must be given a
// type first (its premises) and what type the whole term then gets.
import type { Deriv, DerivationWords, Failure, Rule, RuleFeature, RuleSet } from "./derivation";
import { fail, quote, total } from "./derivation";

/**
 * One premise a rule asks for: give `term` a type, with the variables of a
 * context in scope. Usually the context is known from the conclusion alone
 * (`ctx`). In a few rules it depends on the type an EARLIER premise gives:
 * in `let x=t1 in t2` the body t2 is typed with `x:T1` in scope, where T1 is
 * whatever type t1 turned out to have. Such a premise gives `ctxFrom`, which
 * may also fail when an earlier type has the wrong shape for the rule.
 */
export type Wanted<T, Ty, C> = {
  term: T;
  /** What this subterm is, for messages: "the test of the conditional". */
  what: string;
} & (
  | {
      ctx: C;
      /**
       * How the context comes from the conclusion's, when it is not simply the
       * same one. A function, so that the words (which may print a large type)
       * are only made when a message needs them.
       */
      ctxNote?: () => string;
      ctxFrom?: undefined;
    }
  | { ctx?: undefined; ctxFrom(earlier: Ty[]): { ctx: C; ctxNote: () => string } | Failure }
);

/**
 * A typing rule. T is the term type, Ty the type of types, and C the context:
 * the list of variables in scope with their types (null in a calculus with no
 * variables).
 */
export interface TypingSpec<T, Ty, C> {
  name: string;
  /** The group of constructs the rule belongs to. */
  feature: RuleFeature;
  section: string;
  summary: string;
  tex: string;
  /** How many premises the rule has. */
  arity: number;
  /** The shape of term the rule is for, as the student would write it. */
  form: string;
  /** The premises the rule needs for this term, or null if the term has the wrong shape. */
  premises(term: T, ctx: C): Wanted<T, Ty, C>[] | null;
  /**
   * The type of the whole term given the types of the premises' terms, or the
   * first condition those types fail. Only called when `premises` is not null.
   */
  result(term: T, ctx: C, types: Ty[]): Ty | Failure;
  /** Something to add when a derivation states a different type than `result` gives. */
  note?(term: T, ctx: C): string;
}

/** A typing judgment as the shared code sees it. */
export interface TypingView<T, Ty, C> {
  ctx: C;
  term: T;
  type: Ty;
}

export interface TypingHost<T, Ty, C, J> {
  view(j: J): TypingView<T, Ty, C>;
  make(ctx: C, term: T, type: Ty): J;
  termEq(a: T, b: T): boolean;
  typeEq(a: Ty, b: Ty): boolean;
  /** Whether two contexts count as the same. */
  ctxEq(a: C, b: C): boolean;
  printTerm(t: T): string;
  printType(t: Ty): string;
  printCtx(c: C): string;
  /** A short reminder of what a context is, added to messages about one. */
  ctxMeaning: string;
  /** The failure for a premise whose context is not the wanted one. Left out, a general message is used. */
  mismatch?(which: string, note: string, want: C, got: C): Failure;
  /**
   * Whether a type is too large to work with. `typeOf` then stops with the
   * condition "too-large" instead of building ever larger types (a term can
   * double the size of its type at every `let`).
   */
  typeTooLarge?(t: Ty): boolean;
}

export const isFailure = (r: object): r is Failure => "condition" in r && "message" in r;
const ORDINAL = ["first", "second", "third", "fourth"];

/** The checkable form of a typing rule. Its conditions are split as `Rule` describes. */
export function typingRule<T, Ty extends object, C, J>(spec: TypingSpec<T, Ty, C>, h: TypingHost<T, Ty, C, J>): Rule<J> {
  const q = (t: T) => quote(h.printTerm(t));
  const which = (i: number, n: number) => (n === 1 ? "The statement above the line" : `The ${ORDINAL[i] ?? "next"} statement above the line`);
  const sameCtx = (i: number, n: number, want: C, note: (() => string) | undefined, got: C): Failure | null => {
    if (h.ctxEq(got, want)) return null;
    const how = note?.() ?? "the same context as the statement below the line";
    return (
      h.mismatch?.(which(i, n), how, want, got) ??
      fail("premise-context", `${which(i, n)} must use ${how}: ${quote(h.printCtx(want))}. It uses ${quote(h.printCtx(got))}. ${h.ctxMeaning}`)
    );
  };
  const shape = (term: T) => fail("conclusion-shape", `${spec.name} only gives a type to a term that looks like \`${spec.form}\`. The term below the line is ${q(term)}.`);
  return {
    name: spec.name,
    feature: spec.feature,
    kind: spec.arity === 0 ? "axiom" : "inference",
    section: spec.section,
    summary: spec.summary,
    tex: spec.tex,
    premises: spec.arity,
    fits(conclusion) {
      const c = h.view(conclusion);
      return spec.premises(c.term, c.ctx) ? null : shape(c.term);
    },
    check(conclusion, premises) {
      const c = h.view(conclusion);
      const wanted = spec.premises(c.term, c.ctx);
      if (!wanted || wanted.length !== premises.length) return shape(c.term);
      const above = premises.map(h.view);
      for (const [i, w] of wanted.entries()) {
        const p = above[i]!;
        if (!h.termEq(p.term, w.term))
          return fail("premise-term", `${which(i, wanted.length)} must give a type to ${w.what}, which is ${q(w.term)}. It is about ${q(p.term)}.`);
      }
      for (const [i, w] of wanted.entries()) {
        const f = w.ctxFrom ? null : sameCtx(i, wanted.length, w.ctx, w.ctxNote, above[i]!.ctx);
        if (f) return f;
      }
      return null;
    },
    before(i, conclusion, premises) {
      const c = h.view(conclusion);
      const w = spec.premises(c.term, c.ctx)?.[i];
      if (!w?.ctxFrom) return null;
      const above = premises.map(h.view);
      const r = w.ctxFrom(above.slice(0, i).map((p) => p.type));
      if (isFailure(r)) return r;
      return sameCtx(i, premises.length, r.ctx, r.ctxNote, above[i]!.ctx);
    },
    after(conclusion, premises) {
      const c = h.view(conclusion);
      const r = spec.result(c.term, c.ctx, premises.map((p) => h.view(p).type));
      if (isFailure(r)) return r;
      if (!h.typeEq(c.type, r)) {
        const note = spec.note?.(c.term, c.ctx);
        return fail(
          "result-type",
          `${spec.name} gives ${q(c.term)} the type ${quote(h.printType(r))}${premises.length ? ", going by the types above the line" : ""}. The statement below the line says ${quote(h.printType(c.type))}.${note ? ` ${note}` : ""}`,
        );
      }
      return null;
    },
  };
}

export type TypeResult<T, Ty, C, J> =
  | { ok: true; type: Ty; deriv: Deriv<J> }
  | {
      ok: false;
      /** The subterm at which typing failed, and the context it was in. */
      term: T;
      ctx: C;
      /** The rule that could not be used, and which of its conditions failed. */
      rule: string;
      condition: string;
      message: string;
      /** Child indexes from the root of the would-be derivation to the failing node. */
      path: number[];
    };

/**
 * Builds the typing derivation of a term bottom-up, or reports the first place
 * (premises left to right, innermost first) where no rule can be used.
 * `specFor` picks the one rule whose conclusion has the term's shape. A term
 * nested too deeply to work on gives the condition "too-large"; nothing is
 * ever thrown.
 */
export function synthesize<T, Ty extends object, C, J>(
  specFor: (t: T) => TypingSpec<T, Ty, C> | undefined,
  h: TypingHost<T, Ty, C, J>,
): (ctx: C, t: T) => TypeResult<T, Ty, C, J> {
  const go = (ctx: C, t: T, path: number[]): TypeResult<T, Ty, C, J> => {
    const spec = t ? specFor(t) : undefined;
    const wanted = spec?.premises(t, ctx);
    if (!spec || !wanted)
      return { ok: false, term: t, ctx, rule: "", condition: "no-rule", message: "This is not a term of the language, so no typing rule applies to it.", path };
    const derivs: Deriv<J>[] = [];
    const types: Ty[] = [];
    for (const [i, w] of wanted.entries()) {
      const inCtx = w.ctxFrom ? w.ctxFrom(types) : w;
      if (isFailure(inCtx)) return { ok: false, term: t, ctx, rule: spec.name, ...inCtx, path };
      const r = go(inCtx.ctx, w.term, [...path, i]);
      if (!r.ok) return r;
      derivs.push(r.deriv);
      types.push(r.type);
    }
    const type = spec.result(t, ctx, types);
    if (isFailure(type)) return { ok: false, term: t, ctx, rule: spec.name, ...type, path };
    if (h.typeTooLarge?.(type)) return { ok: false, term: t, ctx, rule: spec.name, ...TYPE_TOO_LARGE, path };
    return { ok: true, type, deriv: { rule: spec.name, conclusion: h.make(ctx, t, type), premises: derivs } };
  };
  return (ctx, t) =>
    total(
      () => go(ctx, t, []),
      () => ({ ok: false, term: t, ctx, rule: "", condition: "too-large", message: "This term is too large to work out a type for here. Try a smaller one.", path: [] }),
    );
}

/** The failure for a term whose type (or the type of a part of it) is too large to work with. */
export const TYPE_TOO_LARGE: Failure = fail(
  "too-large",
  "A type in this term is too large to work with here. Try a smaller term.",
);

/** The rule table for a list of specs. */
export function typingRules<T, Ty extends object, C, J>(specs: readonly TypingSpec<T, Ty, C>[], h: TypingHost<T, Ty, C, J>): RuleSet<J> {
  return Object.fromEntries(specs.map((s) => [s.name, typingRule(s, h)]));
}

/** Wording for `checkDerivation` when the nodes are typing statements. */
export const TYPING_WORDS: DerivationWords = {
  item: "statement",
  fillIn: "Write the term and the type it is claimed to have.",
};
