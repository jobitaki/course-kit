// Reads statements and things (`Tm`) in the notation of a theory.
//
//   F ::= F ⇔ F | F ⇒ F | F ∨ F | F ∧ F | ¬F | ∀x, y : S. F | ∃x : S. F | (F) | ⊥ | R
//   R ::= t = t | t ≠ t | <a predicate of the theory in its own notation>
//
// listed from loosest to tightest. `∧`, `∨` and `⇒` group to the right. Each
// symbol has typed forms: `and` or `/\`, `or` or `\/`, `=>` or `if … then …`,
// `iff` or `<=>`, `not` or `~`, `forall` or `for all`, `exists`.
//
// The arithmetic language has an `if` of its own, and a parenthesis can open a
// statement or a thing, so in both places the parser first tries to read a
// relation between things and goes back if that fails. What was read as a
// thing at each position is remembered, so going back costs nothing much. When
// nothing fits, the message is about the reading that got furthest.
import { ParseError, runParser, type Cursor, type ParseResult } from "../lexer";
import { all, and, atom, depth, eq, ex, falsum, fn, iff, imp, NAT, not, numeral, or, v, type Formula, type Tm } from "./ast";
import { LAMBDA, MAPS_TO, symbolsOf, TURNSTILE } from "./notation";
import { listed } from "./print";
import type { Fn, Pred, Theory } from "./theory";

/** The variables that may be mentioned: their sorts, by name. */
export interface Scope {
  sortOf(name: string): string | undefined;
  /** The names, for a message about an unknown one. */
  names?: string[];
  /** Where a variable may have any of endlessly many names: the letters they start with. A number may follow, as in `x1`. */
  free?: string[];
}
export const NO_VARS: Scope = { sortOf: () => undefined, names: [] };

