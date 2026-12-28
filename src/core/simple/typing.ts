// The typing relation of `simple` (textbook, Figures 9-1, 11-2 to 11-12 and 13-1).
//
// A term with variables only has a type relative to a context: the list of the
// variables in scope with the type of each, written Γ. The judgment
// `Γ ⊢ t : T` reads "with the variables of Γ in scope, t has type T".
//
// With references (chapter 13) a running program also mentions store
// locations, and a location only has a type relative to a store typing Σ: the
// list saying what type of value each location holds. The judgment is then
// `Γ | Σ ⊢ t : T`. A `Typing` carries Σ as an optional field; a missing one
// means the empty store typing, which is all a program needs before it runs.
//
// How contexts and store typings are compared is described in context.ts.
import { checkDerivation, fail, quote, type Deriv, type Failure, type RuleSet, type Verdict } from "../derivation";
import { ARITH_TYPING_RULE, arithTypingSpecs } from "../tyarith/typing";
import { synthesize, TYPE_TOO_LARGE, typingRules as table, TYPING_WORDS, type TypingHost, type TypingSpec, type Wanted } from "../typing";
import { unknownVariantMessage } from "../variant";
import { alphaEq, wellFormed, type Term } from "./ast";
import {
  ctxEq,
  extend,
  isCtx,
  isStore,
  isStoreTyping,
  lookup,
  repeatedLocation,
  storeLookup,
  storeTypingEq,
  storeTypingLookup,
  type Ctx,
  type Env,
  type Store,
  type StoreTyping,
} from "./context";
import { activeFeatures, ALL_FEATURES, type Feature, type LanguageOptions } from "./features";
import { print, printContext, printStoreTyping, type PrintOptions } from "./syntax";
import { arrow, Bool, Nat, printType, prod, refTo, typeEq, typeTooLarge, Unit, wellFormedType, type Type } from "./types";
import { isUnknownVariant, simpleVariant } from "./variants";

/** The typing judgment `Γ | Σ ⊢ t : T`. A missing store typing is the empty one. */
export interface Typing {
  ctx: Ctx;
  term: Term;
  type: Type;
  storeTyping?: StoreTyping;
}
export type TypingDeriv = Deriv<Typing>;

/**
 * Prints a typing judgment: `Γ ⊢ t : T`, with the empty context shown as `∅`.
 * The store typing is shown (`Γ | Σ ⊢ t : T`) when it lists something, or
 * when `stores` asks for it regardless.
 */
export function printTyping(j: Typing, opts: PrintOptions & { stores?: boolean } = {}): string {
  // Never throws: a missing part prints as `?`. An empty list is always written out (`∅`, or `empty` in ASCII).
  const sigma = j?.storeTyping ?? [];
  const show = !!opts?.stores || (Array.isArray(sigma) ? sigma.length > 0 : true);
  const left = `${printContext(j?.ctx, opts)}${show ? ` | ${printStoreTyping(sigma, opts)}` : ""}`;
  return `${left} ${opts?.ascii ? "|-" : "⊢"} ${print(j?.term, opts)} : ${printType(j?.type, opts)}`;
}

const q = (t: Term) => quote(print(t));
const ty = (t: Type) => quote(printType(t));
const tt = (s: string) => String.raw`\texttt{${s}}`;
const SEC = "§9.2, Figure 9-1";
const SEC_UNIT = "§11.2, Figure 11-2";
const SEC_SEQ = "§11.3";
const SEC_ASCRIBE = "§11.4, Figure 11-3";
const SEC_LET = "§11.5, Figure 11-4";
const SEC_PAIR = "§11.6, Figure 11-5";
const SEC_SUM = "§11.9, Figure 11-10";
const SEC_FIX = "§11.11, Figure 11-12";
const SEC_REF = "§13.4, Figure 13-1";
const CTX_MEANING =
  "(A context is the list of variables in scope with their types, written before the `⊢`; `∅` is the empty list. If a name is listed twice, the rightmost one counts.)";
const SIGMA_MEANING =
  "(A store typing lists, for each location in the store, the type of value kept there. It is written between the `|` and the `⊢`; `∅` is the empty list.)";

export type Spec = TypingSpec<Term, Type, Env>;
/** A rule before it is told which feature it belongs to (`FEATURE_OF` says that for all of them at once). */
type Bare = Omit<Spec, "feature">;

