// Call-by-value small-step evaluation for `simple` (textbook, Figures 9-1, 11-2 to
// 11-12 and 13-1, with the arithmetic rules of §3.5). Types play no part in
// evaluation: annotations are carried along untouched.
//
// The judgment. With references (chapter 13) a term runs together with a
// STORE, the memory holding what each reference cell contains, and a step is
// `t | μ → t' | μ'`: the term t with the store μ becomes t' with the store μ'.
// A `Step` carries the two stores as optional fields; a missing one means the
// empty store, so a caller that never uses references can ignore stores
// altogether (`step(t)` starts from the empty store, and the steps of a term
// without references have no store fields at all).
//
// Where the rules live. Applications are stepped by `stepApp` (lambda
// calculus) and the arithmetic constructs by `stepArith`; neither knows about
// stores. Every other rule is an `EvalSpec` below: one description from which
// both the stepper here and the checkable rule (rules.ts) are derived, so the
// evaluator and the derivation checker cannot disagree. A rule that does not
// mention the store leaves it alone, and a rule with a premise passes on
// whatever its premise did to the store; that is decided in ONE place (`node`
// here, `withStore` in rules.ts), not rule by rule.
import { blameArith, notStuck, stepArith } from "../arith/eval";
import { fail, quote, stuckMessage, total, type Blame, type Classification, type Deriv, type Failure, type StepHost, type StepTex, type StuckExplanation } from "../derivation";
import { blameApp, MAX_EVAL_DEPTH, run, stepApp, type Evaluation as Outcome } from "../lambda/eval";
import { isFailure } from "../typing";
import { unknownVariantMessage } from "../variant";
import { alphaEq, app, depth, isValue, loc, size, subst, unit, wellFormed, type Term } from "./ast";
import { freshLoc, isStore, storeEq, storeLookup, storeSet, type Store } from "./context";
import type { Feature } from "./features";
import { print, printStore, STORE_MEANING } from "./syntax";
import { isUnknownVariant, simpleVariant, type SimpleVariant } from "./variants";

/** The evaluation judgment `t | μ → t' | μ'`. A missing store is the empty store. */
export interface Step {
  from: Term;
  to: Term;
  storeFrom?: Store;
  storeTo?: Store;
}
export type StepDeriv = Deriv<Step>;

const NONE: Store = [];
/** A judgment, with the stores left out when neither holds anything. */
export function makeStep(from: Term, to: Term, storeFrom: Store, storeTo: Store): Step {
  return storeFrom.length || storeTo.length ? { from, to, storeFrom, storeTo } : { from, to };
}

/** What the rules of this calculus can ask of the evaluator while it steps one term in one store. */
export interface SimpleStepHost extends StepHost<Term, StepDeriv> {
  /** The store the step starts from. */
  store: Store;
  isValue(t: Term): boolean;
  app(fn: Term, arg: Term): Term;
  subst(x: string, s: Term, t: Term): Term;
  /** A step by a rule with no premise that ends in `store`. */
  axiom(rule: string, from: Term, to: Term, store: Store): StepDeriv;
}

/**
 * A change to the stepping rules, used by the "break the rule" exercises: it
 * is asked first about every term and answers with a step, with null ("this
 * term cannot step"), or with undefined to leave the term to the usual rules.
 */
export type StepHook = (t: Term, h: SimpleStepHost) => StepDeriv | null | undefined;

// ---- The rules of chapters 11 and 13, each written once --------------------

const tt = (s: string) => String.raw`\texttt{${s}}`;
const q = (t: Term) => `\`${print(t)}\``;
const VALUE = "(A value is a finished answer, one that needs no more work.)";