/** A variable's name without its digits and primes: t1' gives t. */
export const baseName = (name: string): string => name.replace(/[0-9']+$/, "");

const CONNECTIVES = {
  all: ["∀"],
  ex: ["∃"],
  not: ["¬", "~"],
  and: ["∧", "/\\", "&"],
  or: ["∨", "\\/"],
  imp: ["⇒", "=>", "->", "→"],
  iff: ["⇔", "<=>", "<->", "↔"],
  false: ["⊥", "_|_"],
} as const;
const PUNCTUATION = ["(", ")", "[", "]", ".", ",", ":", "=", "≠", "!=", "/=", "≥", ">=", ">"];
const WORDS = new Set(["and", "or", "not", "iff", "implies", "if", "then", "else", "forall", "for", "all", "every", "exists", "there", "is", "in", "contradiction"]);
const MAX_NUMERAL = 100;
const MAX_NESTING = 150;

/** `count` tells whether symbols were added since, which happens while a theory is being built. */
const lexemes = new WeakMap<Theory, { symbols: string[]; claimed: Set<string>; count: number }>();
function symbolsFor(theory: Theory) {
  let r = lexemes.get(theory);
  const count = theory.fns.size + theory.preds.size;
  if (r?.count !== count) {
    const own = [...theory.fns.values(), ...theory.preds.values()].flatMap((d) => [...symbolsOf(d), ...((d.notation.kind === "infix" && d.notation.negated) || [])]).filter((s) => !/^[A-Za-z0-9_']+$/.test(s));
    r = { symbols: [...new Set([...PUNCTUATION, ...Object.values(CONNECTIVES).flat(), ...own])], claimed: new Set(own), count };
    lexemes.set(theory, r);
  }
  return r;
}

/** The letters beside A to Z that name variables of a theory: `Γ` for a context. */
export const lettersOf = (theory: Theory): string => [...new Set(Object.keys(theory.metavariables).filter((x) => /^[^\x00-\x7f]$/.test(x)))].join("");

/** Why a name may not be given to a variable or a known fact, or null if it may. */
export function badName(theory: Theory, name: string): string | null {
  if (!new RegExp(`^[A-Za-z_${lettersOf(theory)}][A-Za-z0-9_']*$`).test(name)) return `\`${name.slice(0, 40)}\` cannot be used as a name. Use a letter, and then letters, digits or \`'\`.`;
  if (name.length > 24) return "That name is too long. A single letter is best.";
  if (WORDS.has(name)) return `\`${name}\` is a word of the language here, so it cannot be a name. Try a single letter.`;
  if (theory.fns.has(name) || theory.preds.has(name) || [...theory.fns.values(), ...theory.preds.values()].some((d) => symbolsOf(d).includes(name)))
    return `\`${name}\` already means something here, so it cannot be a new name. Try another letter.`;
  return null;
}

/** A thing as read, before sorts are known. */
type Raw = { tag: "id"; name: string; pos: number } | { tag: "num"; n: number; pos: number } | { tag: "app"; fn: Fn; args: Raw[]; pos: number };

class Reader {
  private terms = new Map<number, { value: Raw; end: number } | { error: ParseError }>();
  private furthest: ParseError | null = null;
  private bound: [string, string][] = [];
  private nesting = 0;
  private claimed: Set<string>;
  private infix: Fn[];
  private relations: Pred[];
  private ifFn: Fn | undefined;
  /** The function symbols and the predicate with the notations of calculi with functions, if the theory has them. */
  private special: Partial<Record<"lambda" | "apply" | "name" | "extend" | "substitution", Fn>> = {};
  private judgment: Pred | undefined;
  private lookupPred: Pred | undefined;

  constructor(
    private theory: Theory,
    private scope: Scope,
    private c: Cursor,
  ) {
    this.claimed = symbolsFor(theory).claimed;
    const fns = [...theory.fns.values()];
    this.infix = fns.filter((f) => f.notation.kind === "infix");
    this.ifFn = fns.find((f) => f.notation.kind === "if");
    this.relations = [...theory.preds.values()];
    for (const f of fns) if (["lambda", "apply", "name", "extend", "substitution"].includes(f.notation.kind)) this.special[f.notation.kind as "lambda"] = f;
    this.judgment = this.relations.find((p) => p.notation.kind === "judgment");
    this.lookupPred = this.relations.find((p) => p.notation.kind === "binding");
  }

  // ---- choices

  /** Runs one reading; on failure goes back and returns null, remembering the error if it got further than any before. */
  private attempt<T>(read: () => T): T | null {
    const start = this.c.mark();
    const bound = this.bound.length;
    const nesting = this.nesting;
    try {
      return read();
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
      if (!this.furthest || e.pos > this.furthest.pos) this.furthest = e;
      this.c.reset(start);
      this.bound.length = bound;
      this.nesting = nesting;
      return null;
    }
  }
  /** The error to report: the one that got furthest. */
  best(e: ParseError): ParseError {
    return this.furthest && this.furthest.pos > e.pos ? this.furthest : e;
  }
  private deeper<T>(read: () => T): T {
    if (++this.nesting > MAX_NESTING) throw new ParseError(`That is nested too deeply to work with here (more than ${MAX_NESTING} levels).`, this.c.peek().pos);
    const r = read();
    this.nesting--;
    return r;
  }
  private word(...words: string[]): boolean {
    if (!words.every((w, i) => this.c.ahead(i).kind === "id" && this.c.ahead(i).text.toLowerCase() === w)) return false;
    words.forEach(() => this.c.next());
    return true;
  }
  private symbol(which: keyof typeof CONNECTIVES): boolean {
    return CONNECTIVES[which].some((s) => !this.claimed.has(s) && this.c.eat("sym", s));
  }
  /** The next token, if it is one of these symbols (which may be words such as `in`). */
  private oneOf(symbols: string[]): boolean {
    const t = this.c.peek();
    if ((t.kind !== "sym" && t.kind !== "id") || !symbols.includes(t.text)) return false;
    this.c.next();
    return true;
  }

  /** Whether nothing that could be a statement comes next: the end, or a word that joins two statements. */
  private ends(): boolean {
    const t = this.c.peek();
    const joins = [...CONNECTIVES.and, ...CONNECTIVES.or, ...CONNECTIVES.imp, ...CONNECTIVES.iff, "and", "or", "implies", "iff", "then", ")"] as string[];
    return t.kind === "eof" || (joins.includes(t.text.toLowerCase()) && !this.claimed.has(t.text));
  }
  /** Reads one of the words that need a statement after them, and makes sure that something follows. */
  private joined(comes: () => boolean): boolean {
    const t = this.c.peek();
    if (!comes()) return false;
    const word = t.text.toLowerCase() === "if" ? "if and only if" : t.text;
    if (this.ends()) this.c.say(`A statement is missing after \`${word}\`.`);
    return true;
  }

  // ---- statements

  statement(): Formula {
    return this.deeper(() => {
      const left = this.implication();
      if (!this.iffComes()) return left;
      const right = this.implication();
      if (this.iffComes()) this.c.say("Put parentheses around one of the two: `A ⇔ B ⇔ C` can be read in more than one way.");
      return iff(left, right);
    });
  }
  private iffComes = (): boolean => this.joined(() => this.symbol("iff") || this.word("iff") || this.word("if", "and", "only", "if"));
  private implication(): Formula {
    const left = this.disjunction();
    return this.joined(() => this.symbol("imp") || this.word("implies")) ? imp(left, this.deeper(() => this.implication())) : left;
  }
  private disjunction(): Formula {
    const left = this.conjunction();
    return this.joined(() => this.symbol("or") || this.word("or")) ? or(left, this.deeper(() => this.disjunction())) : left;
  }
  private conjunction(): Formula {
    const left = this.unary();
    return this.joined(() => this.symbol("and") || this.word("and")) ? and(left, this.deeper(() => this.conjunction())) : left;
  }
  private unary(): Formula {
    if (this.joined(() => this.symbol("not") || this.word("not"))) return not(this.deeper(() => this.unary()));
    if (this.symbol("all") || this.word("forall") || this.word("for", "all") || this.word("for", "every") || this.word("every")) return this.quantifier(all);
    if (this.symbol("ex") || this.word("exists") || this.word("there", "exists") || this.word("there", "is")) return this.quantifier(ex);
    return this.basic();
  }
  private quantifier(make: typeof all): Formula {
    const { c } = this;
    const names: string[] = [];
    do {
      const t = c.peek();
      if (t.kind !== "id") c.fail("Expected a variable name such as `x`");
      const problem = badName(this.theory, t.text);
      if (problem) c.say(problem);
      if (names.includes(t.text)) c.say(`\`${t.text}\` is introduced twice here. Give the second one another name.`);
      names.push(t.text);
      c.next();
    } while (c.eat("sym", ","));
    if (!c.eat("sym", ":")) c.fail(`Expected \`:\` and what \`${names.at(-1)}\` ranges over (such as \`: ${[...this.theory.sorts.keys()].at(-1)}\`)`);
    const sort = this.sortName();
    if (!c.eat("sym", ".") && !c.eat("sym", ",")) c.fail("Expected `.` and then the statement");
    const before = this.bound.length;
    for (const n of names) this.bound.push([n, sort]);
    const body = this.statement();
    this.bound.length = before;
    return names.reduceRight((f, n) => make(n, sort, f), body);
  }
  private sortName(): string {
    const t = this.c.peek();
    const sorts = [...this.theory.sorts.keys()];
    if (t.kind === "id" && this.theory.sorts.has(t.text)) {
      this.c.next();
      return t.text;
    }
    const near = t.kind === "id" ? [...this.theory.sorts.values()].find((s) => [s.name, s.one, s.many].some((n) => n.toLowerCase() === t.text.toLowerCase())) : undefined;
    if (near) this.c.say(`Write \`${near.name}\`, not \`${t.text}\`.`);
    return this.c.fail(`Expected a kind of thing: ${sorts.map((s) => `\`${s}\``).join(", ")}`);
  }
  private basic(): Formula {
    const { c } = this;
    if (this.symbol("false") || this.word("contradiction")) return falsum;
    // `false` alone is the statement; in arithmetic `false = t` is about the term.
    const relation = this.attempt(() => this.relation());
    if (relation) return relation;
    if (c.eat("sym", "(")) {
      const f = this.statement();
      c.expect("sym", ")");
      return f;
    }
    if (this.word("if")) {
      const cond = this.deeper(() => this.statement());
      c.expect("id", "then");
      return imp(cond, this.deeper(() => this.implication()));
    }
    if (!this.theory.fns.has("false") && this.word("false")) return falsum;
    throw this.furthest ?? new ParseError("Expected a statement", c.peek().pos);
  }

  private relation(): Formula {
    const { c, theory } = this;
    const t = c.peek();
    if (t.kind === "id" && !this.lookup(t.text)) {
      const p = theory.preds.get(t.text);
      if (p?.notation.kind === "call") {
        c.next();
        return this.made(p, p.args.length ? this.args(p.name, p.args.length) : []);
      }
      // `p` for the statement P: only where nothing is said about it, so that a thing called p gets the other message.
      const letter = p || theory.fns.has(t.text) ? undefined : theory.preds.get(t.text.toUpperCase());
      if (letter?.notation.kind === "call") {
        c.next();
        if (letter.args.length ? c.is("sym", "(") : this.ends()) throw new ParseError(`\`${t.text}\` is not known here. Write \`${letter.name}\`, with a capital letter.`, t.pos);
        c.reset(c.mark() - 1);
      }
    }
    if (this.judgment?.notation.kind === "judgment" && TURNSTILE.some((s) => c.is("sym", s))) return this.judged({ tag: "app", fn: theory.fns.get(this.judgment.notation.none)!, args: [], pos: t.pos });
    const start = c.mark();
    const left = this.term();
    const pos = c.peek().pos;
    if (this.judgment && TURNSTILE.some((s) => c.is("sym", s))) return this.judged(left);
    if (this.lookupPred && c.eat("sym", ":")) {
      const type = this.sum(0);
      if (!this.oneOf(["∈", "in"])) c.say("A typing says in which context it holds: write `Γ ⊢ t : T`, or `⊢ t : T` when there is none. For what a context says about a variable, write `x:T ∈ Γ`.");
      return this.made(this.lookupPred, [left, type, this.term()]);
    }
    const equal = c.eat("sym", "=");
    if (equal || this.oneOf(["≠", "!=", "/="])) {
      let sort: string | null = null;
      // `= [Term]` names the sort; `= [x ↦ s]t` starts with a substitution.
      if (c.is("sym", "[") && !(this.special.substitution && MAPS_TO.includes(c.ahead(2).text)) && c.eat("sym", "[")) {
        sort = this.sortName();
        c.expect("sym", "]");
      }
      const right = this.term();
      const [a, b] = [this.sortOf(left), this.sortOf(right)];
      // `x = t` is about terms when t is one, though x alone would be a name.
      const embeds = this.special.name;
      sort ??= embeds && a === embeds.args[0] && b === embeds.result ? b : (a ?? b ?? this.oneOfSeveral(left)?.[0]!.result ?? NAT);
      const f = eq(sort, this.typed(left, sort), this.typed(right, sort));
      return equal ? f : not(f);
    }
    for (const p of this.relations) {
      if (p.notation.kind === "infix" && this.oneOf(p.notation.symbols)) return this.made(p, [left, this.term()]);
      if (p.notation.kind === "infix" && this.oneOf(p.notation.negated ?? [])) return not(this.made(p, [left, this.term()]));
      if (p.notation.kind === "phrase") {
        const words = p.notation.text.split(" ");
        if (this.word(...words)) return this.made(p, [left]);
        if (words[0] === "is" && this.word("is", "not", ...words.slice(1))) return not(this.made(p, [left]));
      }
    }
    // Greater-than is not a separate relation: it is written the other way round.
    if (this.oneOf(["≥", ">="])) return this.made(theory.preds.get("≤")!, [this.term(), left]);
    if (this.oneOf([">"])) return this.made(theory.preds.get("<")!, [this.term(), left]);
    const wrote = this.isPhrase();
    const only = left.tag === "id" ? left.name : null;
    const falseThing = left.tag === "app" && left.fn.name === "false";
    c.reset(start);
    if (only !== null && !theory.fns.has(only) && !this.lookup(only)) throw new ParseError(this.unknown(only), t.pos);
    if (wrote) throw new ParseError(wrote, pos);
    if (falseThing) throw new ParseError("`false` is one of the terms here, not a statement. For the statement that never holds, write `contradiction` or `⊥`.", pos);
    throw new ParseError(`This names a thing, not a statement about it. After it write ${this.relationHint()}, and then what it is compared with.`, pos);
  }
  /** The message for a phrase that starts with `is` but is not quite one of those here, such as `is value`. */
  private isPhrase(): string | null {
    const { c } = this;
    if (!c.is("id", "is")) return null;
    const phrases = this.relations.flatMap((p) => (p.notation.kind === "phrase" ? [p.notation.text] : []));
    if (!phrases.length) return null;
    const words: string[] = [];
    for (let i = 1; i < 6 && c.ahead(i).kind === "id"; i++) words.push(c.ahead(i).text.toLowerCase());
    const meant = phrases.filter((p) => words.some((w) => w.length > 2 && w !== "not" && p.split(" ").includes(w.replace(/s$/, ""))));
    const shortest = Math.min(...meant.map((p) => p.length));
    const no = words[0] === "not";
    return `Write ${(meant.length ? meant.filter((p) => p.length === shortest) : phrases).map((p) => `\`${no ? p.replace("is ", "is not ") : p}\``).join(" or ")} here.`;
  }
  /** What follows the context of a typing: `⊢ t : T`. */
  private judged(context: Raw): Formula {
    this.oneOf(TURNSTILE);
    const t = this.term();
    if (!this.c.eat("sym", ":")) this.c.fail("Expected `:` and then a type");
    return this.made(this.judgment!, [context, t, this.sum(0)]);
  }
  private relationHint(): string {
    const symbols = this.relations.flatMap((p) => (p.notation.kind === "infix" ? [`\`${p.notation.symbols[0]}\``] : p.notation.kind === "phrase" ? [`\`${p.notation.text}\``] : []));
    return ["`=`", ...symbols.slice(0, 5)].join(" or ");
  }
  private made(p: Pred, args: Raw[]): Formula {
    return atom(p.name, ...args.map((a, i) => this.typed(a, p.args[i]!)));
  }

  // ---- things

  term(): Raw {
    const at = this.c.mark();
    const known = this.terms.get(at);
    if (known) {
      if ("error" in known) throw known.error;
      this.c.reset(known.end);
      return known.value;
    }
    try {
      const value = this.extended(this.deeper(() => this.conditional() ?? this.lambda() ?? this.sum(0)));
      this.terms.set(at, { value, end: this.c.mark() });
      return value;
    } catch (e) {
      if (e instanceof ParseError) this.terms.set(at, { error: e });
      throw e;
    }
  }
  private conditional(): Raw | null {
    const { c } = this;
    const pos = c.peek().pos;
    if (!this.ifFn || !c.is("id", "if")) return null;
    c.next();
    const a = this.term();
    c.expect("id", "then");
    const b = this.term();
    c.expect("id", "else");
    return { tag: "app", fn: this.ifFn, args: [a, b, this.term()], pos };
  }
  /** `λx:T. t`. */
  private lambda(): Raw | null {
    const { c } = this;
    const f = this.special.lambda;
    const pos = c.peek().pos;
    if (!f || !this.oneOf(LAMBDA)) return null;
    const x = c.peek();
    if (x.kind !== "id") c.fail("Expected the name of a variable after `λ`");
    if (!this.lookup(x.text)) c.say(this.unknown(x.text));
    c.next();
    if (!c.eat("sym", ":")) c.say(`Every parameter needs a type, written after a colon, as in \`λ${x.text}:T. …\`.`);
    const type = this.sum(0);
    if (!c.eat("sym", ".")) c.fail("Expected `.` and then the body of the function");
    return { tag: "app", fn: f, args: [{ tag: "id", name: x.text, pos: x.pos }, type, this.term()], pos };
  }
  /** What may follow a context: `Γ, x:T, y:S`. */
  private extended(left: Raw): Raw {
    const { c } = this;
    const f = this.special.extend;
    const isContext = f && (this.oneOfSeveral(left)?.map((x) => x.result) ?? [this.sortOf(left)]).includes(f.result);
    while (isContext && c.is("sym", ",") && c.ahead(1).kind === "id" && c.ahead(2).text === ":") {
      c.next();
      const x = c.next();
      if (!this.lookup(x.text)) throw new ParseError(this.unknown(x.text), x.pos);
      c.next();
      left = { tag: "app", fn: f, args: [left, { tag: "id", name: x.text, pos: x.pos }, this.sum(0)], pos: left.pos };
    }
    return left;
  }
  /** For a constant whose sign stands for things of several kinds, as `∅` does for a set and a context: those kinds. */
  private oneOfSeveral(r: Raw): Fn[] | null {
    if (r.tag !== "app" || r.fn.notation.kind !== "constant") return null;
    const sign = r.fn.notation.symbols[0]!;
    const all = [...this.theory.fns.values()].filter((f) => f.notation.kind === "constant" && f.notation.symbols[0] === sign);
    return all.length > 1 ? all : null;
  }
  /** Whether the next word or sign can start one more thing, which is then what the function before it is applied to. */
  private startsThing(): boolean {
    const t = this.c.peek();
    if (t.kind === "id") return !WORDS.has(t.text) && ![...this.infix, ...this.relations].some((d) => symbolsOf(d).includes(t.text));
    return t.kind === "num" || (t.kind === "sym" && (t.text === "(" || t.text === "["));
  }
  private applied(): Raw {
    let left = this.operand();
    const f = this.special.apply;
    while (f && this.startsThing()) left = { tag: "app", fn: f, args: [left, this.operand()], pos: left.pos };
    if (f && LAMBDA.some((s) => this.c.is("sym", s))) this.c.say("A function in this position needs parentheses around it: `(λx:T. …)`.");
    return left;
  }
  private sum(least: number): Raw {
    const { c } = this;
    let left = this.applied();
    for (;;) {
      const t = c.peek();
      const f = this.infix.find((f) => f.notation.kind === "infix" && f.notation.symbols.includes(t.text) && t.kind !== "bad" && (f.notation.prec ?? 1) > least);
      if (!f || f.notation.kind !== "infix") return left;
      c.next();
      const right = this.deeper(() => this.sum(f.notation.kind === "infix" ? (f.notation.prec ?? 1) - (f.notation.right ? 1 : 0) : 1));
      left = { tag: "app", fn: f, args: [left, right], pos: t.pos };
    }
  }
  private args(name: string, count: number): Raw[] {
    const { c } = this;
    if (!c.eat("sym", "(")) c.fail(`Expected \`(\` after \`${name}\``);
    const args = [this.term()];
    while (c.eat("sym", ",")) args.push(this.term());
    c.expect("sym", ")");
    if (args.length !== count) c.say(`\`${name}\` takes ${count === 1 ? "one thing" : `${count} things`} in its parentheses, but here it has ${args.length}.`);
    return args;
  }
  private operand(): Raw {
    const { c, theory } = this;
    const t = c.peek();
    if (t.kind === "num") {
      const n = Number(t.text);
      if (n > MAX_NUMERAL) c.say(`Numbers above ${MAX_NUMERAL} are not supported here.`);
      c.next();
      return { tag: "num", n, pos: t.pos };
    }
    if (t.kind === "id" && this.lookup(t.text)) {
      c.next();
      return { tag: "id", name: t.text, pos: t.pos };
    }
    for (const f of theory.fns.values()) {
      const n = f.notation;
      if (n.kind === "constant" && this.oneOf(n.symbols)) return { tag: "app", fn: f, args: [], pos: t.pos };
      if (n.kind === "around" && t.kind === "sym" && t.text === n.open) {
        c.next();
        const each = (x: Raw): Raw => ({ tag: "app", fn: f, args: [x], pos: t.pos });
        if (n.several && c.eat("sym", n.close)) return { tag: "app", fn: theory.fns.get(n.several.none)!, args: [], pos: t.pos };
        let all = each(this.term());
        // Several things with commas between them are the sets of each one, put together.
        while (n.several && c.eat("sym", ",")) all = { tag: "app", fn: theory.fns.get(n.several.join)!, args: [all, each(this.term())], pos: t.pos };
        c.expect("sym", n.close);
        return all;
      }
      if (t.kind === "id" && t.text === f.name && (n.kind === "call" || n.kind === "prefix")) {
        c.next();
        const args = n.kind === "prefix" ? [this.deeper(() => this.operand())] : f.args.length ? this.args(f.name, f.args.length) : [];
        return { tag: "app", fn: f, args, pos: t.pos };
      }
    }
    if (c.eat("sym", "(")) {
      const inner = this.term();
      // The parts of a state, without the word in front of them.
      const record = c.is("sym", ",") && [...theory.sorts.values()].filter((s) => s.constructors?.length === 1).find((s) => s.constructors![0]!.args.length > 1 && s.constructors![0]!.notation.kind === "call");
      if (record) {
        const { name, args, parts } = record.constructors![0]!;
        c.say(`A ${record.one} is written with \`${name}\` in front: \`${name}(${args.map((_, i) => parts?.[i] ?? "…").join(", ")})\`.`);
      }
      c.expect("sym", ")");
      return inner;
    }
    if (this.special.substitution && c.eat("sym", "[")) {
      const x = c.peek();
      if (x.kind !== "id") c.fail("Expected the variable to replace");
      const name = this.operand();
      if (!this.oneOf(MAPS_TO)) c.fail("Expected `↦` and then what to put in, as in `[x ↦ s]t`");
      const by = this.term();
      c.expect("sym", "]");
      return { tag: "app", fn: this.special.substitution, args: [name, by, this.deeper(() => this.operand())], pos: t.pos };
    }
    if (c.is("id", "if") && this.ifFn) c.say("A conditional in this position needs parentheses around it: `(if … then … else …)`.");
    if (t.kind === "id" && !WORDS.has(t.text)) c.say(this.unknown(t.text));
    return c.fail("Expected a thing to talk about, such as a variable");
  }

  // ---- sorts

  private lookup(name: string): string | undefined {
    for (let i = this.bound.length - 1; i >= 0; i--) if (this.bound[i]![0] === name) return this.bound[i]![1];
    return this.scope.sortOf(name);
  }
  private unknown(name: string): string {
    const lower = name.toLowerCase();
    if (lower !== name && (this.theory.fns.has(lower) || this.theory.preds.has(lower))) return `\`${name}\` is not known here. Write \`${lower}\`, all in lower case.`;
    // `λb:Bool. b` brings in its variable itself, so it would be wrong to say that there is none: the name is what will not do.
    const { free } = this.scope;
    if (free?.length) return `\`${name}\` cannot be the name of a variable here. Variables are called ${listed(free.map((n) => `\`${n}\``), "or")}, or \`${free[0]}1\`, \`${free[1] ?? free[0]}2\` and so on.`;
    const known = [...new Set([...this.bound.map(([n]) => n), ...(this.scope.names ?? [])])].slice(-8);
    return known.length
      ? `There is nothing called \`${name}\` here. The variables you can use are ${known.map((n) => `\`${n}\``).join(", ")}.`
      : `There is nothing called \`${name}\` here. A variable must be introduced first, with \`∀${/^[A-Za-z]/.test(name) ? name : "x"} : …\` or \`∃${/^[A-Za-z]/.test(name) ? name : "x"} : …\`.`;
  }
  /** The sort a thing has whatever is expected, or null for a numeral, which can be of more than one sort. */
  sortOf(r: Raw): string | null {
    if (this.oneOfSeveral(r)) return null;
    return r.tag === "num" ? null : r.tag === "id" ? this.lookup(r.name)! : r.fn.result;
  }
  /** For an item where a queue is needed: that a queue ends with the empty one, as in `1 :: 2 :: ∅`. */
  private closing(sort: string, got: string, item: string | null): string {
    const s = this.theory.sorts.get(sort);
    const more = s?.constructors?.find((c) => c.notation.kind === "infix" && c.args[0] === got && c.args[1] === sort);
    const none = s?.constructors?.find((c) => c.notation.kind === "constant");
    if (more?.notation.kind !== "infix" || none?.notation.kind !== "constant") return "";
    const end = `${more.notation.symbols[0]} ${none.notation.symbols[0]}`;
    return ` End a ${s!.one} with \`${end}\`${item === null ? "" : `: \`${item} ${end}\` is the ${s!.one} with that one item`}.`;
  }
  typed(r: Raw, sort: string): Tm {
    const kind = (name: string) => this.theory.sorts.get(name)?.one ?? name;
    if (r.tag === "num") {
      if (sort === NAT) return numeral(r.n);
      const n = this.theory.sorts.get(sort)?.numerals;
      if (!n) throw new ParseError(`A ${kind(sort)} is needed here, and \`${r.n}\` is a number.${this.closing(sort, NAT, String(r.n))}`, r.pos);
      let t = fn(n.zero);
      for (let i = 0; i < r.n; i++) t = fn(n.succ, t);
      return t;
    }
    const meant = this.oneOfSeveral(r)?.find((f) => f.result === sort);
    if (meant) return fn(meant.name);
    const got = r.tag === "app" ? r.fn.result : this.sortOf(r)!;
    if (this.special.name?.result === sort && this.special.name.args[0] === got) return fn(this.special.name.name, this.typed(r, got));
    if (got !== sort) throw new ParseError(`A ${kind(sort)} is needed here, but this is a ${kind(got)}.${this.closing(sort, got, r.tag === "id" ? r.name : null)}`, r.pos);
    if (r.tag === "id") return v(r.name);
    return fn(r.fn.name, ...r.args.map((a, i) => this.typed(a, r.fn.args[i]!)));
  }
}