/** The typing rules. `sigma` says whether their TeX shows a store typing. */
function specsFor(sigma: boolean): Spec[] {
  return bareSpecs(sigma).map((s) => ({ ...s, feature: FEATURE_OF[s.name] ?? "core" }));
}
function bareSpecs(sigma: boolean): Bare[] {
  const S = sigma ? String.raw` \mid \Sigma` : "";
  /** The left side of a judgment in TeX, with `more` added to the context. */
  const G = (more = "") => String.raw`\Gamma${more ? String.raw`,\, ${more}` : ""}${S} \vdash `;
  const same = (env: Env, term: Term, what: string): Wanted<Term, Type, Env> => ({ ctx: env, term, what });
  const plus = (env: Env, name: string, type: Type): Env => ({ ...env, ctx: extend(env.ctx, name, type) });
  // A function: the type may be large, and it is only printed if a message needs these words.
  const added = (name: string, type: Type, why: string) => () =>
    `the context of the statement below the line with \`${name}:${printType(type)}\` added at the end (${why})`;

  /** `op t1` whose type is read off the type of t1. */
  const unary = (
    name: string,
    section: string,
    tag: Term["tag"],
    index: 1 | 2 | 0,
    form: string,
    what: string,
    summary: string,
    tex: string,
    result: (t: Term, inner: Type) => Type | Failure,
  ): Bare => ({
    name,
    section,
    summary,
    tex,
    arity: 1,
    form,
    premises: (t, env) => (t.tag === tag && "t" in t && (index === 0 || (t.tag === "proj" && t.index === index)) ? [same(env, t.t, what)] : null),
    result: (t, _env, [inner]) => result(t, inner!),
  });

  const projection = (i: 1 | 2): Bare =>
    unary(
      `T-Proj${i}`,
      SEC_PAIR,
      "proj",
      i,
      `t1.${i}`,
      `the term before \`.${i}\``,
      `\`t.${i}\` takes the ${i === 1 ? "first" : "second"} part of a pair, so \`t\` must have a pair type \`T1×T2\`, and \`t.${i}\` then has the type \`T${i}\` of that part.`,
      String.raw`\dfrac{${G()}t_1 : T_1 \times T_2}{${G()}t_1.${i} : T_${i}}`,
      (t, inner) =>
        inner.tag === "Prod"
          ? i === 1
            ? inner.first
            : inner.second
          : fail(
              "projection-from-pair",
              `Only a pair has a ${i === 1 ? "first" : "second"} part, so the term before \`.${i}\` must have a pair type, written \`T1×T2\`. Here ${q((t as { t: Term }).t)} has type ${ty(inner)}.`,
            ),
    );

  const injection = (side: "inl" | "inr"): Bare => {
    const n = side === "inl" ? 1 : 2;
    return unary(
      side === "inl" ? "T-Inl" : "T-Inr",
      SEC_SUM,
      side,
      0,
      `${side} t1 as T1+T2`,
      `the term after \`${side}\``,
      `\`${side} t as T1+T2\` tags \`t\` as the ${n === 1 ? "left" : "right"} kind of the sum type \`T1+T2\`. The type after \`as\` must be a sum type, \`t\` must have its ${n === 1 ? "left" : "right"} part \`T${n}\` as type, and the whole term then has type \`T1+T2\`.`,
      String.raw`\dfrac{${G()}t_1 : T_${n}}{${G()}${tt(side + " ")} t_1 ${tt(" as ")} T_1 + T_2 : T_1 + T_2}`,
      (t, inner) => {
        if (t.tag !== side) return inner;
        if (t.type.tag !== "Sum")
          return fail(
            "annotation-is-sum",
            `The type after \`as\` in an \`${side}\` must be a sum type, written \`T1+T2\`, because \`${side}\` makes a value of a sum type. Here it is ${ty(t.type)}.`,
          );
        const want = side === "inl" ? t.type.left : t.type.right;
        return typeEq(inner, want)
          ? t.type
          : fail(
              "tagged-type",
              `\`${side}\` makes the ${n === 1 ? "left" : "right"} kind of ${ty(t.type)}, so the term after \`${side}\` must have type ${ty(want)}. Here ${q(t.t)} has type ${ty(inner)}.`,
            );
      },
    );
  };

  /** One branch of a `case`: typed with its variable given the matching side of the sum. */
  const branch = (env: Env, t: Term & { tag: "case" }, side: "left" | "right"): Wanted<Term, Type, Env> => {
    const word = side === "left" ? "inl" : "inr";
    const name = side === "left" ? t.lname : t.rname;
    return {
      term: side === "left" ? t.lbody : t.rbody,
      what: `the \`${word}\` branch (the term after \`${word} ${name} ⇒\`)`,
      ctxFrom([examined]) {
        const whole = examined!;
        if (whole.tag !== "Sum")
          return fail(
            "case-on-sum",
            `A \`case\` asks which of two kinds a value is, so the term between \`case\` and \`of\` must have a sum type, written \`T1+T2\`. Here ${q(t.scrut)} has type ${ty(whole)}.`,
          );
        const given = whole[side];
        return { ctx: plus(env, name, given), ctxNote: added(name, given, `in this branch \`${name}\` stands for the value that was tagged \`${word}\``) };
      },
    };
  };

  return [
    {
      name: "T-Var",
      section: SEC,
      summary: "A variable has whatever type the context lists for it. The context is the list of variables in scope with their types.",
      tex: String.raw`\dfrac{x{:}T \in \Gamma}{${G()}x : T}`,
      arity: 0,
      form: "x",
      premises: (t) => (t.tag === "var" ? [] : null),
      result(t, env) {
        const name = t.tag === "var" ? t.name : "";
        return (
          lookup(env.ctx, name) ??
          fail(
            "variable-in-context",
            `The variable \`${name}\` is not in the context ${quote(printContext(env.ctx))}, so nothing says what type it has. A variable comes into scope when something around this spot introduces it, such as a \`λ\`. ${CTX_MEANING}`,
          )
        );
      },
      note(t, env) {
        const name = t.tag === "var" ? t.name : "";
        const visible = lookup(env.ctx, name);
        return env.ctx.filter((b) => b.name === name).length > 1 && visible
          ? `The context lists \`${name}\` more than once; the rightmost one, \`${name}:${printType(visible)}\`, is the one that counts.`
          : "";
      },
    },
    {
      name: "T-Abs",
      section: SEC,
      summary:
        "A function `λx:T1. t2` has the type `T1→T2` when its body `t2` has type `T2` once `x:T1` is added to the context, because the body may use `x`.",
      tex: String.raw`\dfrac{${G("x{:}T_1")}t_2 : T_2}{${G()}\lambda x{:}T_1.\, t_2 : T_1 \to T_2}`,
      arity: 1,
      form: "λx:T1. t2",
      premises(t, env) {
        if (t.tag !== "abs") return null;
        return [
          {
            ctx: plus(env, t.param, t.type),
            term: t.body,
            what: "the body of the function (the part after the dot)",
            ctxNote: added(t.param, t.type, `the body may use \`${t.param}\``),
          },
        ];
      },
      result: (t, _env, [body]) => (t.tag === "abs" ? arrow(t.type, body!) : body!),
    },
    {
      name: "T-App",
      section: SEC,
      summary:
        "An application `t1 t2` has a type when `t1` has a function type `T11→T12` and the argument `t2` has the type `T11` that the function takes. The application then has the type `T12` that the function gives back.",
      tex: String.raw`\dfrac{${G()}t_1 : T_{11} \to T_{12} \qquad ${G()}t_2 : T_{11}}{${G()}t_1\; t_2 : T_{12}}`,
      arity: 2,
      form: "t1 t2",
      premises(t, env) {
        if (t.tag !== "app") return null;
        return [same(env, t.fn, "the function part (the left half of the application)"), same(env, t.arg, "the argument (the right half of the application)")];
      },
      result(t, _env, types) {
        const fn = types[0]!;
        const arg = types[1];
        if (t.tag !== "app") return fn;
        if (fn.tag !== "Arrow")
          return fail(
            "function-type",
            `Only a function can be applied to an argument, so the left half of an application must have a function type, written \`T1→T2\`. Here ${q(t.fn)} has type ${ty(fn)}.`,
          );
        if (!typeEq(fn.from, arg!))
          return fail(
            "argument-type",
            `The function ${q(t.fn)} has type ${ty(fn)}, so it takes an argument of type ${ty(fn.from)}. Here the argument ${q(t.arg)} has type ${ty(arg!)}.`,
          );
        return fn.to;
      },
    },
    ...arithTypingSpecs<Term, Type, Env>({ bool: Bool, nat: Nat, typeEq, printType: (t) => printType(t), print: (t) => print(t), texContext: G() }),
    // ---- unit (Figure 11-2) ----
    {
      name: "T-Unit",
      section: SEC_UNIT,
      summary: "`unit` is the one value of the type `Unit`. It carries no information; it is what a term gives back when it is run for what it does, not for an answer.",
      tex: String.raw`${G()}${tt("unit")} : ${tt("Unit")}`,
      arity: 0,
      form: "unit",
      premises: (t) => (t.tag === "unit" ? [] : null),
      result: () => Unit,
    },
    // ---- sequencing (§11.3) ----
    {
      name: "T-Seq",
      section: SEC_SEQ,
      summary: "`t1; t2` runs `t1` for what it does, throws its answer away, and then gives the answer of `t2`. So `t1` must have type `Unit`, and the whole term has the type of `t2`.",
      tex: String.raw`\dfrac{${G()}t_1 : ${tt("Unit")} \qquad ${G()}t_2 : T_2}{${G()}t_1;\, t_2 : T_2}`,
      arity: 2,
      form: "t1; t2",
      premises: (t, env) => (t.tag === "seq" ? [same(env, t.first, "the part before the `;`"), same(env, t.second, "the part after the `;`")] : null),
      result(t, _env, [first, second]) {
        if (t.tag === "seq" && first!.tag !== "Unit")
          return fail(
            "first-is-unit",
            `The part before a \`;\` is run for what it does and its answer is thrown away, so it must have type \`Unit\`. Here ${q(t.first)} has type ${ty(first!)}.`,
          );
        return second!;
      },
    },
    // ---- ascription (Figure 11-3) ----
    {
      name: "T-Ascribe",
      section: SEC_ASCRIBE,
      summary: "`t as T` claims that `t` has type `T`. The claim is checked: `t` must really have type `T`, and then so does `t as T`.",
      tex: String.raw`\dfrac{${G()}t_1 : T}{${G()}t_1 ${tt(" as ")} T : T}`,
      arity: 1,
      form: "t1 as T",
      premises: (t, env) => (t.tag === "ascribe" ? [same(env, t.t, "the term before `as`")] : null),
      result(t, _env, [inner]) {
        if (t.tag !== "ascribe") return inner!;
        return typeEq(inner!, t.type)
          ? t.type
          : fail("ascription-matches", `\`as\` claims that ${q(t.t)} has type ${ty(t.type)}, and the claim must be true. Here ${q(t.t)} has type ${ty(inner!)}.`);
      },
    },
    // ---- let (Figure 11-4) ----
    {
      name: "T-Let",
      section: SEC_LET,
      summary:
        "In `let x = t1 in t2`, first `t1` gets a type `T1`. Then the body `t2` is given a type with `x:T1` added to the context, because the body may use `x`. The whole term has the type of the body.",
      tex: String.raw`\dfrac{${G()}t_1 : T_1 \qquad ${G("x{:}T_1")}t_2 : T_2}{${G()}${tt("let ")} x = t_1 ${tt(" in ")} t_2 : T_2}`,
      arity: 2,
      form: "let x = t1 in t2",
      premises(t, env) {
        if (t.tag !== "let") return null;
        return [
          same(env, t.bound, `the term that \`${t.name}\` stands for (between \`=\` and \`in\`)`),
          {
            term: t.body,
            what: "the body (the part after `in`)",
            ctxFrom: ([bound]) => ({ ctx: plus(env, t.name, bound!), ctxNote: added(t.name, bound!, `the type the first statement gives to what \`${t.name}\` stands for`) }),
          },
        ];
      },
      result: (_t, _env, [, body]) => body!,
    },
    // ---- pairs (Figure 11-5) ----
    {
      name: "T-Pair",
      section: SEC_PAIR,
      summary: "A pair `{t1, t2}` has the pair type `T1×T2`, where `T1` is the type of its first part and `T2` the type of its second.",
      tex: String.raw`\dfrac{${G()}t_1 : T_1 \qquad ${G()}t_2 : T_2}{${G()}\{t_1, t_2\} : T_1 \times T_2}`,
      arity: 2,
      form: "{t1, t2}",
      premises: (t, env) => (t.tag === "pair" ? [same(env, t.first, "the first part of the pair"), same(env, t.second, "the second part of the pair")] : null),
      result: (_t, _env, [first, second]) => prod(first!, second!),
    },
    projection(1),
    projection(2),
    // ---- sums (Figure 11-10) ----
    injection("inl"),
    injection("inr"),
    {
      name: "T-Case",
      section: SEC_SUM,
      summary:
        "A `case` examines a term of a sum type `T1+T2`. The `inl` branch is given a type with its variable at type `T1`, the `inr` branch with its variable at type `T2`. Both branches must have the same type, which is the type of the whole `case`.",
      tex: String.raw`\dfrac{${G()}t_0 : T_1 + T_2 \qquad ${G("x_1{:}T_1")}t_1 : T \qquad ${G("x_2{:}T_2")}t_2 : T}{${G()}${tt("case ")} t_0 ${tt(" of inl ")} x_1 \Rightarrow t_1 \mid ${tt("inr ")} x_2 \Rightarrow t_2 : T}`,
      arity: 3,
      form: "case t0 of inl x1 ⇒ t1 | inr x2 ⇒ t2",
      premises: (t, env) => (t.tag === "case" ? [same(env, t.scrut, "the term being examined (between `case` and `of`)"), branch(env, t, "left"), branch(env, t, "right")] : null),
      result(t, _env, [, left, right]) {
        if (t.tag === "case" && !typeEq(left!, right!))
          return fail(
            "branches-agree",
            `The two branches of a \`case\` must have the same type, because either one can become the answer. Here the \`inl\` branch ${q(t.lbody)} has type ${ty(left!)} but the \`inr\` branch ${q(t.rbody)} has type ${ty(right!)}.`,
          );
        return left!;
      },
    },
    // ---- general recursion (Figure 11-12) ----
    unary(
      "T-Fix",
      SEC_FIX,
      "fix",
      0,
      "fix t1",
      "the term after `fix`",
      "`fix t` builds a self-referring definition out of a function `t` that takes the thing being defined and gives back its definition. So `t` must have a type of the form `T→T`, and `fix t` then has type `T`.",
      String.raw`\dfrac{${G()}t_1 : T_1 \to T_1}{${G()}${tt("fix ")} t_1 : T_1}`,
      (t, inner) =>
        inner.tag === "Arrow" && typeEq(inner.from, inner.to)
          ? inner.from
          : fail(
              "fix-function-type",
              `The term after \`fix\` must be a function that gives back the same type it takes, written \`T→T\`. Here ${q((t as { t: Term }).t)} has type ${ty(inner)}.`,
            ),
    ),
    // ---- references (Figure 13-1) ----
    {
      name: "T-Loc",
      section: SEC_REF,
      summary:
        "A store location `l` has the type `Ref T`, where `T` is the type the store typing lists for `l`. The store typing says, for each location, what type of value is kept there.",
      tex: String.raw`\dfrac{\Sigma(l) = T_1}{${G()}l : ${tt("Ref ")} T_1}`,
      arity: 0,
      form: "l",
      premises: (t) => (t.tag === "loc" ? [] : null),
      result(t, env) {
        const name = t.tag === "loc" ? t.name : "";
        const kept = storeTypingLookup(env.sigma, name);
        return kept
          ? refTo(kept)
          : fail(
              "location-in-store-typing",
              `The location \`${name}\` is not in the store typing ${quote(printStoreTyping(env.sigma))}, so nothing says what type of value it holds. ${SIGMA_MEANING}`,
            );
      },
    },
    unary(
      "T-Ref",
      SEC_REF,
      "ref",
      0,
      "ref t1",
      "the term after `ref`",
      "`ref t` makes a new cell holding the value of `t`. If `t` has type `T`, the cell has type `Ref T`: a reference to a `T`.",
      String.raw`\dfrac{${G()}t_1 : T_1}{${G()}${tt("ref ")} t_1 : ${tt("Ref ")} T_1}`,
      (_t, inner) => refTo(inner),
    ),
    unary(
      "T-Deref",
      SEC_REF,
      "deref",
      0,
      "!t1",
      "the term after `!`",
      "`!t` reads what a cell holds. So `t` must have a reference type `Ref T`, and `!t` then has the type `T` of what is kept in the cell.",
      String.raw`\dfrac{${G()}t_1 : ${tt("Ref ")} T_1}{${G()}!t_1 : T_1}`,
      (t, inner) =>
        inner.tag === "Ref"
          ? inner.of
          : fail(
              "deref-of-ref",
              `\`!\` reads what a reference cell holds, so the term after it must have a reference type, written \`Ref T\`. Here ${q((t as { t: Term }).t)} has type ${ty(inner)}.`,
            ),
    ),
    {
      name: "T-Assign",
      section: SEC_REF,
      summary:
        "`t1 := t2` puts the value of `t2` into the cell `t1`. So `t1` must have a reference type `Ref T` and `t2` must have that same type `T`. The assignment itself has type `Unit`: it is run for what it does, not for an answer.",
      tex: String.raw`\dfrac{${G()}t_1 : ${tt("Ref ")} T_1 \qquad ${G()}t_2 : T_1}{${G()}t_1 := t_2 : ${tt("Unit")}}`,
      arity: 2,
      form: "t1 := t2",
      premises: (t, env) => (t.tag === "assign" ? [same(env, t.target, "the term before `:=`"), same(env, t.value, "the term after `:=`")] : null),
      result(t, _env, types) {
        const target = types[0]!;
        const value = types[1]!;
        if (t.tag !== "assign") return Unit;
        if (target.tag !== "Ref")
          return fail(
            "assign-to-ref",
            `Only a reference cell can be assigned to, so the term before \`:=\` must have a reference type, written \`Ref T\`. Here ${q(t.target)} has type ${ty(target)}.`,
          );
        if (!typeEq(target.of, value))
          return fail(
            "assigned-type",
            `The cell ${q(t.target)} has type ${ty(target)}, so it only holds values of type ${ty(target.of)}. Here the term being put in, ${q(t.value)}, has type ${ty(value)}.`,
          );
        return Unit;
      },
    },
  ];
}

