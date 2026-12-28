// The typing relation for arithmetic expressions (textbook §8.2, Figures 8-1 and 8-2).
//
// A type is a label that predicts what kind of answer a term gives before it
// is run: `Bool` for true or false, `Nat` for a number. The rules below decide
// which terms get a label at all. They are written for any host term type, so
// the simply typed lambda calculus uses the same seven rules with a context.
import { checkDerivation, fail, quote, type Deriv, type RuleSet, type Tagged, type Verdict } from "../derivation";
import { synthesize, typingRules as table, TYPING_WORDS, type TypingHost, type TypingSpec } from "../typing";
import { asArith, termEq, wellFormed, type Term } from "../arith/ast";
import { print } from "../arith/syntax";
import { Bool, Nat, printType, typeEq, type Type } from "./types";
import { unknownVariantMessage } from "../variant";
import { isUnknownVariant, tyarithVariant } from "./variants";

const tt = (s: string) => String.raw`\texttt{${s}}`;
const SEC_BOOL = "§8.2, Figure 8-1";
const SEC_NAT = "§8.2, Figure 8-2";

/** Which typing rule is for which arithmetic construct. */
export const ARITH_TYPING_RULE: Readonly<Record<string, string>> = {
  true: "T-True",
  false: "T-False",
  if: "T-If",
  zero: "T-Zero",
  succ: "T-Succ",
  pred: "T-Pred",
  iszero: "T-IsZero",
};

/** What the arithmetic typing rules need to know about the calculus hosting them. */
export interface ArithTypingHost<T, Ty> {
  bool: Ty;
  nat: Ty;
  typeEq(a: Ty, b: Ty): boolean;
  printType(t: Ty): string;
  print(t: T): string;
  /** TeX written before each term in a rule: empty, or the context and turnstile. */
  texContext: string;
}

/** The rules of Figures 8-1 and 8-2 for any calculus that includes arithmetic. C is its context type. */
export function arithTypingSpecs<T extends Tagged, Ty, C>(h: ArithTypingHost<T, Ty>): TypingSpec<T, Ty, C>[] {
  const q = (t: T) => quote(h.print(t));
  const ty = (t: Ty) => quote(h.printType(t));
  const g = h.texContext;

  const constant = (name: string, tag: "true" | "false" | "zero", text: string, type: Ty, section: string, summary: string): TypingSpec<T, Ty, C> => ({
    name,
    feature: section === SEC_BOOL ? "bool" : "nat",
    section,
    summary,
    tex: String.raw`${g}${tt(text)} : ${tt(h.printType(type))}`,
    arity: 0,
    form: text,
    premises: (t) => (asArith(t).tag === tag ? [] : null),
    result: () => type,
  });

  /** `op t1` has type `out` when t1 is a number. */
  const onNumber = (name: string, op: "succ" | "pred" | "iszero", out: Ty, does: string, summary: string): TypingSpec<T, Ty, C> => ({
    name,
    feature: "nat",
    section: SEC_NAT,
    summary,
    tex: String.raw`\dfrac{${g}t_1 : ${tt("Nat")}}{${g}${tt(op + " ")} t_1 : ${tt(h.printType(out))}}`,
    arity: 1,
    form: `${op} t1`,
    premises(t, ctx) {
      const a = asArith(t);
      return a.tag === op ? [{ ctx, term: a.t, what: `the part after \`${op}\`` }] : null;
    },
    result(t, _ctx, [inner]) {
      const a = asArith(t);
      if (a.tag === op && !h.typeEq(inner!, h.nat))
        return fail("argument-is-nat", `\`${op}\` ${does}, so the part after it must have type ${ty(h.nat)}. Here ${q(a.t)} has type ${ty(inner!)}.`);
      return out;
    },
  });

  return [
    constant("T-True", "true", "true", h.bool, SEC_BOOL, "`true` is a truth value, so its type is `Bool`."),
    constant("T-False", "false", "false", h.bool, SEC_BOOL, "`false` is a truth value, so its type is `Bool`."),
    {
      name: "T-If",
      feature: "bool",
      section: SEC_BOOL,
      summary:
        "A conditional has a type when its test has type `Bool` and its then part and its else part have the same type as each other. The conditional then has that type too.",
      tex: String.raw`\dfrac{${g}t_1 : ${tt("Bool")} \qquad ${g}t_2 : T \qquad ${g}t_3 : T}{${g}${tt("if ")} t_1 ${tt(" then ")} t_2 ${tt(" else ")} t_3 : T}`,
      arity: 3,
      form: "if t1 then t2 else t3",
      premises(t, ctx) {
        const a = asArith(t);
        if (a.tag !== "if") return null;
        return [
          { ctx, term: a.guard, what: "the test of the conditional (the part after `if`)" },
          { ctx, term: a.thn, what: "the then part" },
          { ctx, term: a.els, what: "the else part" },
        ];
      },
      result(t, _ctx, [test, thn, els]) {
        const a = asArith(t);
        if (a.tag !== "if") return thn!;
        if (!h.typeEq(test!, h.bool))
          return fail(
            "test-is-bool",
            `The test of a conditional must have type ${ty(h.bool)}, because it has to come out \`true\` or \`false\`. Here the test ${q(a.guard)} has type ${ty(test!)}.`,
          );
        if (!h.typeEq(thn!, els!))
          return fail(
            "branches-agree",
            `The two branches of a conditional must have the same type, because either one can become the answer. Here the then part ${q(a.thn)} has type ${ty(thn!)} but the else part ${q(a.els)} has type ${ty(els!)}.`,
          );
        return thn!;
      },
    },
    constant("T-Zero", "zero", "0", h.nat, SEC_NAT, "`0` is a number, so its type is `Nat`."),
    onNumber("T-Succ", "succ", h.nat, "adds one to a number", "If a term has type `Nat`, then `succ` of it (one more) has type `Nat` too."),
    onNumber("T-Pred", "pred", h.nat, "takes one away from a number", "If a term has type `Nat`, then `pred` of it (one less) has type `Nat` too."),
    onNumber("T-IsZero", "iszero", h.bool, "asks whether a number is zero", "If a term has type `Nat`, then asking whether it is zero gives a truth value, of type `Bool`."),
  ];
}