function run<T>(theory: Theory, src: unknown, scope: Scope, what: string, read: (r: Reader, c: Cursor) => T, measure: (x: T) => number): ParseResult<T> {
  if (typeof src !== "string") return { ok: false, message: `Write a ${what} here.`, pos: 0 };
  const r = runParser(
    src,
    symbolsFor(theory).symbols,
    (c) => {
      const r = new Reader(theory, scope, c);
      try {
        const value = read(r, c);
        if (!c.is("eof")) c.fail(`Expected the end of the ${what}`);
        return value;
      } catch (e) {
        throw e instanceof ParseError ? r.best(e) : e;
      }
    },
    what,
    measure,
    lettersOf(theory),
  );
  return r.ok || !theory.fns.has("*") ? r : { ...r, message: timesMissing(src, r.pos) ?? r.message };
}
/** `2n` and `2 n`, as they are written elsewhere: here a product has a sign. */
function timesMissing(src: string, pos: number): string | null {
  for (const m of src.matchAll(/(?<![A-Za-z0-9_'])([0-9]+)(\s*)([A-Za-z_][A-Za-z0-9_']*|\()/g)) {
    if (WORDS.has(m[3]!) || (pos !== m.index && pos !== m.index + m[1]!.length + m[2]!.length)) continue;
    return m[3] === "(" ? `Write \`·\` for "times" between \`${m[1]}\` and the parenthesis: \`${m[1]} · (…)\`.` : `Write \`·\` for "times": \`${m[1]} · ${m[3]}\`.`;
  }
  return null;
}

/** Reads a statement. `scope` gives the variables that may appear without being introduced in it. Never throws. */
export const parseStatement = (theory: Theory, src: string, scope: Scope = NO_VARS): ParseResult<Formula> => run(theory, src, scope, "statement", (r) => r.statement(), depth);

/** Reads a thing of the given sort. Never throws. */
export const parseTerm = (theory: Theory, src: string, sort: string, scope: Scope = NO_VARS): ParseResult<Tm> =>
  run(theory, src, scope, theory.sorts.get(sort)?.one ?? "thing", (r) => r.typed(r.term(), sort), depth);