/** Which typing rule is for which construct: exactly one each. */
const RULE_FOR: Readonly<Record<string, string>> = {
  ...ARITH_TYPING_RULE,
  var: "T-Var",
  abs: "T-Abs",
  app: "T-App",
  unit: "T-Unit",
  seq: "T-Seq",
  ascribe: "T-Ascribe",
  let: "T-Let",
  pair: "T-Pair",
  inl: "T-Inl",
  inr: "T-Inr",
  case: "T-Case",
  fix: "T-Fix",
  loc: "T-Loc",
  ref: "T-Ref",
  deref: "T-Deref",
  assign: "T-Assign",
};
const ruleFor = (t: Term): string | undefined => (t.tag === "proj" ? `T-Proj${t.index}` : Object.hasOwn(RULE_FOR, t.tag) ? RULE_FOR[t.tag] : undefined);

/** The feature each typing rule belongs to (null: always there). */
const FEATURE_OF: Readonly<Record<string, Feature | null>> = {
  "T-Var": null,
  "T-Abs": null,
  "T-App": null,
  "T-True": "bool",
  "T-False": "bool",
  "T-If": "bool",
  "T-Zero": "nat",
  "T-Succ": "nat",
  "T-Pred": "nat",
  "T-IsZero": "nat",
  "T-Unit": "unit",
  "T-Seq": "seq",
  "T-Ascribe": "ascribe",
  "T-Let": "let",
  "T-Pair": "pair",
  "T-Proj1": "pair",
  "T-Proj2": "pair",
  "T-Inl": "sum",
  "T-Inr": "sum",
  "T-Case": "sum",
  "T-Fix": "fix",
  "T-Loc": "ref",
  "T-Ref": "ref",
  "T-Deref": "ref",
  "T-Assign": "ref",
};

