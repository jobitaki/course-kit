// One calculus seen through the operations the exercises need. The four
// calculi of the core have different term, type and judgment shapes; here
// they are opaque values that only the core looks inside. Nothing in this
// file judges an answer itself: it parses text, hands it to the core, and
// prints what the core says. No React.
import * as arith from "../core/arith";
import * as lambda from "../core/lambda";
import * as simple from "../core/simple";
import * as tyarith from "../core/tyarith";
import type { Classification, ClaimVerdict, Deriv, Rule, RuleSet, Verdict } from "../core/derivation";
import type { Lang } from "./types";

/** A term, type, store, context or judgment of some calculus. Only the core looks inside. */
export type Opaque = unknown;

export type Read<T = Opaque> = { ok: true; value: T } | { ok: false; message: string };

export type AnyRule = Rule<Opaque>;
export type AnyRules = RuleSet<Opaque>;
export type AnyDeriv = Deriv<Opaque>;

/** One kind of statement a derivation can be about: an evaluation step or a typing. */
export interface JudgmentOps {
  kind: "eval" | "typing";
  /** How the statement is written, for labels and messages: "t ⟶ t′". */
  form: string;
  /** Symbols that are hard to type on a tablet, offered as buttons. */
  symbols: readonly string[];
  /** What to type instead of each symbol, as a sentence. */
  asciiHelp: string;
  rules: AnyRules;
  /** Reads a statement as the student typed it. A blank is `{ ok: false, message: "" }`. */
  parse(text: string): Read;
  print(j: Opaque): string;
  /** The statement in TeX, for the picture of the derivation. */
  tex(j: Opaque): string;
  /** The part of a statement that a premise slot can be told: "pred 0 ⟶ …". */
  lead(j: Opaque): string;
  /** Runs the core's derivation checker. Unfinished conclusions are null. */
  check(d: AnyDeriv): Verdict;
  /** The derivation the core itself builds for a term: its next step, or its typing. Null when there is none. */
  solve(term: string, extra?: { store?: string; ctx?: string }): AnyDeriv | null;
}

export interface StuckInfo {
  kind: string;
  rules: string[];
  message: string;
}

export interface TypeAnswer {
  ok: boolean;
  /** The type as text when there is one. */
  type?: string;
  /** The checker's reason when there is none. */
  message?: string;
  value?: Opaque;
}

export interface LangOps {
  lang: Lang;
  /** A short name for the language, for labels. */
  name: string;
  /** Symbols for typing a term. */
  symbols: readonly string[];
  asciiHelp: string;
  parse(src: string): Read;
  print(t: Opaque): string;
  /** The same term, up to the names of bound variables. */
  same(a: Opaque, b: Opaque): boolean;
  /** The immediate parts of a term and a way to put new parts back, for making wrong answers to choose among. */
  parts(t: Opaque): Opaque[];
  rebuild(t: Opaque, parts: Opaque[]): Opaque;
  /** True when the language has a store (the `ref` feature). */
  hasStore: boolean;
  parseStore(src: string): Read;
  printStore(store: Opaque): string;
  /** The term's next step: the bottom rule, the result and the store after it. Null when it takes none. */
  step(t: Opaque, store?: Opaque): { rule: string; to: Opaque; store: Opaque } | null;
  classify(t: Opaque, store?: Opaque): Classification;
  explain(t: Opaque, store?: Opaque): StuckInfo;
  claim(from: Opaque, to: Opaque, rule: string, store?: Opaque, storeTo?: Opaque): ClaimVerdict;
  eval: JudgmentOps;
  /** Absent in the untyped languages. */
  typing?: JudgmentOps;
  /** The type of a term in a context (both as text), or the checker's reason that it has none. Absent in the untyped languages. */
  typeOf?(t: Opaque, ctx?: string): TypeAnswer;
  parseType?(src: string): Read;
  sameType?(a: Opaque, b: Opaque): boolean;
  /** Symbols for typing a type of this language: only the ones its types can hold. Absent in the untyped languages. */
  typeSymbols?: readonly string[];
  /** What to tell a student who is about to type a type: the keyboard spellings of those symbols, or that none is needed. */
  typeHelp?: string;
}

