// Prints statements and things: in symbols (which `parse.ts` reads back) and
// in plain English for proofs. Neither throws on something half-built.
import { HOLE_TEXT, TOO_LARGE_TO_SHOW, total } from "../derivation";
import { largerThan, NAT, NEXT, numeralValue, peel, type Expr, type Formula, type Quantified, type Tm } from "./ast";
import { LAMBDA, MAPS_TO, TURNSTILE, type Notation } from "./notation";
import type { Theory } from "./theory";

/** Nothing larger than this is printed in full. */
const MAX_SHOWN = 4000;

// ---- things

/** How tightly a printed thing holds together: an atom needs no parentheses anywhere. */
const ATOMIC = 9;
const PREFIX = 8;
const APPLIED = 7;
/** A function runs on as far as it can, and a context as well, so both need parentheses almost everywhere. */
const OPEN = -1;
const CONTEXT = -2;

function thing(theory: Theory, t: Tm): { text: string; prec: number } {
  if (t?.tag === "var") return { text: String(t.name), prec: ATOMIC };
  if (t?.tag !== "fn" || !Array.isArray(t.args)) return { text: HOLE_TEXT, prec: ATOMIC };
  const f = theory.fns.get(t.name);
  if (t.name === NEXT && f?.result === NAT) {
    const { base, k } = peel(t);
    const n = numeralValue(t);
    if (n !== null) return { text: String(n), prec: ATOMIC };
    return { text: `${arg(theory, base, 1)} + ${k}`, prec: 1 };
  }
  const n: Notation = f?.notation ?? { kind: "call" };
  const plain = (x: Tm | undefined) => thing(theory, x as Tm).text;
  switch (n.kind) {
    case "infix": {
      const p = n.prec ?? 1;
      const right = t.args[1]!;
      const sign = n.tight ? n.symbols[0]! : ` ${n.symbols[0]} `;
      const side = (x: Tm, least: number) => (n.parens && x.tag === "fn" && x.name !== NEXT && theory.fns.get(x.name)?.notation.kind === "infix" && (n.parens === "all" || x.name !== t.name) ? `(${plain(x)})` : arg(theory, x, least));
      return { text: `${side(t.args[0]!, n.right ? p + 1 : p)}${sign}${side(right, n.right ? p : p + 1)}`, prec: p };
    }
    case "prefix":
      return { text: `${t.name} ${arg(theory, t.args[0]!, ATOMIC)}`, prec: PREFIX };
    case "around":
      return { text: `${n.open}${plain(t.args[0])}${n.close}`, prec: ATOMIC };
    case "constant":
      return { text: n.symbols[0]!, prec: ATOMIC };
    case "if":
      return { text: `if ${arg(theory, t.args[0]!, 1)} then ${arg(theory, t.args[1]!, 1)} else ${plain(t.args[2])}`, prec: 0 };
    case "lambda":
      return { text: `${LAMBDA[0]}${plain(t.args[0])}:${arg(theory, t.args[1]!, 1)}. ${arg(theory, t.args[2]!, OPEN)}`, prec: OPEN };
    case "apply": {
      const f = t.args[0]!;
      // `[x ↦ s]t1 t2` can be read back, but does not show how far the substitution reaches.
      const substituted = f.tag === "fn" && theory.fns.get(f.name)?.notation.kind === "substitution";
      return { text: `${substituted ? `(${plain(f)})` : arg(theory, f, APPLIED)} ${arg(theory, t.args[1]!, ATOMIC)}`, prec: APPLIED };
    }
    case "name":
      return thing(theory, t.args[0]!);
    case "extend":
      return { text: `${arg(theory, t.args[0]!, CONTEXT)}, ${plain(t.args[1])}:${arg(theory, t.args[2]!, 1)}`, prec: CONTEXT };
    case "substitution":
      return { text: `[${plain(t.args[0])} ${MAPS_TO[0]} ${plain(t.args[1])}]${arg(theory, t.args[2]!, PREFIX)}`, prec: PREFIX };
    default:
      return { text: t.args.length ? `${t.name}(${t.args.map(plain).join(", ")})` : t.name, prec: ATOMIC };
  }
}
const arg = (theory: Theory, t: Tm, least: number): string => {
  const r = thing(theory, t);
  return r.prec >= least ? r.text : `(${r.text})`;
};

const safely = (e: Expr, print: () => string): string =>
  total(
    () => {
      try {
        return e && largerThan(e, MAX_SHOWN) ? TOO_LARGE_TO_SHOW : print();
      } catch (x) {
        // A part that is missing or is of the wrong kind.
        if (x instanceof TypeError) return HOLE_TEXT;
        throw x;
      }
    },
    () => TOO_LARGE_TO_SHOW,
  );