const HOST: TypingHost<Term, Type, Env, Typing> = {
  view: (j) => ({ ctx: { ctx: j.ctx, sigma: j.storeTyping ?? [] }, term: j.term, type: j.type }),
  make: (env, term, type) => (env.sigma.length ? { ctx: env.ctx, term, type, storeTyping: env.sigma } : { ctx: env.ctx, term, type }),
  termEq: alphaEq,
  typeEq,
  ctxEq: (a, b) => ctxEq(a.ctx, b.ctx) && storeTypingEq(a.sigma, b.sigma),
  printTerm: (t) => print(t),
  printType: (t) => printType(t),
  printCtx: (c) => printContext(c.ctx),
  ctxMeaning: CTX_MEANING,
  typeTooLarge: (t) => typeTooLarge(t),
  mismatch(which, how, want, got) {
    if (!ctxEq(want.ctx, got.ctx))
      return fail("premise-context", `${which} must use ${how}: ${quote(printContext(want.ctx))}. It uses ${quote(printContext(got.ctx))}. ${CTX_MEANING}`);
    return fail(
      "premise-store-typing",
      `${which} must use the same store typing as the statement below the line: ${quote(printStoreTyping(want.sigma))}. It uses ${quote(printStoreTyping(got.sigma))}. ${SIGMA_MEANING}`,
    );
  },
};

