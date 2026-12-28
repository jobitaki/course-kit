// Grading for the exercise kinds that are not derivations. Every verdict
// comes from the core: this file only asks it and puts the answer in words.
// No React.
import * as arith from "../core/arith";
import * as lambda from "../core/lambda";
import * as simple from "../core/simple";
import { findViolation, getVariant, type Property, type VariantInfo } from "../core/variants";
import type { Classification } from "../core/derivation";
import type { Exercise } from "../course/types";
import type { ShortCheck } from "./types";
import { pending, type Graded } from "../app/exercises/verdict";
import { langOps, ruleOf, type AnyRule, type LangOps, type Opaque } from "./lang";

// ---- Step a term ---------------------------------------------------------------

/** Where a run has got to. */
export interface StepState {
  term: Opaque;
  store?: Opaque;
}

export type StepAnswer = { kind: "step"; to: string; rule: string; storeTo?: string } | { kind: "value" } | { kind: "stuck" };

export interface StepGraded extends Graded {
  /** After a right "it steps" answer: where the run is now. */
  next?: StepState;
  /** After a right "value" or "stuck" answer: the run is over. */
  end?: "value" | "stuck";
}

/** A term as it is asked about: with its store after a bar when the question gives one (`!l0 | l0 ↦ 5`, `ref 0 | ∅`). */
export const withStore = (term: string, store?: string): string => (store === undefined ? term : `${term} | ${store.trim() || "∅"}`);

/** A term in a run as text, with its store after a bar when the language has one and the run carries it. */
export const shownState = (ops: LangOps, state: StepState): string => (ops.hasStore && state.store !== undefined ? withStore(ops.print(state.term), ops.printStore(state.store)) : ops.print(state.term));

export function gradeStep(ops: LangOps, state: StepState, answer: StepAnswer): StepGraded {
  const actual = ops.classify(state.term, state.store);
  // With a store the term is named with it: whether `!l0` steps depends on what the store holds.
  const shown = `\`${shownState(ops, state)}\``;
  if (answer.kind !== "step") {
    // The reason is the core's own account of the term (`explainStuck`), so it is about this term and not a general reminder.
    const why = ops.explain(state.term, state.store);
    if (answer.kind === actual) return { ok: true, message: why.message, end: answer.kind };
    if (answer.kind === "value") {
      // Never the name of the rule it steps by: that is the next thing the student is asked for.
      if (actual === "steps") return { ok: false, message: `${shown} is not a finished answer yet: a rule still applies to it, so it can take a step. Find the part that has to be worked on next.` };
      return { ok: false, message: `It is not a value. ${why.message}` };
    }
    if (actual === "value") return { ok: false, message: why.message };
    return {
      ok: false,
      message: `${shown} is not stuck: a rule applies to it, so it can take a step. A stuck term is one that is not a value and that no rule applies to.`,
    };
  }
  const to = ops.parse(answer.to);
  if (!to.ok) return pending(answer.to.trim() ? `The next term does not read as a term yet. ${to.message}` : "Say which term this one steps to.");
  if (!answer.rule) return pending("Choose the rule for this step.");
  let storeTo: Opaque | undefined;
  if (ops.hasStore && answer.storeTo !== undefined) {
    const s = ops.parseStore(answer.storeTo);
    if (!s.ok) return pending(`The store after the step does not read yet. ${s.message}`);
    storeTo = s.value;
  }
  const v = ops.claim(state.term, to.value, answer.rule, state.store, storeTo);
  const real = ops.step(state.term, state.store);
  if (!v.ok) {
    // Term and rule right, store wrong: say so without printing the store the step really ends with (that is the answer).
    if (storeTo !== undefined && real && ops.claim(state.term, to.value, answer.rule, state.store, real.store).ok)
      return {
        ok: false,
        message:
          "The term and the rule are right, but the store after the step is not. Ask which cell this step makes or overwrites, if any, and what it then holds. Every other cell stays as it was.",
      };
    return { ok: false, message: v.message };
  }
  return {
    ok: true,
    message: `Right: ${shown} ⟶ \`${ops.print(to.value)}\` by ${v.rule}.`,
    next: { term: to.value, ...(ops.hasStore ? { store: storeTo ?? real?.store } : {}) },
  };
}

/** A small number from a string, the same every time, for putting choices in an order that is not always "right answer first". */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * The terms offered as "the next term" in a multiple-choice step: the right
 * one (when the term steps) among plausible wrong ones. The wrong ones are
 * made from the term itself: a step taken in the wrong place, a part of the
 * term, a step too far, and the term unchanged.
 */