export const printTerm = (theory: Theory, t: Tm): string => safely(t, () => thing(theory, t).text);

// ---- statements

const LEVEL = { iff: 0, imp: 1, or: 2, and: 3 } as const;
const SIGN = { iff: "⇔", imp: "⇒", or: "∨", and: "∧" } as const;

/** A numeral on both sides of `=` does not show which sort it is of; then the sort is written out. */
function equality(theory: Theory, f: Extract<Formula, { tag: "eq" }>, sign: string): string {
  const bare = (t: Tm) => t?.tag === "fn" && (thing(theory, t).text === "0" || ["∅", "name"].includes(signOf(theory, t)));
  return `${arg(theory, f.left, 0)} ${sign}${f.sort !== NAT && bare(f.left) && bare(f.right) ? `[${f.sort}]` : ""} ${arg(theory, f.right, OPEN)}`;
}
/** `∅` stands for things of several kinds, and so does a name. */
function signOf(theory: Theory, t: Extract<Tm, { tag: "fn" }>): string {
  const n = theory.fns.get(t.name)?.notation;
  return n?.kind === "name" ? "name" : n?.kind === "constant" ? n.symbols[0]! : "";
}

function relation(theory: Theory, pred: string, args: Tm[]): string {
  const n: Notation = theory.preds.get(pred)?.notation ?? { kind: "call" };
  if (n.kind === "infix") return infixed(theory, n.symbols[0]!, args);
  if (n.kind === "judgment") {
    const [context, t, type] = args as [Tm, Tm, Tm];
    return `${context?.tag === "fn" && context.name === n.none ? "" : `${thing(theory, context).text} `}${TURNSTILE[0]} ${arg(theory, t, OPEN)} : ${arg(theory, type, 0)}`;
  }
  if (n.kind === "binding") return `${arg(theory, args[0]!, 0)}:${arg(theory, args[1]!, 0)} ∈ ${arg(theory, args[2]!, 0)}`;
  if (n.kind === "phrase") return `${arg(theory, args[0]!, 0)} ${n.text}`;
  return args.length ? `${pred}(${args.map((a) => thing(theory, a).text).join(", ")})` : pred;
}

const infixed = (theory: Theory, sign: string, args: Tm[]): string => `${arg(theory, args[0]!, 0)} ${sign} ${arg(theory, args[1]!, OPEN)}`;

/**
 * `level` is how tightly the surroundings hold (0 loosest); `last` says that
 * nothing follows, so a quantifier, which runs on as far as it can, needs no
 * parentheses. `inOr`: directly inside an "or".
 */
function formula(theory: Theory, f: Formula, level: number, last: boolean, inOr = false): string {
  const wrap = (on: boolean, text: string) => (on ? `(${text})` : text);
  switch (f?.tag) {
    case "atom":
      return relation(theory, f.pred, f.args);
    case "eq":
      return equality(theory, f, "=");
    case "false":
      return "⊥";
    case "not": {
      const b = f.body;
      if (b?.tag === "eq") return equality(theory, b, "≠");
      const n = b?.tag === "atom" ? theory.preds.get(b.pred)?.notation : undefined;
      if (b?.tag === "atom" && n?.kind === "infix" && n.printsNegated && n.negated) return infixed(theory, n.negated[0]!, b.args);
      const inner = ["infix", "phrase", "judgment", "binding"].includes(n?.kind ?? "");
      return `¬${wrap(inner, formula(theory, b, inner ? 0 : 4, inner || last))}`;
    }
    case "and":
    case "or":
    case "imp":
    case "iff": {
      const p = LEVEL[f.tag];
      // `A ∧ B ∨ C` can be read back, but only by someone who knows which sign binds tighter. So the inner one gets parentheses.
      const paren = p < level || (f.tag === "and" && inOr);
      const left = formula(theory, f.left, p + 1, false, f.tag === "or");
      const right = formula(theory, f.right, f.tag === "iff" ? p + 1 : p, last || paren, f.tag === "or");
      return wrap(paren, `${left} ${SIGN[f.tag]} ${right}`);
    }
    case "all":
    case "ex": {
      const { names, body } = run(f);
      return wrap(!last, `${f.tag === "all" ? "∀" : "∃"}${names.join(", ")} : ${f.sort}. ${formula(theory, body, 0, true)}`);
    }
    default:
      return HOLE_TEXT;
  }
}