export interface TypingOptions extends LanguageOptions {
  /**
   * The id of a "break the rule" variant (see variants.ts): use its changed
   * typing rule. An id that names no variant of this calculus is never read as
   * "the standard rules": the answer then has the condition "unknown-variant".
   */
  variant?: string;
}

function build(on: ReadonlySet<Feature>, variant: string | undefined) {
  const standard = specsFor(on.has("ref"));
  const v = simpleVariant(variant);
  const all = v?.typing ? v.typing(standard) : standard;
  const byName = new Map(all.map((s) => [s.name, s]));
  return {
    rules: table(
      all.filter((s) => s.feature === "core" || on.has(s.feature)),
      HOST,
    ),
    synth: synthesize((t: Term) => {
      const name = v?.ruleFor?.(t) ?? ruleFor(t);
      return name ? byName.get(name) : undefined;
    }, HOST),
  };
}
const built = new Map<string, ReturnType<typeof build>>();
/** Null for a variant id that names no variant of this calculus. */
function rulesFor(opts: TypingOptions): ReturnType<typeof build> | null {
  if (isUnknownVariant(opts?.variant)) return null;
  const on = activeFeatures(opts ?? {});
  const variant = simpleVariant(opts?.variant)?.id;
  const key = `${ALL_FEATURES.filter((f) => on.has(f)).join(",")}/${variant ?? ""}`;
  let b = built.get(key);
  if (!b) built.set(key, (b = build(on, variant)));
  return b;
}

