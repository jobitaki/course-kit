// The registry of "break the rule" variants and the search for a term that
// shows what a variant breaks.
//
// Type safety has two halves (textbook §8.3, §9.3, §13.5):
// - Progress: a closed term that has a type is a value or can take a step.
// - Preservation: when a term that has a type takes a step, the result has
//   the same type. With references, the store after the step must also still
//   fit a store typing that keeps every earlier entry.
// Each variant changes one rule so that one of the two fails, and the student
// looks for a term that shows it. `findViolation` checks a student's term.
import { wellFormed as isArithTerm, type Term as ArithTerm } from "./arith/ast";
import { quote, total } from "./derivation";
import * as S from "./simple";
import type { Store, StoreTyping, Term, Type } from "./simple";
import * as T from "./tyarith";
import type { Property, VariantInfo } from "./variant";

export type { Property, VariantInfo } from "./variant";

const info = ({ id, calculus, chapter, features, rule, change, description, breaks, counterexample }: VariantInfo): VariantInfo => ({
  id,
  calculus,
  chapter,
  features,
  rule,
  change,
  description,
  breaks,
  counterexample,
});

/** Every variant: what it changes, in plain words, and which property that breaks. */
export const VARIANTS: readonly VariantInfo[] = [...T.TYARITH_VARIANTS, ...S.SIMPLE_VARIANTS].map(info);

export const getVariant = (id: string): VariantInfo | undefined => VARIANTS.find((v) => v.id === id);

/**
 * What `findViolation` found. Terms and types are those of `simple`, which
 * includes the arithmetic language. `steps` counts the steps taken before the
 * trouble: 0 means the term given is itself the counterexample.
 */
export type Violation =
  | {
      kind: "progress";
      /** The term that has a type, is not a value, and cannot step. */
      term: Term;
      type: Type;
      store: Store;
      /** A store typing that the store fits: the types of the cells made so far. */
      storeTyping: StoreTyping;
      steps: number;
      explanation: string;
    }
  | {
      kind: "preservation";
      /** The step `from → to` that does not keep the type. */
      from: Term;
      to: Term;
      typeBefore: Type;
      typeAfter: Type | "untypable";
      storeFrom: Store;
      storeTo: Store;
      /** The store typing before the step: the types of the cells made so far. `storeFrom` fits it. */
      storeTypingFrom: StoreTyping;
      /**
       * The store typing after the step: every earlier entry kept, plus the
       * type of each new cell's value where that value has a type. When the
       * step breaks preservation through the store, `storeTo` does not fit it.
       */
      storeTypingTo: StoreTyping;
      /** Set when the term kept its type but the store no longer fits its store typing. */
      storeProblem?: string;
      steps: number;
      explanation: string;
    }
  | {
      kind: "none";
      /** Why this term is not a counterexample. */
      why: "unknown-variant" | "not-a-term" | "not-closed" | "ill-typed" | "value" | "out-of-steps" | "too-large";
      /** The same, as a sentence for the student. */
      reason: string;
      steps: number;
    };

/** The rules a search runs under: the standard ones, or a variant's. */
interface Machine {
  typeOf(t: Term, sigma: StoreTyping): { ok: true; type: Type } | { ok: false; condition: string; message: string };
  step(t: Term, store: Store): { to: Term; store: Store } | null;
  storeFits(sigma: StoreTyping, store: Store): S.StoreCheck;
}

function machineFor(v: VariantInfo | undefined): Machine {
  if (v?.calculus === "tyarith") {
    const opts = { variant: v.id };
    return {
      typeOf: (t) => T.typeOf(t as ArithTerm, opts),
      step(t, store) {
        const d = T.step(t as ArithTerm, opts);
        return d && { to: d.conclusion.to, store };
      },
      storeFits: () => ({ ok: true }),
    };
  }
  const variant = v?.id;
  return {
    typeOf: (t, storeTyping) => S.typeOf([], t, { storeTyping, variant }),
    step(t, store) {
      const d = S.step(t, { store, variant });
      return d && { to: d.conclusion.to, store: d.conclusion.storeTo ?? [] };
    },
    storeFits: (sigma, store) => S.storeWellTyped([], sigma, store, { variant }),
  };
}

const q = (t: Term) => quote(S.print(t));
const ty = (t: Type) => quote(S.printType(t));
const after = (n: number) => (n === 0 ? "" : n === 1 ? "After 1 step, " : `After ${n} steps, `);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface SearchOptions {
  /** How many steps to follow the term before giving up. */
  maxSteps?: number;
  /** Stop if the term grows beyond this many constructs. */
  maxSize?: number;
}

/**
 * Checks whether a closed term is a counterexample to progress or to
 * preservation under the rules of a variant (`variantId` null: the standard
 * rules of `simple`, under which nothing should ever be found).
 *
 * The term is typed with the variant's typing rules and then run with the
 * variant's evaluation rules, one step at a time, from the empty store. The
 * first trouble met is reported:
 * - a term on the way that is not a value and cannot step: "progress";
 * - a step whose result has no type or a different type, or after which the
 *   store no longer fits its store typing: "preservation".
 * If the term has no type to begin with, reaches a value safely, or is still
 * running after `maxSteps` steps, the result is "none" with the reason.
 */
export function findViolation(variantId: string | null, term: Term, opts: SearchOptions = {}): Violation {
  // Never throws: a term too deeply nested to work on is reported as such.
  return total(
    () => search(variantId, term, opts),
    () => ({ kind: "none", why: "too-large", reason: "This term is too large to check. Try a smaller one.", steps: 0 }),
  );
}