/** Quantifiers of the same kind and sort in a row, which are printed as one. */
function run(f: Quantified): { names: string[]; body: Formula } {
  const names = [f.v];
  let body = f.body;
  while (body?.tag === f.tag && body.sort === f.sort && !names.includes(body.v)) {
    names.push(body.v);
    body = body.body;
  }
  return { names, body };
}

/** A statement in symbols. `parseStatement` reads it back as the same statement. */
export const printStatement = (theory: Theory, f: Formula): string => safely(f, () => formula(theory, f, 0, true));

/** The same for reading only: `0 = 0` between terms is shown without the mark that says which kind of `0` is meant. */
export const showStatement = (theory: Theory, f: Formula): string => printStatement(theory, f).replace(/(?<=[=≠])\[\w+\](?= )/g, "");

// ---- English

const code = (text: string): string => `\`${text}\``;
/** "A", "A and B", "A, B and C". */
export const listed = (items: string[], word = "and"): string =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;
/** A clause without what stands in backticks. */
const words = (clause: string): string => clause.replace(/`[^`]*`/g, "");
const article = (noun: string): string => (/^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`);

const fill = (theory: Theory, template: string, args: Tm[]): string => template.replace(/\{(\d)\}/g, (_, i: string) => code(thing(theory, args[Number(i)]!).text));

/** The items of "A and B and C". Only what is grouped to the right belongs to the list, so `(A ∧ B) ∧ C` has two items. */
export function chain(tag: "and" | "or", f: Formula): Formula[] {
  return f.tag === tag ? [f.left, ...chain(tag, f.right)] : [f];
}

/**
 * How a statement is said in words without a second reading. Words have no
 * parentheses, and what starts with "for every", "there is", "if" or "it is
 * not true that" runs on to the end of the sentence. So such a clause may only
 * come last in a plain list. Otherwise the items are numbered, and where even
 * that does not help, the statement stays in symbols.
 */
class English {
  constructor(private theory: Theory) {}
  private symbols = (f: Formula): string => code(showStatement(this.theory, f));

  /** Whether a clause is one short statement, after which "and" or "or" can follow. */
  private simple = (f: Formula): boolean => {
    if (f.tag === "atom" || f.tag === "eq" || f.tag === "false") return true;
    if (f.tag !== "not") return false;
    // "It is not true that A" would go on over what follows.
    const p = f.body.tag === "atom" ? this.theory.preds.get(f.body.pred) : undefined;
    return f.body.tag === "eq" || (f.body.tag === "atom" && (!!p?.negated || !p?.english));
  };
  /** Whether a clause can be an item of a list at all: a list inside a list is easier to read as symbols. */
  private item = (f: Formula): boolean => this.simple(f) || (f.tag !== "and" && f.tag !== "or" && f.tag !== "iff" && f.tag !== "false" && !this.numbered(f));
  private numbered = (f: Formula): boolean => words(this.clause(f)).includes("(1) ");
  private numberedList = (items: Formula[], word: string): string => {
    const texts = items.map((x, i) => `(${i + 1}) ${this.clause(x)}`);
    return `${texts.slice(0, -1).join("; ")}; ${word} ${texts.at(-1)}`;
  };