/** Every typing rule of the whole language. */
export const typingRules: RuleSet<Typing> = rulesFor({})!.rules;

/**
 * The typing rules of the language with the given features (all when left
 * out), as a variant changes them if one is named: the changed rule's TeX and
 * summary state the rule as changed. The rules' TeX shows a store typing
 * exactly when references are among the features. An id that names no variant
 * of this calculus gives an empty table.
 */
export const typingRulesFor = (opts: TypingOptions = {}): RuleSet<Typing> => rulesFor(opts)?.rules ?? {};

export type TypeOfResult =
  | { ok: true; type: Type; deriv: TypingDeriv }
  | {
      ok: false;
      /** The subterm at which typing failed, and the context it was in. */
      term: Term;
      ctx: Ctx;
      storeTyping: StoreTyping;
      /**
       * The rule that could not be used, and which of its conditions failed.
       * Conditions that are not about one rule: "no-rule" (not a term),
       * "bad-context", "too-large" (a type or the term is too large to work
       * with), "unknown-variant".
       */
      rule: string;
      condition: string;
      message: string;
      /** Child indexes from the root of the would-be derivation to the failing node. */
      path: number[];
    };

/** What `typeOf` returns when it cannot even start. */
const refused = (t: Term, condition: string, message: string): TypeOfResult => ({ ok: false, term: t, ctx: [], storeTyping: [], rule: "", condition, message, path: [] });
const badInput = (t: Term, what: string): TypeOfResult => refused(t, "bad-context", `The ${what} given is not a list of names with their types.`);