// ---- Text helpers -------------------------------------------------------------

/** Only plain text may reach \texttt. */
export const tt = (s: string) => String.raw`\texttt{${s.replace(/[\\{}$&#^_%~]/g, (c) => (c === "\\" ? String.raw`\textbackslash{}` : c === "^" ? String.raw`\textasciicircum{}` : c === "~" ? String.raw`\textasciitilde{}` : `\\${c}`))}}`;

const read = <T,>(r: { ok: true; value: T } | { ok: false; message: string }): Read<T> => (r.ok ? { ok: true, value: r.value } : { ok: false, message: r.message });
const BLANK: Read<never> = { ok: false, message: "" };

/** The first place one of `marks` occurs: the earliest, and the longest at that place. */
function findMark(text: string, marks: readonly string[]): { at: number; mark: string } | null {
  let best: { at: number; mark: string } | null = null;
  for (const mark of marks) {
    const at = text.indexOf(mark);
    if (at < 0) continue;
    if (!best || at < best.at || (at === best.at && mark.length > best.mark.length)) best = { at, mark };
  }
  return best;
}

const PLAIN_ARROWS = ["⟶", "-->", "→", "->"] as const;
/** Where types are written with `→`, only the long arrow can stand for a step. */
const LONG_ARROWS = ["⟶", "-->"] as const;

const ARROW_TEX = String.raw`\;\longrightarrow\;`;

interface StepJ {
  from: Opaque;
  to: Opaque;
  storeFrom?: Opaque;
  storeTo?: Opaque;
}

/** The evaluation statements of a language: `t ⟶ t′`, with stores (`t | μ ⟶ t′ | μ′`) where the language has them. */
function evalOps(o: {
  rules: AnyRules;
  arrows: readonly string[];
  symbols: readonly string[];
  asciiHelp: string;
  parseTerm(src: string): Read;
  printTerm(t: Opaque): string;
  store?: { parse(src: string): Read; print(s: Opaque): string; isEmpty(s: Opaque): boolean };
  make(from: Opaque, to: Opaque, storeFrom?: Opaque, storeTo?: Opaque): Opaque;
  check(d: AnyDeriv): Verdict;
  step(t: Opaque, store?: Opaque): AnyDeriv | null;
}): JudgmentOps {
  const form = o.store ? "t | μ ⟶ t′ | μ′" : "t ⟶ t′";
  /** One side of a step: a term, or a term, a bar and a store. */
  const side = (text: string, which: string): Read<{ term: Opaque; store?: Opaque }> => {
    const whole = o.parseTerm(text);
    if (whole.ok) return { ok: true, value: { term: whole.value } };
    if (o.store) {
      for (let i = text.indexOf("|"); i >= 0; i = text.indexOf("|", i + 1)) {
        if (text.startsWith("|->", i)) continue;
        const term = o.parseTerm(text.slice(0, i));
        const store = term.ok ? o.store.parse(text.slice(i + 1)) : null;
        if (term.ok && store?.ok) return { ok: true, value: { term: term.value, store: store.value } };
      }
    }
    return { ok: false, message: text.trim() ? `The ${which} side does not read as a term yet. ${whole.message}` : `The ${which} side of the arrow is empty. Write a term there.` };
  };
  const printSide = (t: Opaque, s: Opaque | undefined, show: boolean) => (show && o.store ? `${o.printTerm(t)} | ${o.store.print(s ?? [])}` : o.printTerm(t));
  const shows = (j: StepJ) => !!o.store && ((j.storeFrom != null && !o.store.isEmpty(j.storeFrom)) || (j.storeTo != null && !o.store.isEmpty(j.storeTo)));
  return {
    kind: "eval",
    form,
    symbols: o.symbols,
    asciiHelp: o.asciiHelp,
    rules: o.rules,
    parse(text) {
      if (!text.trim()) return BLANK;
      const found = findMark(text, o.arrows);
      if (!found) return { ok: false, message: `Write the step as \`${form}\`: the term before the step, an arrow, and the term after it. You can type the arrow as \`-->\`.` };
      const rest = text.slice(found.at + found.mark.length);
      if (findMark(rest, o.arrows)) return { ok: false, message: "There is more than one arrow here. One line of a derivation is one step, so it has exactly one arrow." };
      const left = side(text.slice(0, found.at), "left");
      if (!left.ok) return left;
      const right = side(rest, "right");
      if (!right.ok) return right;
      return { ok: true, value: o.make(left.value.term, right.value.term, left.value.store, right.value.store) };
    },
    print(j) {
      const s = j as StepJ;
      const show = shows(s);
      return `${printSide(s.from, s.storeFrom, show)} ⟶ ${printSide(s.to, s.storeTo, show)}`;
    },
    tex(j) {
      const s = j as StepJ;
      const show = shows(s);
      return `${tt(printSide(s.from, s.storeFrom, show))} ${ARROW_TEX} ${tt(printSide(s.to, s.storeTo, show))}`;
    },
    lead(j) {
      const s = j as StepJ;
      return `${printSide(s.from, s.storeFrom, shows(s))} ⟶ …`;
    },
    check: o.check,
    solve(term, extra) {
      const t = o.parseTerm(term);
      if (!t.ok) return null;
      const store = extra?.store !== undefined && o.store ? o.store.parse(extra.store) : null;
      if (store && !store.ok) return null;
      return o.step(t.value, store?.ok ? store.value : undefined);
    },
  };
}