interface SpecBase {
  name: string;
  feature: Feature;
  section: string;
  /** One plain sentence saying what the rule does. */
  summary: string;
  /** The construct the rule is for. */
  tag: Term["tag"];
  /** The shape of the left side, as the student would write it. */
  form: string;
  tex(j: StepTex): string;
}
/** A rule with no premise: the term itself is rewritten. */
export interface AxiomSpec extends SpecBase {
  kind: "axiom";
  /** What the right side is, in words: "the then part". */
  result: string;
  /**
   * The outcome of the rule on this term and store, null if the term does not
   * have the rule's shape, or the condition that keeps the rule from applying.
   * `store` is left out when the rule does not change the store.
   */
  reduce(t: Term, store: Store): { to: Term; store?: Store } | Failure | null;
  /** Whether the rule can change the store. The others must leave it exactly as it was. */
  changesStore?: boolean;
  /**
   * For a rule with more than one right answer (a new location may get any
   * unused name): the whole check of the right side and the store after the
   * step, used instead of a comparison with `reduce`.
   */
  accepts?(from: Term, storeFrom: Store, to: Term, storeTo: Store): Failure | null;
}
/** A rule with one premise: a part of the term takes a step and the rest is kept. */
export interface CongruenceSpec extends SpecBase {
  kind: "congruence";
  /** What the part that steps is, in words: "the part before the `;`". */
  part: string;
  /** The part that steps and how to put its replacement back, null if the term does not have the rule's shape, or a failed side condition. */
  focus(t: Term): { sub: Term; put(sub: Term): Term } | Failure | null;
}
export type EvalSpec = AxiomSpec | CongruenceSpec;

const SEC_SEQ = "§11.3";
const SEC_ASCRIBE = "§11.4, Figure 11-3";
const SEC_LET = "§11.5, Figure 11-4";
const SEC_PAIR = "§11.6, Figure 11-5";
// The sum rules are those of Figure 11-10, where `inl` and `inr` carry the sum type (`inl t as T`).
const SEC_SUM = "§11.9, Figure 11-10";
const SEC_FIX = "§11.11, Figure 11-12";
const SEC_REF = "§13.3, Figure 13-1";

/** The failure for a step that ends with the wrong store. */
export const storeResult = (want: Store, got: Store): Failure =>
  fail("store-result", `After this step the store should be \`${printStore(want)}\`. It is \`${printStore(got)}\`. ${STORE_MEANING}`);

const notValue = (condition: string, rule: string, what: string, t: Term) =>
  fail(condition, `${rule} only applies once ${what} is a value. ${q(t)} is not one yet: it can still be worked on. ${VALUE}`);

/** A rule with one premise: the part that `focus` selects takes a step. */
function inside(
  base: Omit<SpecBase, "tex"> & { part: string; lhs: string; sub: string },
  focus: CongruenceSpec["focus"],
): CongruenceSpec {
  const prime = (s: string) => s.replace("@", "'");
  return {
    ...base,
    kind: "congruence",
    focus,
    // `sub` is the part that steps; `@` in `lhs` marks where its prime goes on the right side.
    tex: (j) => String.raw`\dfrac{${j.any(base.sub, `${base.sub}'`)}}{${j.any(base.lhs.replace("@", ""), prime(base.lhs))}}`,
  };
}