export function stepChoices(ops: LangOps, state: StepState, max = 4): string[] {
  const { term, store } = state;
  const real = ops.step(term, store);
  const pool: Opaque[] = [];
  const parts = ops.parts(term);
  // A step in the wrong place: some part steps on its own, though it is not that part's turn.
  parts.forEach((p, i) => {
    const d = ops.step(p, store);
    if (d) pool.push(ops.rebuild(term, parts.map((x, k) => (k === i ? d.to : x))));
  });
  // A part of the term, or a part of a part (a function's body with nothing put in).
  for (const p of parts) pool.push(p, ...ops.parts(p));
  // A step too far.
  if (real) {
    const second = ops.step(real.to, real.store);
    if (second) pool.push(second.to);
  }
  pool.push(term);
  const picked: Opaque[] = real ? [real.to] : [];
  for (const c of pool) {
    if (picked.length >= max) break;
    if (!picked.some((p) => ops.same(p, c))) picked.push(c);
  }
  const texts = [...new Set(picked.map((t) => ops.print(t)))];
  const seed = hash(ops.print(term));
  return texts
    .map((text, i) => ({ text, key: hash(`${seed}:${text}`) + i }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.text);
}

/** The whole run of a term as text, for the professor once the exercise is finished. */
export function runText(ops: LangOps, term: string, store?: string, limit = 30): string {
  const t = ops.parse(term);
  if (!t.ok) return "";
  const s = store !== undefined ? ops.parseStore(store) : null;
  let state: StepState = { term: t.value, store: s?.ok ? s.value : undefined };
  const lines: string[] = [];
  for (let i = 0; i < limit; i++) {
    const d = ops.step(state.term, state.store);
    if (!d) break;
    const next: StepState = { term: d.to, store: d.store };
    lines.push(`${shownState(ops, state)} ⟶ ${shownState(ops, next)}   by ${d.rule}`);
    state = next;
  }
  const end = ops.classify(state.term, state.store);
  lines.push(`${shownState(ops, state)} is ${end === "value" ? "a value" : end === "stuck" ? "stuck" : "not finished (the run goes on)"}.`);
  return lines.join("\n");
}

// ---- Classify --------------------------------------------------------------------

export const CLASS_LABEL: Record<Classification, string> = { value: "A value", steps: "Can take a step", stuck: "Stuck" };

const NOT_THAT: Record<Classification, string> = { value: "It is not a value.", steps: "It cannot take a step.", stuck: "It is not stuck." };

/** What a wrong answer is told while the term can still be tried again: that it is wrong and what to check, never which answer is right. */
const TRY_AGAIN: Record<Classification, string> = {
  value: "It is not a value. Check it against the list of values, then ask whether any rule applies to it.",
  steps: "It cannot take a step: no rule applies to it. So is it a finished answer, or not?",
  stuck: "It is not stuck. A stuck term is not a value and no rule applies to it. One of those two is not so here.",
};

export interface ClassifyGraded extends Graded {
  actual: Classification;
  /** For a wrong answer: what to say while the student may still try again. It does not give the answer away. */
  nudge: string;
}

export function gradeClassify(ops: LangOps, item: { term: string; store?: string }, answer: Classification): ClassifyGraded {
  const t = ops.parse(item.term);
  if (!t.ok) return { ok: false, pending: true, actual: "stuck", message: t.message, nudge: t.message };
  const s = item.store !== undefined ? ops.parseStore(item.store) : null;
  const store = s?.ok ? s.value : undefined;
  const actual = ops.classify(t.value, store);
  // The explanation is the core's: why it is stuck, which rule lets it step, or that it is a value.
  // With a store the answer depends on it (the same `!l0` is stuck in one store and steps in another), so the explanation names it.
  const told = ops.explain(t.value, store).message;
  const why = item.store !== undefined ? `With the store \`${item.store.trim() || "∅"}\`: ${told}` : told;
  return { ok: answer === actual, actual, message: answer === actual ? why : `${NOT_THAT[answer]} ${why}`, nudge: answer === actual ? why : TRY_AGAIN[answer] };
}

// ---- Type it -----------------------------------------------------------------------

export type TypeAnswer = { kind: "type"; text: string } | { kind: "none" };

export function gradeType(ops: LangOps, ex: { term: string; ctx?: string }, answer: TypeAnswer): Graded {
  const t = ops.parse(ex.term);
  if (!t.ok || !ops.typeOf || !ops.parseType || !ops.sameType) return { ok: false, message: "This exercise is not set up properly: its term does not read or its language has no types." };
  const real = ops.typeOf(t.value, ex.ctx);
  const shown = `\`${ops.print(t.value)}\``;
  if (answer.kind === "none") {
    if (!real.ok) return { ok: true, message: `Right: the typing rules give ${shown} no type. ${real.message ?? ""}`.trim() };
    return { ok: false, message: `The typing rules do give ${shown} a type. Type its parts first, from the inside out, and see what each rule concludes.` };
  }
  const mine = ops.parseType(answer.text);
  if (!mine.ok) return pending(answer.text.trim() ? `That does not read as a type yet. ${mine.message}` : "Write a type, or choose \"It has no type\".");
  if (real.ok && ops.sameType(mine.value, real.value)) return { ok: true, message: `Right: ${shown} has type \`${real.type}\`.` };
  return {
    ok: false,
    message: `The typing rules do not give ${shown} that type. Either they give it a different type or they give it none. Type its parts first, from the inside out.`,
  };
}

// ---- Break the rule ------------------------------------------------------------------

export const PROPERTY_LABEL: Record<Property, string> = { progress: "Progress", preservation: "Preservation" };
export const PROPERTY_MEANING: Record<Property, string> = {
  progress: "A term that has a type and has no free variables is never stuck: it is a value, or it can take a step.",
  preservation: "When a term that has a type takes a step, the term it steps to has that same type.",
};

export type BreakOutcome = "shows" | "other-property" | "fine" | "ill-typed" | "not-closed" | "not-a-term" | "too-large" | "unknown-variant";

export interface BreakGraded extends Graded {
  outcome: BreakOutcome;
}

/** Reads a term in the language a variant is set in. */
export function parseForVariant(v: VariantInfo, src: string) {
  return v.calculus === "tyarith" ? arith.parse(src) : simple.parse(src, { features: v.features });
}

export function gradeBreak(variantId: string, property: Property | null, src: string): BreakGraded {
  const v = getVariant(variantId);
  if (!v) return { ok: false, outcome: "unknown-variant", message: "This exercise is not set up properly: its rule change is not known." };
  if (!property) return { ok: false, pending: true, outcome: "not-a-term", message: "First say which property the changed rule breaks." };
  const t = parseForVariant(v, src);
  if (!t.ok) return { ok: false, pending: true, outcome: "not-a-term", message: src.trim() ? `Your term does not read as a term yet. ${t.message}` : "Write a term that shows the failure." };
  const found = findViolation(v.id, t.value as simple.Term);
  if (found.kind === property) return { ok: true, outcome: "shows", message: `Yes, this term shows that ${property} fails. ${found.explanation}` };
  if (found.kind !== "none") {
    const also = v.breaks.includes(property) ? ` The changed rule breaks ${property} as well, but this term does not show it.` : "";
    return {
      ok: false,
      outcome: "other-property",
      message: `This term does show a failure, but of ${found.kind}, not of ${property}. ${found.explanation}${also} Change the property you chose, or look for another term.`,
    };
  }
  switch (found.why) {
    case "ill-typed":
      return {
        ok: false,
        outcome: "ill-typed",
        // The reason itself says that the term has no type and why that matters; it is not said twice.
        message: `It is not a counterexample. ${found.reason}`,
      };
    case "value":
    case "out-of-steps":
      return { ok: false, outcome: "fine", message: `This term is fine under the changed rule, so it is not a counterexample. ${found.reason}` };
    case "not-closed":
      return { ok: false, outcome: "not-closed", message: found.reason };
    case "too-large":
      return { ok: false, pending: true, outcome: "too-large", message: found.reason };
    case "unknown-variant":
      return { ok: false, outcome: "unknown-variant", message: found.reason };
    default:
      return { ok: false, outcome: "not-a-term", message: found.reason };
  }
}

export interface RuleComparison {
  variant: VariantInfo;
  /** Which table the rule is in. */
  table: "evaluation" | "typing";
  /** The rule as the book has it. Null when the variant adds a rule that the book does not have. */
  standard: AnyRule | null;
  /** The rule under the variant. Null when the variant removes it. */
  changed: AnyRule | null;
}

/** The standard rule and the changed rule of a variant, from the core's variant-aware rule tables. */
export function ruleComparison(variantId: string): RuleComparison | null {
  const v = getVariant(variantId);
  if (!v) return null;
  const base = langOps(v.calculus === "tyarith" ? { calculus: "tyarith" } : { calculus: "simple", features: v.features });
  const broken = langOps(v.calculus === "tyarith" ? { calculus: "tyarith", variant: v.id } : { calculus: "simple", features: v.features, variant: v.id });
  const inTyping = !!(ruleOf(base.typing!.rules, v.rule) ?? ruleOf(broken.typing!.rules, v.rule));
  const pick = (ops: LangOps) => ruleOf(inTyping ? ops.typing!.rules : ops.eval.rules, v.rule);
  return { variant: v, table: inTyping ? "typing" : "evaluation", standard: pick(base), changed: pick(broken) };
}

// ---- Short answers ---------------------------------------------------------------------

export function gradeShort(check: ShortCheck, answer: string): Graded {
  if (!answer.trim()) return pending("Write your answer first.");
  if (check.is === "free") {
    const t = lambda.parse(check.term);
    if (!t.ok) return { ok: false, message: "This exercise is not set up properly." };
    const want = lambda.freeVars(t.value);
    const text = answer.trim().replace(/^\{|\}$/g, "").replace(/[.]$/, "");
    const none = /^(none|no|nothing|∅|empty|-)?$/i.test(text.trim());
    const names = none ? [] : text.split(/[\s,;]+|\band\b/).filter(Boolean);
    const bad = names.find((n) => !/^[a-z][A-Za-z0-9']*$/.test(n));
    if (bad) return pending(`List variable names with commas between them, for example \`x, y\`, or write \`none\`. \`${bad.slice(0, 20)}\` is not a variable name.`);
    const got = new Set(names);
    const extra = [...got].filter((n) => !want.has(n));
    const missing = [...want].filter((n) => !got.has(n));
    if (extra.length === 0 && missing.length === 0)
      return { ok: true, message: want.size === 0 ? "Right: every variable in it is bound, so the term is closed." : `Right: the free ${want.size === 1 ? "variable is" : "variables are"} ${[...want].sort().join(", ")}.` };
    if (extra.length > 0) {
      const used = new Set<string>();
      const walk = (x: lambda.Term): void => void (x.tag === "var" ? used.add(x.name) : x.tag === "abs" ? walk(x.body) : (walk(x.fn), walk(x.arg)));
      walk(t.value);
      const e = extra[0]!;
      return {
        ok: false,
        message: used.has(e)
          ? `\`${e}\` is not free in this term. Every use of it sits inside a function whose parameter is \`${e}\`.`
          : `\`${e}\` is not used as a variable anywhere in this term.`,
      };
    }
    return { ok: false, message: "Every name you listed is free, but at least one free variable is missing. Check each use of each name against the λs around it." };
  }
  if (check.is === "subst") {
    const [s, t, mine] = [lambda.parse(check.s), lambda.parse(check.t), lambda.parse(answer)];
    if (!s.ok || !t.ok) return { ok: false, message: "This exercise is not set up properly." };
    if (!mine.ok) return pending(`Your answer does not read as a term yet. ${mine.message}`);
    const want = lambda.subst(check.x, s.value, t.value);
    if (lambda.alphaEq(mine.value, want)) return { ok: true, message: `Right: [${check.x} ↦ ${lambda.print(s.value)}] ${lambda.print(t.value)} is \`${lambda.print(mine.value)}\`.` };
    // The two usual slips, each recognised by doing the wrong thing on purpose and comparing.
    if (lambda.alphaEq(mine.value, blindSubst(check.x, s.value, t.value)))
      return { ok: false, message: `A free variable of the term going in has been captured: it now sits under a λ with its own name and has become that function's parameter. Rename that parameter first.` };
    if (lambda.alphaEq(mine.value, t.value)) return { ok: false, message: `Nothing has been replaced. Find the free uses of \`${check.x}\` and put the new term there.` };
    return { ok: false, message: `That is not the term you get. Replace each free use of \`${check.x}\`, and only those: a use inside a function whose own parameter is \`${check.x}\` stays as it is.` };
  }
  if (check.is === "truth") return gradeTruth(check, answer);
  const ops = langOps(check.lang);
  const [want, mine] = [ops.parse(check.term), ops.parse(answer)];
  if (!want.ok) return { ok: false, message: "This exercise is not set up properly." };
  if (!mine.ok) return pending(`Your answer does not read as a term yet. ${mine.message}`);
  // The reader takes `2` as shorthand for `succ (succ 0)`. Where the point is to write the `succ`s, a digit is sent back, not marked wrong.
  if (check.noNumerals && /(^|[^A-Za-z0-9_'])(0*[1-9][0-9]*|0[0-9]+)(?![A-Za-z0-9_'])/.test(answer))
    return pending("Here the number is to be written out with `succ`, not as a digit. The only digit to use is `0`.");
  return ops.same(mine.value, want.value)
    ? { ok: true, message: `Right: \`${ops.print(mine.value)}\`.` }
    : { ok: false, message: `\`${ops.print(mine.value)}\` is a term, but not the one asked for. Read the description again, one piece at a time.` };
}

// The two truth values as functions, and two closed values that cannot be mistaken for each other or for them.
const TRU = "λt. λf. t";
const FLS = "λt. λf. f";
const PROBES = ["λp. λq. λr. p", "λp. λq. λr. r"] as const;

/** What a function of truth values gives for one row of inputs: 0 for tru, 1 for fls, null when it gives neither (or does not finish). */
function truthOf(fn: lambda.Term, row: readonly boolean[]): 0 | 1 | null {
  const read = (src: string): lambda.Term => (lambda.parse(src) as { ok: true; value: lambda.Term }).value;
  let t = fn;
  for (const b of row) t = lambda.app(t, read(b ? TRU : FLS));
  // A truth value is known by what it does: handed two things, it gives back the first or the second.
  const probes = PROBES.map(read);
  for (const p of probes) t = lambda.app(t, p);
  const e = lambda.evaluate(t, 500);
  if (e.outcome !== "value") return null;
  const at = probes.findIndex((p) => lambda.alphaEq(e.final, p));
  return at === 0 ? 0 : at === 1 ? 1 : null;
}

/** Every row of inputs for a function of `n` truth values. */
const truthRows = (n: number): boolean[][] => (n <= 0 ? [[]] : truthRows(n - 1).flatMap((r) => [[...r, true], [...r, false]]));

/**
 * A function of truth values, judged by what it does and not by how it is
 * written: on every row of inputs it must give the same truth value as the
 * exercise's own term does when the core runs both.
 */
function gradeTruth(check: Extract<ShortCheck, { is: "truth" }>, answer: string): Graded {
  const [want, mine] = [lambda.parse(check.term), lambda.parse(answer)];
  if (!want.ok) return { ok: false, message: "This exercise is not set up properly." };
  if (!mine.ok) return pending(`Your answer does not read as a term yet. ${mine.message}`);
  const free = [...lambda.freeVars(mine.value)].sort();
  if (free.length) return { ok: false, message: `Your term uses \`${free[0]}\` without a λ that names it. Write every truth value out in full, as a function.` };
  const name = (b: boolean) => (b ? "tru" : "fls");
  for (const row of truthRows(check.inputs.length)) {
    const [w, m] = [truthOf(want.value, row), truthOf(mine.value, row)];
    if (w === null) return { ok: false, message: "This exercise is not set up properly." };
    if (m === w) continue;
    const given = check.inputs.map((x, i) => `${x} is ${name(row[i]!)}`).join(" and ");
    return {
      ok: false,
      message: m === null ? `When ${given}, your function does not give back a truth value. Run that case by hand, one call at a time.` : `When ${given}, your function gives ${name(m === 0)}, and that is not what is asked for. Run that case by hand, one call at a time.`,
    };
  }
  return { ok: true, message: `Right: \`${lambda.print(mine.value)}\` gives the answer asked for on every combination of inputs.` };
}

/** Substitution that copies blindly and lets free variables be captured: the classic mistake, made on purpose. */
function blindSubst(x: string, s: lambda.Term, t: lambda.Term): lambda.Term {
  if (t.tag === "var") return t.name === x ? s : t;
  if (t.tag === "app") return lambda.app(blindSubst(x, s, t.fn), blindSubst(x, s, t.arg));
  return t.param === x ? t : lambda.lam(t.param, blindSubst(x, s, t.body));
}

/** The answer a short exercise is looking for, as text. Only for a finished exercise. */
export function shortAnswer(check: ShortCheck): string {
  if (check.is === "free") {
    const t = lambda.parse(check.term);
    const names = t.ok ? [...lambda.freeVars(t.value)].sort() : [];
    return names.length ? names.join(", ") : "none";
  }
  if (check.is === "subst") {
    const [s, t] = [lambda.parse(check.s), lambda.parse(check.t)];
    return s.ok && t.ok ? lambda.print(lambda.subst(check.x, s.value, t.value)) : "";
  }
  return check.term;
}

/** The language an exercise is set in, when it has one. */
export function exerciseLang(ex: Exercise): LangOps | null {
  if (ex.kind === "break") {
    const v = getVariant(ex.variant);
    return v ? langOps(v.calculus === "tyarith" ? { calculus: "tyarith", variant: v.id } : { calculus: "simple", features: v.features, variant: v.id }) : null;
  }
  if (ex.kind === "short") return langOps(ex.check.is === "term" ? ex.check.lang : { calculus: "lambda" });
  return "lang" in ex ? langOps(ex.lang) : null;
}