const TERM_HELP_ARITH = "Terms need no special symbols. Type the arrow as `-->`.";
const TERM_HELP_LAMBDA = "You can type `\\` for λ and `-->` for ⟶.";

// ---- arith and tyarith ----------------------------------------------------------

function arithLike(lang: Extract<Lang, { calculus: "arith" | "tyarith" }>): LangOps {
  const variant = lang.calculus === "tyarith" ? lang.variant : undefined;
  const opts = { variant };
  const typed = lang.calculus === "tyarith";
  const evalRules = (typed ? tyarith.evalRulesFor(opts) : arith.rules) as AnyRules;
  const stepOnce = (t: arith.Term) => (typed ? tyarith.step(t, opts) : arith.step(t));
  const ops: LangOps = {
    lang,
    name: typed ? "typed arithmetic" : "arithmetic",
    symbols: [],
    asciiHelp: "",
    parse: (src) => read(arith.parse(src)),
    print: (t) => arith.print(t as arith.Term),
    same: (a, b) => arith.termEq(a as arith.Term, b as arith.Term),
    parts: (t) => arith.arithChildren(t as arith.ArithNode<arith.Term>),
    rebuild: (t, kids) => arith.arithRebuild(t as arith.ArithNode<arith.Term>, kids as arith.Term[]),
    hasStore: false,
    parseStore: () => ({ ok: false, message: "This language has no store." }),
    printStore: () => "",
    step(t) {
      const d = stepOnce(t as arith.Term);
      return d && { rule: d.rule, to: d.conclusion.to, store: undefined };
    },
    classify: (t) => (typed ? tyarith.classify(t as arith.Term, opts) : arith.classify(t as arith.Term)),
    explain: (t) => (typed ? tyarith.explainStuck(t as arith.Term, opts) : arith.explainStuck(t as arith.Term)),
    claim: (from, to, rule) => (typed ? tyarith.checkClaimedStep(from as arith.Term, to as arith.Term, rule, opts) : arith.checkClaimedStep(from as arith.Term, to as arith.Term, rule)),
    eval: evalOps({
      rules: evalRules,
      arrows: PLAIN_ARROWS,
      symbols: ["⟶"],
      asciiHelp: TERM_HELP_ARITH,
      parseTerm: (src) => read(arith.parse(src)),
      printTerm: (t) => arith.print(t as arith.Term),
      make: (from, to) => ({ from, to }),
      check: (d) => (typed ? tyarith.checkStep(d as arith.StepDeriv, opts) : arith.checkStep(d as arith.StepDeriv)),
      step: (t) => stepOnce(t as arith.Term) as AnyDeriv | null,
    }),
  };
  if (!typed) return ops;

  const typeOf = (t: Opaque): TypeAnswer => {
    const r = tyarith.typeOf(t as arith.Term, opts);
    return r.ok ? { ok: true, type: tyarith.printType(r.type), value: r.type } : { ok: false, message: r.message };
  };
  const form = "t : T";
  ops.typeOf = (t) => typeOf(t);
  ops.parseType = (src) => read(tyarith.parseType(src));
  ops.sameType = (a, b) => tyarith.typeEq(a as tyarith.Type, b as tyarith.Type);
  // Chapter 8 has two types and no arrow: nothing to explain about typing `->`.
  ops.typeSymbols = [];
  ops.typeHelp = "This language has two types, `Bool` and `Nat`. Type the one you mean.";
  ops.typing = {
    kind: "typing",
    form,
    symbols: [":"],
    asciiHelp: "Write the term, a colon, and its type: `0 : Nat`.",
    rules: tyarith.typingRulesFor(opts) as AnyRules,
    parse(text) {
      if (!text.trim()) return BLANK;
      // A context is allowed, as long as it is the empty one: this language has no variables.
      const turn = findMark(text, ["⊢", "|-"]);
      let body = text;
      if (turn) {
        const left = text.slice(0, turn.at).trim();
        if (left && left !== "∅" && left !== "empty") return { ok: false, message: "This language has no variables, so nothing is written before the term. Write the statement as `t : T`." };
        body = text.slice(turn.at + turn.mark.length);
      }
      const r = termColonType(body, (s) => read(arith.parse(s)), (s) => read(tyarith.parseType(s)), form);
      return r.ok ? { ok: true, value: { term: r.value.term, type: r.value.type } } : r;
    },
    print: (j) => tyarith.printTyping(j as tyarith.Typing),
    tex(j) {
      const t = j as tyarith.Typing;
      return `${tt(arith.print(t.term))} : ${tt(tyarith.printType(t.type))}`;
    },
    lead: (j) => `${arith.print((j as tyarith.Typing).term)} : …`,
    check: (d) => tyarith.checkTyping(d as tyarith.TypingDeriv, opts),
    solve(term) {
      const t = arith.parse(term);
      const r = t.ok ? tyarith.typeOf(t.value, opts) : null;
      return r?.ok ? (r.deriv as AnyDeriv) : null;
    },
  };
  return ops;
}