export const EVAL_SPECS: readonly EvalSpec[] = [
  // ---- sequencing (§11.3) ----
  inside(
    {
      name: "E-Seq",
      feature: "seq",
      section: SEC_SEQ,
      tag: "seq",
      form: "t1; t2",
      part: "the part before the `;`",
      summary: "In `t1; t2` the first part is worked on first; the second part waits.",
      lhs: String.raw`t_1@;\, t_2`,
      sub: "t_1",
    },
    (t) => (t.tag === "seq" ? { sub: t.first, put: (s) => ({ ...t, first: s }) } : null),
  ),
  {
    kind: "axiom",
    name: "E-SeqNext",
    feature: "seq",
    section: SEC_SEQ,
    tag: "seq",
    form: "unit; t2",
    result: "the part after the `;`",
    summary: "Once the first part of `t1; t2` has finished as `unit`, it is dropped and the second part carries on.",
    tex: (j) => j.same(String.raw`${tt("unit")};\, t_2`, "t_2"),
    reduce: (t) => (t.tag === "seq" && t.first.tag === "unit" ? { to: t.second } : null),
  },
  // ---- ascription (Figure 11-3) ----
  {
    kind: "axiom",
    name: "E-Ascribe",
    feature: "ascribe",
    section: SEC_ASCRIBE,
    tag: "ascribe",
    form: "v1 as T",
    result: "the value without its `as T`",
    summary: "Once the term in `t as T` is a value, the `as T` has done its job (it was only a claim about the type) and is dropped.",
    tex: (j) => j.same(String.raw`v_1 ${tt(" as ")} T`, "v_1"),
    reduce: (t) => (t.tag !== "ascribe" ? null : isValue(t.t) ? { to: t.t } : notValue("ascribed-is-value", "E-Ascribe", "the term before `as`", t.t)),
  },
  inside(
    {
      name: "E-Ascribe1",
      feature: "ascribe",
      section: SEC_ASCRIBE,
      tag: "ascribe",
      form: "t1 as T",
      part: "the term before `as`",
      summary: "In `t as T`, the term is worked on and the `as T` is kept around it.",
      lhs: String.raw`t_1@ ${tt(" as ")} T`,
      sub: "t_1",
    },
    (t) => (t.tag === "ascribe" ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
  ),
  // ---- let (Figure 11-4) ----
  {
    kind: "axiom",
    name: "E-LetV",
    feature: "let",
    section: SEC_LET,
    tag: "let",
    form: "let x = v1 in t2",
    result: "the body with the value put in place of the variable",
    summary: "Once the term a `let` names is a value, that value is put in place of the variable throughout the body.",
    tex: (j) => j.same(String.raw`${tt("let ")} x = v_1 ${tt(" in ")} t_2`, String.raw`[x \mapsto v_1]\, t_2`),
    reduce: (t) =>
      t.tag !== "let" ? null : isValue(t.bound) ? { to: subst(t.name, t.bound, t.body) } : notValue("bound-is-value", "E-LetV", `the term that \`${t.name}\` stands for`, t.bound),
  },
  inside(
    {
      name: "E-Let",
      feature: "let",
      section: SEC_LET,
      tag: "let",
      form: "let x = t1 in t2",
      part: "the term being named (between `=` and `in`)",
      summary: "In `let x = t1 in t2`, the term `t1` is worked on first; the body waits.",
      lhs: String.raw`${tt("let ")} x = t_1@ ${tt(" in ")} t_2`,
      sub: "t_1",
    },
    (t) => (t.tag === "let" ? { sub: t.bound, put: (s) => ({ ...t, bound: s }) } : null),
  ),
  // ---- pairs (Figure 11-5) ----
  ...([1, 2] as const).flatMap((i): EvalSpec[] => {
    const which = i === 1 ? "first" : "second";
    return [
      {
        kind: "axiom",
        name: `E-PairBeta${i}`,
        feature: "pair",
        section: SEC_PAIR,
        tag: "proj",
        form: `{v1, v2}.${i}`,
        result: `the ${which} part of the pair`,
        summary: `Taking the ${which} part of a finished pair gives that part.`,
        tex: (j) => j.same(String.raw`\{v_1, v_2\}.${i}`, `v_${i}`),
        reduce(t) {
          if (t.tag !== "proj" || t.index !== i || t.t.tag !== "pair") return null;
          return isValue(t.t) ? { to: t.t[which] } : notValue("pair-is-value", `E-PairBeta${i}`, "the whole pair", t.t);
        },
      },
      inside(
        {
          name: `E-Proj${i}`,
          feature: "pair",
          section: SEC_PAIR,
          tag: "proj",
          form: `t1.${i}`,
          part: `the term before \`.${i}\``,
          summary: `In \`t.${i}\`, the term before the dot is worked on until it is a finished pair.`,
          lhs: `t_1@.${i}`,
          sub: "t_1",
        },
        (t) => (t.tag === "proj" && t.index === i ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
      ),
    ];
  }),
  inside(
    {
      name: "E-Pair1",
      feature: "pair",
      section: SEC_PAIR,
      tag: "pair",
      form: "{t1, t2}",
      part: "the first part of the pair",
      summary: "The first part of a pair is worked on first; the second part waits.",
      lhs: String.raw`\{t_1@, t_2\}`,
      sub: "t_1",
    },
    (t) => (t.tag === "pair" ? { sub: t.first, put: (s) => ({ ...t, first: s }) } : null),
  ),
  inside(
    {
      name: "E-Pair2",
      feature: "pair",
      section: SEC_PAIR,
      tag: "pair",
      form: "{v1, t2}",
      part: "the second part of the pair",
      summary: "Once the first part of a pair is a value, the second part is worked on.",
      lhs: String.raw`\{v_1, t_2@\}`,
      sub: "t_2",
    },
    (t) =>
      t.tag !== "pair"
        ? null
        : isValue(t.first)
          ? { sub: t.second, put: (s) => ({ ...t, second: s }) }
          : notValue("first-is-value", "E-Pair2", "the first part of the pair", t.first),
  ),
  // ---- sums (Figures 11-9 and 11-10) ----
  ...(["inl", "inr"] as const).flatMap((side): EvalSpec[] => {
    const Side = side === "inl" ? "Inl" : "Inr";
    const n = side === "inl" ? 1 : 2;
    return [
      {
        kind: "axiom",
        name: `E-Case${Side}`,
        feature: "sum",
        section: SEC_SUM,
        tag: "case",
        form: `case (${side} v0 as T0) of inl x1 ⇒ t1 | inr x2 ⇒ t2`,
        result: `the \`${side}\` branch with the value put in place of its variable`,
        summary: `A \`case\` on a value tagged \`${side}\` picks the \`${side}\` branch and puts the tagged value in place of that branch's variable.`,
        tex: (j) =>
          j.same(
            String.raw`${tt("case ")} (${tt(side + " ")} v_0 ${tt(" as ")} T_0) ${tt(" of inl ")} x_1 \Rightarrow t_1 \mid ${tt("inr ")} x_2 \Rightarrow t_2`,
            String.raw`[x_${n} \mapsto v_0]\, t_${n}`,
          ),
        reduce(t) {
          if (t.tag !== "case" || t.scrut.tag !== side) return null;
          if (!isValue(t.scrut.t)) return notValue("tagged-is-value", `E-Case${Side}`, `the term tagged \`${side}\``, t.scrut.t);
          return { to: side === "inl" ? subst(t.lname, t.scrut.t, t.lbody) : subst(t.rname, t.scrut.t, t.rbody) };
        },
      },
      inside(
        {
          name: `E-${Side}`,
          feature: "sum",
          section: SEC_SUM,
          tag: side,
          form: `${side} t1 as T2`,
          part: `the term after \`${side}\``,
          summary: `In \`${side} t as T\`, the term is worked on and the tag is kept around it.`,
          lhs: String.raw`${tt(side + " ")} t_1@ ${tt(" as ")} T_2`,
          sub: "t_1",
        },
        (t) => (t.tag === side ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
      ),
    ];
  }),
  inside(
    {
      name: "E-Case",
      feature: "sum",
      section: SEC_SUM,
      tag: "case",
      form: "case t0 of inl x1 ⇒ t1 | inr x2 ⇒ t2",
      part: "the term being examined (between `case` and `of`)",
      summary: "In a `case`, the term being examined is worked on first; the branches wait.",
      lhs: String.raw`${tt("case ")} t_0@ ${tt(" of inl ")} x_1 \Rightarrow t_1 \mid ${tt("inr ")} x_2 \Rightarrow t_2`,
      sub: "t_0",
    },
    (t) => (t.tag === "case" ? { sub: t.scrut, put: (s) => ({ ...t, scrut: s }) } : null),
  ),
  // ---- general recursion (Figure 11-12) ----
  {
    kind: "axiom",
    name: "E-FixBeta",
    feature: "fix",
    section: SEC_FIX,
    tag: "fix",
    form: "fix (λx:T1. t2)",
    result: "the function's body with the whole `fix` term put in place of its variable",
    summary:
      "`fix` applied to a function unfolds once: the result is the function's body, with the whole `fix` term put in place of its variable. That is how a definition gets to refer to itself.",
    tex: (j) =>
      j.same(String.raw`${tt("fix ")} (\lambda x{:}T_1.\, t_2)`, String.raw`[x \mapsto (${tt("fix ")} (\lambda x{:}T_1.\, t_2))]\, t_2`),
    reduce: (t) => (t.tag === "fix" && t.t.tag === "abs" ? { to: subst(t.t.param, t, t.t.body) } : null),
  },
  inside(
    {
      name: "E-Fix",
      feature: "fix",
      section: SEC_FIX,
      tag: "fix",
      form: "fix t1",
      part: "the term after `fix`",
      summary: "In `fix t`, the term is worked on until it is a function.",
      lhs: String.raw`${tt("fix ")} t_1@`,
      sub: "t_1",
    },
    (t) => (t.tag === "fix" ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
  ),
  // ---- references (Figure 13-1) ----
  {
    kind: "axiom",
    name: "E-RefV",
    feature: "ref",
    section: SEC_REF,
    tag: "ref",
    form: "ref v1",
    result: "a location that was not in the store before",
    summary:
      "`ref v` makes a new cell in the store (the memory of the running program), puts the value in it, and becomes the cell's location, a name such as `l0` that was not in use.",
    changesStore: true,
    tex: () => String.raw`\dfrac{l \notin \mathit{dom}(\mu)}{${tt("ref ")} v_1 \mid \mu \;\longrightarrow\; l \mid (\mu,\, l \mapsto v_1)}`,
    reduce(t, store) {
      if (t.tag !== "ref") return null;
      if (!isValue(t.t)) return notValue("ref-is-value", "E-RefV", "the term after `ref`", t.t);
      const name = freshLoc(store);
      return { to: loc(name), store: storeSet(store, name, t.t) };
    },
    accepts(from, storeFrom, to, storeTo) {
      if (from.tag !== "ref") return null;
      if (to.tag !== "loc")
        return fail("result", `After this step the right side should be the location of the new cell, written like \`${freshLoc(storeFrom)}\`. It is ${q(to)}.`);
      if (storeLookup(storeFrom, to.name) !== null)
        return fail("fresh-location", `The new cell needs a location that is not in the store yet. \`${to.name}\` is already there; \`${freshLoc(storeFrom)}\` is free.`);
      const want = storeSet(storeFrom, to.name, from.t);
      return storeEq(storeTo, want) ? null : storeResult(want, storeTo);
    },
  },
  inside(
    {
      name: "E-Ref",
      feature: "ref",
      section: SEC_REF,
      tag: "ref",
      form: "ref t1",
      part: "the term after `ref`",
      summary: "In `ref t`, the term is worked on until it is a value; only then is the new cell made.",
      lhs: String.raw`${tt("ref ")} t_1@`,
      sub: "t_1",
    },
    (t) => (t.tag === "ref" ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
  ),
  {
    kind: "axiom",
    name: "E-DerefLoc",
    feature: "ref",
    section: SEC_REF,
    tag: "deref",
    form: "!l",
    result: "the value the store holds at that location",
    summary: "`!l` looks up the location `l` in the store and becomes the value kept there. The store does not change.",
    tex: () => String.raw`\dfrac{\mu(l) = v}{!l \mid \mu \;\longrightarrow\; v \mid \mu}`,
    reduce(t, store) {
      if (t.tag !== "deref" || t.t.tag !== "loc") return null;
      const value = storeLookup(store, t.t.name);
      return value ? { to: value } : fail("location-in-store", `The store has nothing at the location \`${t.t.name}\`, so there is no value to read.`);
    },
  },
  inside(
    {
      name: "E-Deref",
      feature: "ref",
      section: SEC_REF,
      tag: "deref",
      form: "!t1",
      part: "the term after `!`",
      summary: "In `!t`, the term is worked on until it is a location.",
      lhs: "!t_1@",
      sub: "t_1",
    },
    (t) => (t.tag === "deref" ? { sub: t.t, put: (s) => ({ ...t, t: s }) } : null),
  ),
  {
    kind: "axiom",
    name: "E-Assign",
    feature: "ref",
    section: SEC_REF,
    tag: "assign",
    form: "l := v2",
    result: "`unit`",
    summary: "`l := v` replaces what the store holds at the location `l` by the value `v`. The assignment itself becomes `unit`, a value that carries no information.",
    changesStore: true,
    // The book's figure leaves "l is in the store" unsaid. The checker asks for it, so the rule as shown says it too.
    tex: () => String.raw`\dfrac{l \in \mathit{dom}(\mu)}{l := v_2 \mid \mu \;\longrightarrow\; ${tt("unit")} \mid [l \mapsto v_2]\,\mu}`,
    reduce(t, store) {
      if (t.tag !== "assign" || t.target.tag !== "loc") return null;
      if (!isValue(t.value)) return notValue("assigned-is-value", "E-Assign", "the term after `:=`", t.value);
      if (storeLookup(store, t.target.name) === null)
        return fail("location-in-store", `The store has no cell at the location \`${t.target.name}\`, so there is nothing to overwrite.`);
      return { to: unit, store: storeSet(store, t.target.name, t.value) };
    },
  },
  inside(
    {
      name: "E-Assign1",
      feature: "ref",
      section: SEC_REF,
      tag: "assign",
      form: "t1 := t2",
      part: "the term before `:=`",
      summary: "In `t1 := t2`, the left side is worked on first, until it is a location.",
      lhs: "t_1@ := t_2",
      sub: "t_1",
    },
    (t) => (t.tag === "assign" ? { sub: t.target, put: (s) => ({ ...t, target: s }) } : null),
  ),
  inside(
    {
      name: "E-Assign2",
      feature: "ref",
      section: SEC_REF,
      tag: "assign",
      form: "v1 := t2",
      part: "the term after `:=`",
      summary: "Once the left side of `:=` is a value, the right side is worked on.",
      lhs: "v_1 := t_2@",
      sub: "t_2",
    },
    (t) =>
      t.tag !== "assign"
        ? null
        : isValue(t.target)
          ? { sub: t.value, put: (s) => ({ ...t, value: s }) }
          : notValue("target-is-value", "E-Assign2", "the term before `:=`", t.target),
  ),
];

/** The rules for each construct, in the order they are tried. `changed`, if given, takes the place of the rule of the same name. */
function specTable(changed?: EvalSpec): ReadonlyMap<string, EvalSpec[]> {
  const table = new Map<string, EvalSpec[]>();
  for (const usual of EVAL_SPECS) {
    const s = changed && changed.name === usual.name ? changed : usual;
    table.set(s.tag, [...(table.get(s.tag) ?? []), s]);
  }
  return table;
}
const STANDARD_SPECS = specTable();

/** The description of the evaluation rule a variant changes (see `SimpleVariant.evalSpec`), or undefined. */
export function changedSpec(v: SimpleVariant | undefined): EvalSpec | undefined {
  const usual = v?.evalSpec && EVAL_SPECS.find((s) => s.name === v.rule);
  return usual ? v!.evalSpec!(usual) : undefined;
}

/** The step a chapter 11 or 13 construct can take, or null. */
function stepSpecs(t: Term, h: SimpleStepHost, specs: ReadonlyMap<string, EvalSpec[]>): StepDeriv | null {
  for (const spec of specs.get(t.tag) ?? []) {
    if (spec.kind === "axiom") {
      const r = spec.reduce(t, h.store);
      if (r && !isFailure(r)) return h.axiom(spec.name, t, r.to, r.store ?? h.store);
    } else {
      const f = spec.focus(t);
      const p = f && !isFailure(f) ? h.step(f.sub) : null;
      if (f && !isFailure(f) && p) return h.node(spec.name, t, f.put(h.result(p)), p);
    }
  }
  return null;
}

// ---- The evaluator ----------------------------------------------------------

/** The one-step function, with an optional change to its rules. Each call builds the host for its store. */
function stepper(hook: StepHook | undefined, specs: ReadonlyMap<string, EvalSpec[]>): (t: Term, store: Store) => StepDeriv | null {
  return (t, store) => {
    const host: SimpleStepHost = {
      store,
      step: go,
      result: (d) => d.conclusion.to,
      // A rule with a premise ends in whatever store its premise ends in; any other rule leaves the store alone.
      node: (rule, from, to, premise) => ({
        rule,
        conclusion: makeStep(from, to, store, premise ? (premise.conclusion.storeTo ?? NONE) : store),
        premises: premise ? [premise] : [],
      }),
      axiom: (rule, from, to, storeTo) => ({ rule, conclusion: makeStep(from, to, store, storeTo), premises: [] }),
      isValue,
      app,
      subst,
    };
    // The hook is asked about EVERY term the evaluator looks at, not only the outermost one.
    function go(t: Term): StepDeriv | null {
      const changed = hook?.(t, host);
      if (changed !== undefined) return changed;
      return stepApp(t, host) ?? stepArith(t, host) ?? stepSpecs(t, host, specs);
    }
    return go(t);
  };
}
type Stepper = ReturnType<typeof stepper>;
const steppers = new Map<string | undefined, { run: Stepper; specs: ReadonlyMap<string, EvalSpec[]> }>();
/** The one-step function and rule descriptions for the standard rules or a variant; null for an unknown variant id. */
function machineFor(variant: string | undefined): { run: Stepper; specs: ReadonlyMap<string, EvalSpec[]> } | null {
  if (isUnknownVariant(variant)) return null;
  const v = simpleVariant(variant);
  let m = steppers.get(v?.id);
  if (!m) {
    const changed = changedSpec(v);
    const specs = changed ? specTable(changed) : STANDARD_SPECS;
    steppers.set(v?.id, (m = { run: stepper(v?.step, specs), specs }));
  }
  return m;
}

export interface EvalOptions {
  /** The store to start from. Empty when left out. */
  store?: Store;
  /**
   * The id of a "break the rule" variant (see variants.ts): use its changed
   * evaluation rule. An id that names no variant of this calculus is never
   * read as "the standard rules": `step` then gives null, `evaluate` the
   * outcome "unknown-variant", and the checkers the condition "unknown-variant".
   */
  variant?: string;
}

/**
 * The derivation of the one step t can take in the given store, or null if t
 * cannot step. Never throws: also null for something that is not a complete
 * term (or store), and for a term nested thousands deep, too deep to work on
 * (neither the parser nor `evaluate` ever produces one).
 */
export function step(t: Term, opts: EvalOptions = {}): StepDeriv | null {
  const m = machineFor(opts?.variant);
  const store = opts?.store ?? NONE;
  if (!m || !wellFormed(t) || !isStore(store)) return null;
  return total(
    () => m.run(t, store),
    () => null,
  );
}

/**
 * A value (a finished answer), a term that can step, or a stuck term: one that
 * is not finished and yet has no rule to step by, like `succ true` or `0 0`.
 * Something that is not a complete term counts as stuck; check with
 * `wellFormed` first to tell the two apart.
 */
export function classify(t: Term, opts: EvalOptions = {}): Classification {
  if (!wellFormed(t)) return "stuck";
  return isValue(t) ? "value" : step(t, opts) ? "steps" : "stuck";
}

export interface Evaluation {
  /** One derivation per step taken, in order. */
  steps: StepDeriv[];
  final: Term;
  /** The store at the end. */
  store: Store;
  /** "unknown-variant": the variant id names no variant of this calculus, so nothing was run. */
  outcome: Outcome["outcome"] | "unknown-variant";
}

/**
 * Runs t for at most `fuel` steps, stopping early ("too-large") if the term
 * and store together grow beyond `maxSize` nodes or nest deeper than
 * `maxDepth`. A term that has a type and does not use `fix` always reaches a
 * value; with `fix`, or without a type, a term may run for ever or get stuck.
 * Never throws: something that is not a complete term is reported as stuck.
 */
export function evaluate(t: Term, fuel = 1_000, maxSize = 20_000, opts: EvalOptions & { maxDepth?: number } = {}): Evaluation {
  interface State {
    term: Term;
    store: Store;
  }
  const m = machineFor(opts?.variant);
  const start = opts?.store ?? NONE;
  if (!m) return { steps: [], final: t, store: NONE, outcome: "unknown-variant" };
  if (!wellFormed(t) || !isStore(start)) return { steps: [], final: t, store: NONE, outcome: "stuck" };
  // A value stays in the store as the same object from step to step, so its size and depth are worked out once.
  // That keeps a long run that fills the store from measuring the whole store again at every step.
  const remember = (f: (t: Term) => number) => {
    const known = new WeakMap<Term, number>();
    return (x: Term): number => {
      let n = known.get(x);
      if (n === undefined) known.set(x, (n = f(x)));
      return n;
    };
  };
  // Most steps leave the store alone (the same list object), so the measure of a store is remembered too.
  const measure = (f: (t: Term) => number, join: (a: number, b: number) => number) => {
    const of = remember(f);
    const ofStore = new WeakMap<Store, number>();
    return (st: State) => {
      let n = ofStore.get(st.store);
      if (n === undefined) ofStore.set(st.store, (n = st.store.reduce((k, c) => join(k, of(c.value)), 0)));
      return join(n, f(st.term));
    };
  };
  const r = run<State, StepDeriv>(
    { term: t, store: start },
    {
      step: (st) => m.run(st.term, st.store),
      result: (d) => ({ term: d.conclusion.to, store: d.conclusion.storeTo ?? NONE }),
      isValue: (st) => isValue(st.term),
      size: measure(size, (a, b) => a + b),
      depth: measure(depth, Math.max),
    },
    fuel,
    maxSize,
    opts?.maxDepth ?? MAX_EVAL_DEPTH,
  );
  return { steps: r.steps, final: r.final.term, store: r.final.store, outcome: r.outcome };
}

// ---- Why a term is stuck ----------------------------------------------------

const qq = (t: Term) => quote(print(t));

/**
 * Says in plain words why a stuck term is stuck in the given store: which
 * part of it would have to be worked on next, which rules are for that part,
 * and what each of them needs that is not there. For a term that is not stuck
 * it says so (`kind` tells the cases apart). Never throws.
 */
export function explainStuck(t: Term, opts: EvalOptions = {}): StuckExplanation<Term> {
  const m = machineFor(opts?.variant);
  if (!m) return { kind: "unknown-variant", at: null, rules: [], message: unknownVariantMessage(opts.variant) };
  const store = opts?.store ?? NONE;
  if (!wellFormed(t) || !isStore(store)) return notStuck("not-a-term", "");
  const v = simpleVariant(opts?.variant);
  // The variant's hook is only asked whether it leaves a term without a rule (it answers null).
  const made = (rule: string, from: Term, to: Term): StepDeriv => ({ rule, conclusion: { from, to }, premises: [] });
  const asker: SimpleStepHost = { store, step: () => null, result: (d) => d.conclusion.to, node: made, axiom: made, isValue, app, subst };
  const removed = (x: Term): boolean => !!v?.step && v.step(x, asker) === null;

  function blame(x: Term): Blame<Term> {
    if (removed(x)) return { at: x, rules: [v!.rule], why: `That is the effect of the changed rules. ${v!.description}` };
    return (
      blameApp(x, { blame, isValue, q: qq, lambda: "λx:T. …" }) ??
      blameArith(x, { blame, isValue, q: qq }) ??
      blameSpecs(x) ?? { at: x, rules: [], why: "No rule applies to it." }
    );
  }
  /** The same for a construct of chapters 11 and 13, read off the descriptions of its rules. */
  function blameSpecs(x: Term): Blame<Term> | null {
    const specs = (m!.specs.get(x.tag) ?? []).filter((s) => x.tag !== "proj" || s.name.endsWith(String(x.index)));
    if (!specs.length) return null;
    // The part a congruence rule would work on comes first: if it is not finished, the trouble is inside it.
    for (const s of specs) {
      const f = s.kind === "congruence" ? s.focus(x) : null;
      if (f && !isFailure(f) && !isValue(f.sub)) return blame(f.sub);
    }
    const why = specs.map((s) => {
      if (s.kind === "axiom") {
        const r = s.reduce(x, store);
        if (!r || !isFailure(r)) return `${s.name} needs a term that looks like \`${s.form}\`.`;
        return r.message.startsWith(s.name) ? r.message : `${s.name} does not apply here. ${r.message}`;
      }
      const f = s.focus(x);
      if (!f) return `${s.name} needs a term that looks like \`${s.form}\`.`;
      return isFailure(f) ? f.message : `${s.name} needs ${s.part} to take a step, and ${qq(f.sub)} is a value, so it cannot.`;
    });
    return { at: x, rules: specs.map((s) => s.name), why: why.join(" ") };
  }

  return total(
    (): StuckExplanation<Term> => {
      if (isValue(t)) return notStuck("value", qq(t));
      const d = m.run(t, store);
      return d ? notStuck("steps", qq(t), d.rule) : stuckMessage(t, blame(t), qq, alphaEq);
    },
    () => notStuck("too-large", ""),
  );
}