/** Whether a list of entries with types holds a type too large to work with. Never throws. */
const holdsLargeType = (list: unknown): boolean => Array.isArray(list) && list.some((e) => typeTooLarge(e?.type));

/**
 * The type of t in the context ctx (and the store typing `opts.storeTyping`,
 * empty when left out), with the whole derivation that justifies it, or the
 * first subterm (innermost, leftmost) at which no rule allows a type: which
 * rule, which of its conditions, and a sentence for the student. Never throws.
 *
 * No type larger than `MAX_TYPE_SIZE` is ever built: a term whose type, or the
 * type of one of its parts, would be larger gets the condition "too-large".
 */
export function typeOf(ctx: Ctx, t: Term, opts: { storeTyping?: StoreTyping; variant?: string } = {}): TypeOfResult {
  const rules = rulesFor({ variant: opts?.variant });
  if (!rules) return refused(t, "unknown-variant", unknownVariantMessage(opts.variant));
  const sigma = opts?.storeTyping ?? [];
  if (holdsLargeType(ctx) || holdsLargeType(sigma)) return refused(t, TYPE_TOO_LARGE.condition, TYPE_TOO_LARGE.message);
  if (!isCtx(ctx)) return badInput(t, "context");
  if (!isStoreTyping(sigma)) return badInput(t, "store typing");
  if (!wellFormed(t))
    return { ok: false, term: t, ctx, storeTyping: sigma, rule: "", condition: "no-rule", message: "This is not a term of the language, so no typing rule applies to it.", path: [] };
  const r = rules.synth({ ctx, sigma }, t);
  if (r.ok) return r;
  return { ...r, ctx: r.ctx.ctx, storeTyping: r.ctx.sigma };
}

const complete = (c: Typing) => wellFormed(c.term) && wellFormedType(c.type) && isCtx(c.ctx) && (c.storeTyping === undefined || isStoreTyping(c.storeTyping));

/** Trouble with a statement that deserves its own message: a type too large to work with, a location listed twice. */
function problem(c: Typing): Failure | null {
  if (typeTooLarge(c?.type) || holdsLargeType(c?.ctx) || holdsLargeType(c?.storeTyping)) return TYPE_TOO_LARGE;
  const twice = repeatedLocation(c?.storeTyping);
  return twice ? fail("store-typing-repeats-location", `A store typing lists each location once, and this one lists \`${twice}\` twice. ${SIGMA_MEANING}`) : null;
}

/**
 * Checks a typing derivation. With `features`, only the rules of those
 * features exist; with `variant`, that variant's changed rule is used.
 */
export function checkTyping(d: TypingDeriv, opts: TypingOptions = {}): Verdict {
  const rules = rulesFor(opts);
  if (!rules) return { ok: false, path: [], rule: "", condition: "unknown-variant", message: unknownVariantMessage(opts.variant) };
  return checkDerivation(rules.rules, d, complete, TYPING_WORDS, problem);
}

export type StoreCheck =
  | { ok: true }
  | {
      ok: false;
      /** The location at fault ("" when the trouble is not with one location). */
      loc: string;
      message: string;
      /** Set when the trouble is not with the store itself, e.g. "unknown-variant". */
      condition?: string;
    };

/**
 * Whether a store fits a store typing (textbook, Definition 13.5.2, `Γ | Σ ⊢ μ`):
 * they list the same locations, and the value kept at each location has the
 * type the store typing gives for it. With `variant`, the values are typed
 * with that variant's rules.
 */