/**
 * Splits `t : T` at the colon that makes both sides read: the last one, since
 * a term may hold colons of its own (`λx:Bool. x`).
 */
function termColonType(text: string, parseTerm: (s: string) => Read, parseType: (s: string) => Read, form: string): Read<{ term: Opaque; type: Opaque }> {
  const colons: number[] = [];
  for (let i = text.indexOf(":"); i >= 0; i = text.indexOf(":", i + 1)) if (text[i + 1] !== "=") colons.push(i);
  if (colons.length === 0) return { ok: false, message: `Write the statement as \`${form}\`: the term, a colon, and its type.` };
  for (const i of [...colons].reverse()) {
    const term = parseTerm(text.slice(0, i));
    const type = term.ok ? parseType(text.slice(i + 1)) : null;
    if (term.ok && type?.ok) return { ok: true, value: { term: term.value, type: type.value } };
  }
  const last = colons[colons.length - 1]!;
  const term = parseTerm(text.slice(0, last));
  if (!term.ok) return { ok: false, message: text.slice(0, last).trim() ? `The part before the last colon does not read as a term yet. ${term.message}` : "There is no term before the colon." };
  const type = parseType(text.slice(last + 1));
  return { ok: false, message: text.slice(last + 1).trim() ? `The part after the last colon does not read as a type yet. ${type.ok ? "" : type.message}` : "There is no type after the colon." };
}

// ---- lambda -----------------------------------------------------------------------