/** The typing judgment `t : T`, read "t has type T". */
export interface Typing {
  term: Term;
  type: Type;
}
export type TypingDeriv = Deriv<Typing>;

/** Prints a typing statement. Never throws: a missing part prints as `?`. */
export const printTyping = (j: Typing): string => `${print(j?.term)} : ${printType(j?.type)}`;

const specs = arithTypingSpecs<Term, Type, null>({ bool: Bool, nat: Nat, typeEq, printType, print, texContext: "" });

// There are no variables in this language, so the context is always empty (null).
const HOST: TypingHost<Term, Type, null, Typing> = {
  view: (j) => ({ ctx: null, term: j.term, type: j.type }),
  make: (_ctx, term, type) => ({ term, type }),
  termEq,
  typeEq,
  ctxEq: () => true,
  printTerm: print,
  printType,
  printCtx: () => "",
  ctxMeaning: "",
};

export interface TypingOptions {
  /** The id of a "break the rule" variant (see variants.ts): use its changed typing rule. */
  variant?: string;
}

/** The typing rules and the type synthesiser built from them, for the standard rules or one variant. */
function build(variant: string | undefined) {
  const v = tyarithVariant(variant);
  const list = v?.typing ? v.typing(specs) : specs;
  const byName = new Map(list.map((s) => [s.name, s]));
  return {
    rules: table(list, HOST),
    synth: synthesize((t: Term) => (Object.hasOwn(ARITH_TYPING_RULE, t.tag) ? byName.get(ARITH_TYPING_RULE[t.tag]!) : undefined), HOST),
  };
}
const built = new Map<string | undefined, ReturnType<typeof build>>();
/** Null for a variant id that names no variant of this calculus. */
function rulesFor(variant?: string): ReturnType<typeof build> | null {
  if (isUnknownVariant(variant)) return null;
  const key = tyarithVariant(variant)?.id;
  let b = built.get(key);
  if (!b) built.set(key, (b = build(key)));
  return b;
}

export const typingRules: RuleSet<Typing> = rulesFor()!.rules;

/**
 * The typing rule table of the standard rules or of a variant. Under a variant
 * the changed rule's TeX and summary state the rule as changed. An id that
 * names no variant of this calculus gives an empty table.
 */
export const typingRulesFor = (opts: TypingOptions = {}): RuleSet<Typing> => rulesFor(opts?.variant)?.rules ?? {};

export type TypeOfResult =
  | { ok: true; type: Type; deriv: TypingDeriv }
  | {
      ok: false;
      /** The subterm at which typing failed. */
      term: Term;
      /** The rule that could not be used there, and which of its conditions failed. */
      rule: string;
      condition: string;
      message: string;
      /** Child indexes from the root of the would-be derivation to the failing node. */
      path: number[];
    };

/**
 * The type of t with the whole derivation that justifies it, or the first
 * subterm (innermost, leftmost) at which the rules do not allow a type.
 */
export function typeOf(t: Term, opts: TypingOptions = {}): TypeOfResult {
  const rules = rulesFor(opts?.variant);
  if (!rules) return { ok: false, term: t, rule: "", condition: "unknown-variant", message: unknownVariantMessage(opts.variant), path: [] };
  if (!wellFormed(t))
    return { ok: false, term: t, rule: "", condition: "no-rule", message: "This is not a term of the language, so no typing rule applies to it.", path: [] };
  const r = rules.synth(null, t);
  if (r.ok) return r;
  const { ok, term, rule, condition, message, path } = r;
  return { ok, term, rule, condition, message, path };
}

const complete = (c: Typing) => wellFormed(c.term) && !!c.type && (c.type.tag === "Bool" || c.type.tag === "Nat");

export function checkTyping(d: TypingDeriv, opts: TypingOptions = {}): Verdict {
  const rules = rulesFor(opts?.variant);
  if (!rules) return { ok: false, path: [], rule: "", condition: "unknown-variant", message: unknownVariantMessage(opts.variant) };
  return checkDerivation(rules.rules, d, complete, TYPING_WORDS);
}