export function storeWellTyped(ctx: Ctx, storeTyping: StoreTyping, store: Store, opts: { variant?: string } = {}): StoreCheck {
  if (isUnknownVariant(opts?.variant)) return { ok: false, loc: "", message: unknownVariantMessage(opts.variant), condition: "unknown-variant" };
  const twice = repeatedLocation(store) ?? repeatedLocation(storeTyping);
  if (twice) return { ok: false, loc: twice, message: `The location \`${twice}\` is listed twice. A store and a store typing list each location once.`, condition: "repeats-location" };
  if (!isStoreTyping(storeTyping) || !isStore(store) || !isCtx(ctx)) return { ok: false, loc: "", message: "The store or its store typing is not filled in yet.", condition: "incomplete" };
  for (const cell of storeTyping)
    if (storeLookup(store, cell.loc) === null)
      return { ok: false, loc: cell.loc, message: `The store typing lists the location \`${cell.loc}\`, but the store has no cell there.` };
  for (const cell of store) {
    const want = storeTypingLookup(storeTyping, cell.loc);
    if (!want) return { ok: false, loc: cell.loc, message: `The store has a cell at \`${cell.loc}\`, but the store typing does not say what type of value it holds.` };
    const value = storeLookup(store, cell.loc)!;
    const got = typeOf(ctx, value, { storeTyping, variant: opts?.variant });
    if (!got.ok)
      return { ok: false, loc: cell.loc, message: `The value ${q(value)} kept at \`${cell.loc}\` has no type, so it cannot have the type ${ty(want)} that the store typing lists. ${got.message}` };
    if (!typeEq(got.type, want))
      return {
        ok: false,
        loc: cell.loc,
        message: `The store typing says \`${cell.loc}\` holds a value of type ${ty(want)}, but the value kept there, ${q(value)}, has type ${ty(got.type)}.`,
      };
  }
  return { ok: true };
}

export type InferredStoreTyping = { ok: true; storeTyping: StoreTyping } | { ok: false; loc: string; message: string; condition: string };

/**
 * Works out a store typing for a store: each cell gets the type of the value
 * kept in it. `opts.storeTyping` may give the types of some cells to start
 * from (the store typing before a step, say); those entries are kept as they
 * are and only the other cells are worked out. With `variant`, the values are
 * typed with that variant's rules.
 *
 * A value may mention other locations, so cells are typed in whatever order
 * works. It fails when a value has no type, and when cells refer to each
 * other in a circle (`l0 ↦ λx:Nat. (!l1) x, l1 ↦ λx:Nat. (!l0) x`): such a
 * store does have store typings, but none can be read off the values alone,
 * so give the type of one of the cells in `opts.storeTyping`. Never throws.
 */
export function inferStoreTyping(store: Store, opts: { storeTyping?: StoreTyping; variant?: string } = {}): InferredStoreTyping {
  if (isUnknownVariant(opts?.variant)) return { ok: false, loc: "", message: unknownVariantMessage(opts.variant), condition: "unknown-variant" };
  const known = opts?.storeTyping ?? [];
  const twice = repeatedLocation(store) ?? repeatedLocation(known);
  if (twice) return { ok: false, loc: twice, message: `The location \`${twice}\` is listed twice. A store and a store typing list each location once.`, condition: "repeats-location" };
  if (!isStore(store) || !isStoreTyping(known)) return { ok: false, loc: "", message: "The store is not filled in yet.", condition: "incomplete" };
  let sigma: StoreTyping = known;
  let waiting = store.filter((c) => storeTypingLookup(sigma, c.loc) === null);
  let trouble: { loc: string; value: Term; condition: string; message: string } | null = null;
  while (waiting.length) {
    const still: typeof waiting = [];
    trouble = null;
    for (const cell of waiting) {
      const r = typeOf([], cell.value, { storeTyping: sigma, variant: opts?.variant });
      if (r.ok) sigma = [...sigma, { loc: cell.loc, type: r.type }];
      else {
        still.push(cell);
        trouble ??= { loc: cell.loc, value: cell.value, condition: r.condition, message: r.message };
      }
    }
    if (still.length === waiting.length) break;
    waiting = still;
  }
  if (waiting.length && trouble) {
    const circle = trouble.condition === "location-in-store-typing";
    return {
      ok: false,
      loc: trouble.loc,
      condition: circle ? "needs-other-cells" : "ill-typed-value",
      message: circle
        ? `The type of the value ${q(trouble.value)} kept at \`${trouble.loc}\` cannot be read off the store alone. It mentions a location that is not in the store, or whose own type depends on this cell in turn.`
        : `The value ${q(trouble.value)} kept at \`${trouble.loc}\` has no type. ${trouble.message}`,
    };
  }
  // Listed in the order of the store, after any entries given for locations the store does not have.
  const inStore = new Set(store.map((c) => c.loc));
  return { ok: true, storeTyping: [...sigma.filter((c) => !inStore.has(c.loc)), ...store.map((c) => ({ loc: c.loc, type: storeTypingLookup(sigma, c.loc)! }))] };
}