function lambdaOps(lang: Lang): LangOps {
  type T = lambda.Term;
  return {
    lang,
    name: "the lambda calculus",
    symbols: ["λ"],
    asciiHelp: "You can type `\\` for λ.",
    parse: (src) => read(lambda.parse(src)),
    print: (t) => lambda.print(t as T),
    same: (a, b) => lambda.alphaEq(a as T, b as T),
    parts(t) {
      const x = t as T;
      return x.tag === "abs" ? [x.body] : x.tag === "app" ? [x.fn, x.arg] : [];
    },
    rebuild(t, kids) {
      const x = t as T;
      return x.tag === "abs" ? lambda.lam(x.param, kids[0] as T) : x.tag === "app" ? lambda.app(kids[0] as T, kids[1] as T) : x;
    },
    hasStore: false,
    parseStore: () => ({ ok: false, message: "This language has no store." }),
    printStore: () => "",
    step(t) {
      const d = lambda.step(t as T);
      return d && { rule: d.rule, to: d.conclusion.to, store: undefined };
    },
    classify: (t) => lambda.classify(t as T),
    explain: (t) => lambda.explainStuck(t as T),
    claim: (from, to, rule) => lambda.checkClaimedStep(from as T, to as T, rule),
    eval: evalOps({
      rules: lambda.rules as AnyRules,
      arrows: PLAIN_ARROWS,
      symbols: ["λ", "⟶"],
      asciiHelp: TERM_HELP_LAMBDA,
      parseTerm: (src) => read(lambda.parse(src)),
      printTerm: (t) => lambda.print(t as T),
      make: (from, to) => ({ from, to }),
      check: (d) => lambda.checkStep(d as lambda.StepDeriv),
      step: (t) => lambda.step(t as T) as AnyDeriv | null,
    }),
  };
}

// ---- simple -------------------------------------------------------------------------