function search(variantId: string | null, term: Term, opts: SearchOptions): Violation {
  const none = (why: Extract<Violation, { kind: "none" }>["why"], reason: string, steps = 0): Violation => ({ kind: "none", why, reason, steps });
  const variant = variantId === null ? undefined : getVariant(variantId);
  if (variantId !== null && !variant) return none("unknown-variant", `There is no rule change with the id \`${variantId}\`.`);
  if (!S.wellFormed(term) || (variant?.calculus === "tyarith" && !isArithTerm(term)))
    return none(
      "not-a-term",
      variant?.calculus === "tyarith"
        ? "This exercise is about the arithmetic language: only `true`, `false`, `if`, `0`, `succ`, `pred` and `iszero` can be used."
        : "This is not a term of the language.",
    );
  const free = [...S.freeVars(term)];
  if (free.length)
    return none(
      "not-closed",
      `This term uses the variable \`${free[0]}\` without introducing it. A counterexample must be a closed term: every variable in it is introduced by something in the term itself.`,
    );
  const m = machineFor(variant);
  const maxSteps = opts.maxSteps ?? 200;
  const maxSize = opts.maxSize ?? 5000;
  const under = variant ? "the changed rules" : "the rules";

  let sigma: StoreTyping = [];
  let store: Store = [];
  let t = term;
  const first = m.typeOf(t, sigma);
  if (!first.ok && first.condition === "too-large") return none("too-large", "This term, or a type in it, is too large to check. Try a smaller one.");
  if (!first.ok)
    return none("ill-typed", `This term has no type under ${under}, so it says nothing about progress or preservation; both are only about terms that have a type. ${first.message}`);
  const type = first.type;

  for (let n = 0; ; n++) {
    if (S.isValue(t))
      return none(
        "value",
        n === 0
          ? `This term is already a value (a finished answer) of type ${ty(type)}, so there is nothing to go wrong.`
          : `This term runs safely: after ${n === 1 ? "1 step" : `${n} steps`} it is the value ${q(t)}, and every term on the way has type ${ty(type)}.`,
        n,
      );
    const next = m.step(t, store);
    if (!next)
      return {
        kind: "progress",
        term: t,
        type,
        store,
        storeTyping: sigma,
        steps: n,
        explanation: `${cap(`${after(n)}the term is ${q(t)}.`)} Under ${under} it has type ${ty(type)}, yet it is not a value and no evaluation rule lets it take a step: it is stuck. That breaks progress.`,
      };
    if (n >= maxSteps)
      return none("out-of-steps", `This term was still running after ${maxSteps} steps, and nothing had gone wrong by then. Try a term that finishes sooner.`, n);
    // The store typing after the step keeps every old entry and gives each new cell the type of the value put in it.
    let sigmaAfter = sigma;
    let newCellProblem: string | undefined;
    for (const cell of next.store) {
      if (S.storeTypingLookup(sigmaAfter, cell.loc)) continue;
      const kept = m.typeOf(cell.value, sigmaAfter);
      if (kept.ok) sigmaAfter = [...sigmaAfter, { loc: cell.loc, type: kept.type }];
      else newCellProblem = `The value ${q(cell.value)} put in the new cell \`${cell.loc}\` has no type.`;
    }
    const typed = m.typeOf(next.to, sigmaAfter);
    // A type too large to work with is a limit of this tool, not a term without a type.
    if (!typed.ok && typed.condition === "too-large")
      return none("too-large", `This term grew too large to follow after ${n + 1} steps, and nothing had gone wrong by then. Try a smaller term.`, n + 1);
    const fits = newCellProblem ? ({ ok: false, loc: "", message: newCellProblem } as const) : m.storeFits(sigmaAfter, next.store);
    const typeAfter = typed.ok ? typed.type : "untypable";
    if (typeAfter === "untypable" || !S.typeEq(typeAfter, type) || !fits.ok) {
      const stepText = `${cap(`${after(n)}the term is ${q(t)}, of type ${ty(type)} under ${under}.`)} Its next step gives ${q(next.to)}`;
      const explanation =
        typeAfter === "untypable"
          ? `${stepText}, which has no type at all. A step is supposed to keep the type, so this breaks preservation.`
          : !S.typeEq(typeAfter, type)
            ? `${stepText}, which has type ${ty(typeAfter)} instead of ${ty(type)}. A step is supposed to keep the type, so this breaks preservation.`
            : `${stepText}, which still has type ${ty(type)}. But the store (the memory of the running program) no longer matches the types its cells were given: ${fits.ok ? "" : fits.message} Preservation also promises that the store stays well typed, so this breaks it.`;
      return {
        kind: "preservation",
        from: t,
        to: next.to,
        typeBefore: type,
        typeAfter,
        storeFrom: store,
        storeTo: next.store,
        storeTypingFrom: sigma,
        storeTypingTo: sigmaAfter,
        ...(typeAfter !== "untypable" && S.typeEq(typeAfter, type) && !fits.ok ? { storeProblem: fits.message } : {}),
        steps: n,
        explanation,
      };
    }
    t = next.to;
    store = next.store;
    sigma = sigmaAfter;
    if (S.size(t) + store.reduce((k, c) => k + S.size(c.value), 0) > maxSize || S.depth(t) > 400)
      return none("too-large", `This term grew too large to follow after ${n + 1} steps, and nothing had gone wrong by then. Try a smaller term.`, n + 1);
  }
}

/** Whether a property is among those a violation of the given kind shows. */
export const shows = (v: Violation, property: Property): boolean => v.kind === property;