  private said = new Map<Formula, string>();
  clause(f: Formula): string {
    let text = this.said.get(f);
    if (text === undefined) this.said.set(f, (text = this.say(f)));
    return text;
  }
  private say(f: Formula): string {
    switch (f.tag) {
      case "atom": {
        const p = this.theory.preds.get(f.pred);
        return p?.english ? fill(this.theory, p.english, f.args) : code(relation(this.theory, f.pred, f.args)) + (f.args.length ? "" : " holds");
      }
      case "eq":
        return this.symbols(f);
      case "false":
        return "there is a contradiction";
      case "not":
        return this.negation(f.body);
      case "and": {
        const items = chain("and", f);
        if (!items.every(this.item)) return this.symbols(f);
        if (items.every(this.simple)) return listed(items.map((x) => this.clause(x)));
        if (items.slice(0, -1).every(this.simple)) return `${items.slice(0, -1).map((x) => this.clause(x)).join(", ")}, and ${this.clause(items.at(-1)!)}`;
        return `${items.length === 2 ? "both" : "all"} of these hold: ${this.numberedList(items, "and")}`;
      }
      case "or": {
        const items = chain("or", f);
        if (!items.every(this.item)) return this.symbols(f);
        // "Either A or B" would sound as if not both could hold, and "or both" needs two short clauses before it.
        if (items.length === 2 && items.every(this.simple)) return `${this.clause(items[0]!)} or ${this.clause(items[1]!)}, or both`;
        return `at least one of these holds: ${items.every(this.simple) ? listed(items.map((x) => this.clause(x)), "or") : this.numberedList(items, "or")}`;
      }
      case "imp": {
        const { ifs, rest } = ifParts(f);
        const said = this.ifs(ifs);
        return said === null ? this.symbols(f) : `if ${said} then ${this.clause(rest)}`;
      }
      case "iff": {
        const short = (x: Formula) => x.tag !== "not" && this.simple(x);
        return short(f.left) && short(f.right) ? `${this.clause(f.left)} exactly when ${this.clause(f.right)}` : `${this.symbols(f.left)} holds exactly when ${this.symbols(f.right)} does`;
      }
      case "all": {
        const { names, body } = run(f);
        const s = this.theory.sorts.get(f.sort);
        return `${names.length === 1 ? `for every ${s?.one ?? f.sort} ${code(names[0]!)}` : `for all ${s?.many ?? f.sort} ${listed(names.map(code))}`}, ${this.clause(body)}`;
      }
      case "ex":
        return run(f).names.length === 1 ? `there is ${article(this.such(f))}` : `there are ${this.such(f)}`;
      default:
        // Something half-built.
        return HOLE_TEXT;
    }
  }
  private such(f: Extract<Formula, { tag: "ex" }>): string {
    const { names, body } = run(f);
    const s = this.theory.sorts.get(f.sort);
    return `${names.length === 1 ? (s?.one ?? f.sort) : (s?.many ?? f.sort)} ${listed(names.map(code))} such that ${this.clause(body)}`;
  }
  private negation(b: Formula): string {
    switch (b.tag) {
      case "atom": {
        const p = this.theory.preds.get(b.pred);
        return p?.negated ? fill(this.theory, p.negated, b.args) : p?.english ? `it is not true that ${this.clause(b)}` : `${code(relation(this.theory, b.pred, b.args))} does not hold`;
      }
      case "eq":
        return this.symbols({ tag: "not", body: b });
      case "false":
        return "there is no contradiction";
      case "and": {
        const items = chain("and", b).map(this.symbols);
        return `${listed(items)} do not ${items.length === 2 ? "both" : "all"} hold`;
      }
      case "or": {
        const items = chain("or", b).map(this.symbols);
        return items.length === 2 ? `neither ${items[0]} nor ${items[1]} holds` : `none of ${listed(items)} holds`;
      }
      case "ex":
        return `there ${run(b).names.length === 1 ? "is" : "are"} no ${this.such(b)}`;
      case "all":
        return `it is not true that ${this.clause(b)}`;
      case "imp":
        return this.simple(b.left) && this.simple(b.right) ? `it is not true that ${this.clause(b)}` : `${this.symbols(b)} does not hold`;
      default:
        return `${this.symbols(b)} does not hold`;
    }
  }
  /** What stands between "if" and "then", with its last comma, or null when words would be unclear. */
  ifs(ifs: Formula[]): string | null {
    if (ifs.length === 1 && ifs[0]!.tag === "and") {
      // One if-part that says two things is not the same as two if-parts.
      const parts = chain("and", ifs[0]!);
      return parts.every(this.simple) ? `${parts.length === 2 ? "both" : "all of"} ${listed(parts.map((x) => this.clause(x)))},` : null;
    }
    if (ifs.some((x) => x.tag === "imp" || x.tag === "iff" || this.numbered(x))) return null;
    // "If if A, then B, then C" takes too much untangling.
    if (ifs.length === 1) return /\bif /.test(words(this.clause(ifs[0]!))) ? null : `${this.clause(ifs[0]!)},`;
    if (ifs.every(this.simple)) return `${listed(ifs.map((x) => this.clause(x)))},`;
    return ifs.every(this.item) ? `${this.numberedList(ifs, "and")};` : null;
  }
}
/** The if-parts of `A ⇒ B ⇒ C` and what follows from them all. */
export function ifParts(f: Formula): { ifs: Formula[]; rest: Formula } {
  const ifs: Formula[] = [];
  while (f.tag === "imp") {
    ifs.push(f.left);
    f = f.right;
  }
  return { ifs, rest: f };
}
/** Whether the if-parts of a statement can be said in words after "if". If not, it is better said as "Suppose that … Then …". */
export const ifsInWords = (theory: Theory, ifs: Formula[]): boolean => new English(theory).ifs(ifs) !== null;

/** A statement as a clause of an English sentence, with things in backticks. */
export const englishStatement = (theory: Theory, f: Formula): string => safely(f, () => new English(theory).clause(f)).replace(/^\?$/, "something not filled in yet");