function simpleOps(lang: Extract<Lang, { calculus: "simple" }>): LangOps {
  type T = simple.Term;
  const { features, variant } = lang;
  const active = simple.activeFeatures({ features });
  const hasStore = active.has("ref");
  // A running program mentions locations, so wherever there is a store they are read as such.
  const syntax = { features, locations: lang.locations ?? hasStore };
  const parseTerm = (src: string): Read => read(simple.parse(src, syntax));
  const printTerm = (t: Opaque) => simple.print(t as T);
  const parseStore = (src: string): Read => read(simple.parseStore(src, { features }));
  const printStore = (s: Opaque) => simple.printStore((s ?? []) as simple.Store);
  const parseType = (src: string): Read => read(simple.parseType(src, { features }));
  const parseCtx = (src: string): Read<simple.Ctx> => read(simple.parseContext(src, { features }));
  /**
   * What a typing exercise is given to the left of the ⊢: a context, and with
   * references possibly a bar and a store typing (`∅ | l0:Nat`), written as
   * that side of a typing statement is.
   */
  const parseGiven = (src: string): Read<{ ctx: simple.Ctx; storeTyping?: simple.StoreTyping }> => {
    const bar = hasStore ? src.indexOf("|") : -1;
    const ctx = parseCtx(bar < 0 ? src : src.slice(0, bar));
    if (!ctx.ok) return ctx;
    if (bar < 0) return { ok: true, value: { ctx: ctx.value } };
    const sigma = read(simple.parseStoreTyping(src.slice(bar + 1), { features }));
    return sigma.ok ? { ok: true, value: { ctx: ctx.value, storeTyping: sigma.value } } : sigma;
  };
  const form = hasStore ? "Γ | Σ ⊢ t : T" : "Γ ⊢ t : T";
  const typeSymbols = ["λ", "⊢", "∅", "→", ...(active.has("pair") ? ["×"] : []), ...(active.has("sum") ? ["⇒"] : [])];

  const typing: JudgmentOps = {
    kind: "typing",
    form,
    symbols: typeSymbols,
    asciiHelp: "You can type `|-` for ⊢, `empty` for ∅, `->` for →, and `\\` for λ.",
    rules: simple.typingRulesFor({ features, variant }) as AnyRules,
    parse(text) {
      if (!text.trim()) return BLANK;
      let turn: { at: number; mark: string } | null = null;
      for (let i = 0; i < text.length && !turn; i++) {
        if (text[i] === "⊢") turn = { at: i, mark: "⊢" };
        else if (text.startsWith("|-", i) && text[i + 2] !== ">") turn = { at: i, mark: "|-" };
      }
      if (!turn)
        return { ok: false, message: `Write the statement as \`${form}\`: the context, the sign ⊢ (you can type \`|-\`), the term, a colon, and its type. Write ∅ (or \`empty\`) for an empty context.` };
      const left = text.slice(0, turn.at);
      const bar = left.indexOf("|");
      const ctx = parseCtx(bar < 0 ? left : left.slice(0, bar));
      if (!ctx.ok) return { ok: false, message: `The context before the ⊢ does not read yet. ${ctx.message}` };
      const sigma = bar < 0 ? null : read(simple.parseStoreTyping(left.slice(bar + 1), { features }));
      if (sigma && !sigma.ok) return { ok: false, message: `The store typing between the bar and the ⊢ does not read yet. ${sigma.message}` };
      const r = termColonType(text.slice(turn.at + turn.mark.length), parseTerm, parseType, form);
      if (!r.ok) return r;
      const j: simple.Typing = { ctx: ctx.value, term: r.value.term as T, type: r.value.type as simple.Type };
      if (sigma?.ok && (sigma.value as simple.StoreTyping).length > 0) j.storeTyping = sigma.value as simple.StoreTyping;
      return { ok: true, value: j };
    },
    print: (j) => simple.printTyping(j as simple.Typing),
    tex(j) {
      const t = j as simple.Typing;
      const sigma = t.storeTyping?.length ? String.raw` \mid ${tt(simple.printStoreTyping(t.storeTyping))}` : "";
      return String.raw`${tt(simple.printContext(t.ctx))}${sigma} \vdash ${tt(simple.print(t.term))} : ${tt(simple.printType(t.type))}`;
    },
    lead(j) {
      const t = j as simple.Typing;
      return simple.printTyping({ ...t, type: undefined as unknown as simple.Type }).replace(/\?$/, "…");
    },
    check: (d) => simple.checkTyping(d as simple.TypingDeriv, { features, variant }),
    solve(term, extra) {
      const t = parseTerm(term);
      const given = parseGiven(extra?.ctx ?? "");
      if (!t.ok || !given.ok) return null;
      const r = simple.typeOf(given.value.ctx, t.value as T, { variant, storeTyping: given.value.storeTyping });
      return r.ok ? (r.deriv as AnyDeriv) : null;
    },
  };

  return {
    lang,
    name: "the typed lambda calculus",
    symbols: ["λ", "→", ...(active.has("pair") ? ["×"] : []), ...(active.has("sum") ? ["⇒"] : [])],
    asciiHelp: "You can type `\\` for λ and `->` for →.",
    parse: parseTerm,
    print: printTerm,
    same: (a, b) => simple.alphaEq(a as T, b as T),
    parts: (t) => simple.children(t as T),
    rebuild: (t, kids) => simple.withChildren(t as T, kids as T[]),
    hasStore,
    parseStore,
    printStore,
    step(t, store) {
      const d = simple.step(t as T, { store: store as simple.Store | undefined, variant });
      return d && { rule: d.rule, to: d.conclusion.to, store: d.conclusion.storeTo ?? [] };
    },
    classify: (t, store) => simple.classify(t as T, { store: store as simple.Store | undefined, variant }),
    explain: (t, store) => simple.explainStuck(t as T, { store: store as simple.Store | undefined, variant }),
    claim: (from, to, rule, store, storeTo) =>
      simple.checkClaimedStep(from as T, to as T, rule, { features, variant, store: store as simple.Store | undefined, storeTo: storeTo as simple.Store | undefined }),
    eval: evalOps({
      rules: simple.evalRulesFor({ features, variant }) as AnyRules,
      arrows: LONG_ARROWS,
      symbols: ["λ", "⟶", "→", ...(hasStore ? ["↦", "∅"] : [])],
      asciiHelp: hasStore ? "You can type `\\` for λ, `-->` for ⟶, `|->` for ↦ and `empty` for ∅." : "You can type `\\` for λ, `-->` for ⟶ and `->` for →.",
      parseTerm,
      printTerm,
      store: hasStore ? { parse: parseStore, print: printStore, isEmpty: (s) => !Array.isArray(s) || s.length === 0 } : undefined,
      make(from, to, storeFrom, storeTo) {
        const [a, b] = [(storeFrom ?? []) as simple.Store, (storeTo ?? []) as simple.Store];
        return a.length || b.length ? { from, to, storeFrom: a, storeTo: b } : { from, to };
      },
      check: (d) => simple.checkStep(d as simple.StepDeriv, { features, variant }),
      step: (t, store) => simple.step(t as T, { store: store as simple.Store | undefined, variant }) as AnyDeriv | null,
    }),
    typing,
    typeOf(t, ctx) {
      const c = parseGiven(ctx ?? "");
      if (!c.ok) return { ok: false, message: c.message };
      const r = simple.typeOf(c.value.ctx, t as T, { variant, storeTyping: c.value.storeTyping });
      return r.ok ? { ok: true, type: simple.printType(r.type), value: r.type } : { ok: false, message: r.message };
    },
    parseType,
    sameType: (a, b) => simple.typeEq(a as simple.Type, b as simple.Type),
    typeSymbols: ["→", ...(active.has("pair") ? ["×"] : [])],
    typeHelp: active.has("pair") ? "You can type `->` for → and `*` for ×." : "You can type `->` for →.",
  };
}

const cache = new Map<string, LangOps>();

/** The operations of a language. The same object for the same language, so it can be a dependency of a memo. */
export function langOps(lang: Lang): LangOps {
  const key = JSON.stringify(lang);
  let ops = cache.get(key);
  if (!ops) {
    ops = lang.calculus === "lambda" ? lambdaOps(lang) : lang.calculus === "simple" ? simpleOps(lang) : arithLike(lang);
    cache.set(key, ops);
  }
  return ops;
}

/** The statements a derivation exercise is about. */
export function judgmentOps(lang: Lang, kind: "eval" | "typing"): JudgmentOps | null {
  const ops = langOps(lang);
  return kind === "eval" ? ops.eval : (ops.typing ?? null);
}

// ---- Rule pickers ---------------------------------------------------------------------

export interface RuleGroup {
  label: string;
  rules: string[];
}

const KIND_LABEL: Record<string, string> = {
  computation: "Rules with nothing above the line",
  congruence: "Rules with a step above the line",
  axiom: "Rules with nothing above the line",
  inference: "Rules with something above the line",
};
const FEATURE_LABEL: Record<string, string> = {
  core: "Variables, functions and calls",
  bool: "Truth values and if",
  nat: "Numbers",
  unit: "unit",
  seq: "One thing after another",
  ascribe: "Ascription",
  let: "let",
  pair: "Pairs",
  sum: "Sums",
  fix: "fix",
  ref: "References",
};

/**
 * The rules of a table in groups, for a picker. A language with several
 * groups of constructs is grouped by construct; a small one by whether the
 * rule has anything above its line.
 */
export function ruleGroups(rules: AnyRules): RuleGroup[] {
  const all = Object.values(rules);
  const features = new Set(all.map((r) => r.feature));
  const by = features.size > 1 ? (r: AnyRule) => FEATURE_LABEL[r.feature] ?? r.feature : (r: AnyRule) => KIND_LABEL[r.kind] ?? r.kind;
  const groups: RuleGroup[] = [];
  for (const r of all) {
    const label = by(r);
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push((g = { label, rules: [] }));
    g.rules.push(r.name);
  }
  return groups;
}

export const ruleOf = (rules: AnyRules, name: string): AnyRule | null => (Object.hasOwn(rules, name) ? rules[name]! : null);
