// Parser and pretty-printer for `simple`.
//
//   t ::= s | s ; t                          sequencing binds loosest and groups to the right
//   s ::= λx:T. t | if t then t else t | let x = t in t
//       | case t of inl x ⇒ t | inr x ⇒ t
//       | c | c := r                         assignment does not chain
//   r ::= c | λ… | if… | let… | case…        (the right side of `:=`)
//   c ::= p | c as T                         ascription binds looser than application
//   p ::= u | p a | p λx:T. t                application groups to the left
//   u ::= a | succ u | pred u | iszero u | fix u | ref u | !u
//       | inl u as T | inr u as T            prefix forms take ONE argument
//   a ::= x | true | false | unit | 0 | <numeral> | ( t ) | { t , t } | a.1 | a.2 | l<n>
//   T ::= S | S → T          S ::= P | P + S          P ::= R | R × P
//   R ::= A | Ref R          A ::= Bool | Nat | Unit | ( T )
//   Γ ::= ∅ | x:T, …, x:T    μ ::= ∅ | l ↦ v, …, l ↦ v    Σ ::= ∅ | l:T, …, l:T
//
// Spellings: `λ`, `lambda` and `\` all introduce a function; `→` and `->`,
// `×` and `*`, `⇒` and `=>`, `↦` and `|->` are the same.
//
// Bodies run as far right as they can. The body of a function, the else part
// of a conditional, the body of a `let` and the last branch of a `case` all
// extend to the end of the term or the next closing bracket, INCLUDING any
// `;`. So `λx:Unit. a; b` is a function whose body is `a; b`, and running the
// function first and `b` afterwards is written `(λx:Unit. a); b`.
//
// `inl t as T` and ascription. A sum value must say which sum type it belongs
// to (textbook §11.9, Figure 11-10), and it uses the same word `as` that
// ascription uses. They are told apart by position: `inl` (or `inr`) takes
// one argument, and the `as T` that follows that argument is ALWAYS part of
// the `inl`; it is required there. Only a further `as` is an ascription:
// `inl x as Nat+Bool as Nat+Bool` is `(inl x as Nat+Bool) as Nat+Bool`. To
// ascribe the thing being injected, use parentheses: `inl (x as Nat) as Nat+Bool`.
//
// Prefix forms take ONE argument, which is an atom or another prefix form
// (`succ succ 0`, as in the arithmetic language; `!r`; `fix f`). The textbook's own
// implementation reads `succ f x` as `(succ f) x`. That is rarely what a
// beginner means, while reading it as `succ (f x)` would disagree with the
// book. So `succ f x` is refused with a message asking for parentheses, and
// both `succ (f x)` and `(succ f) x` can be written. Likewise `f succ x`,
// `f !r` and `f if …` need parentheses around the argument.
//
// The parser takes the set of active features and refuses, with a message that
// names the feature, any word or symbol that belongs to an inactive one. ALL
// the words below are reserved whatever the features: none can be a variable.
import { capitalHint, IF_NEEDS_PARENS, PREFIX, parseConstant, parseIf, parsePrefix, printArith } from "../arith/syntax";
import { HOLE_TEXT, isHole, TOO_LARGE_TO_SHOW, total } from "../derivation";
import { Cursor, ParseError, runParser, type ParseResult, type Token } from "../lexer";
import { atLambda, parseAbstraction, parseApplications, printLambda } from "../lambda/syntax";
import { parseBaseType, typeNameHint } from "../tyarith/types";
import { app, ascribe, assign, caseOf, depth, deref, fix, inl, inr, isValue, lam, letIn, loc, pair, proj, ref, repair, seq, unit, v, wellFormed, type Term } from "./ast";
import type { Cell, CellType, Ctx, Store, StoreTyping } from "./context";
import { activeFeatures, FEATURE_NAMES, type Feature, type LanguageOptions } from "./features";
import { arrow, printType, prod, refTo, sum, Unit, type Type } from "./types";

const SYMBOLS = ["(", ")", ".", "λ", "\\", ":", "->", "→", ",", "∅", ";", ":=", "!", "=", "|", "{", "}", "=>", "⇒", "+", "×", "*", "↦", "|->", "Γ", "·"];

// ---- The reserved words and symbols, and the feature each belongs to ------

/** A word that is always available (null), or the features any one of which makes it available. */
type Gate = Feature | readonly Feature[] | null;

/** Words with a fixed meaning in terms. */
const TERM_WORDS: Readonly<Record<string, Gate>> = {
  lambda: null,
  if: "bool",
  then: "bool",
  else: "bool",
  true: "bool",
  false: "bool",
  succ: "nat",
  pred: "nat",
  iszero: "nat",
  unit: "unit",
  as: ["ascribe", "sum"],
  let: "let",
  in: "let",
  fix: "fix",
  inl: "sum",
  inr: "sum",
  case: "sum",
  of: "sum",
  ref: "ref",
  // Not used by this notation (a pair's parts are `p.1` and `p.2`), but kept out of reach of variables.
  fst: "pair",
  snd: "pair",
};
/** Symbols that can start or continue a term and belong to a feature. */
const TERM_SYMBOLS: Readonly<Record<string, Gate>> = { ";": "seq", ":=": "ref", "!": "ref", "{": "pair" };
/** The names of types. They are not terms and cannot name variables. */
const TYPE_WORDS: Readonly<Record<string, Gate>> = { Bool: "bool", Nat: "nat", Unit: "unit", Ref: "ref" };
const TYPE_SYMBOLS: Readonly<Record<string, Gate>> = { "+": "sum", "×": "pair", "*": "pair" };

/** No variable may be named by one of these, whatever features are on. */
const RESERVED: ReadonlySet<string> = new Set([...Object.keys(TERM_WORDS), ...Object.keys(TYPE_WORDS)]);
/** Reserved words that are themselves whole terms. */
const CONSTANT_WORDS: ReadonlySet<string> = new Set(["true", "false", "unit"]);
/** Words that start a form taking one argument. (`!` does too.) */
const PREFIX_WORDS: ReadonlySet<string> = new Set([...PREFIX, "fix", "ref", "inl", "inr"]);
/** Words that start a form whose last part runs on to the right. */
const OPEN_WORDS: Readonly<Record<string, string>> = { if: "conditional", let: "`let`", case: "`case`" };
const LOCATION = /^l[0-9]+$/;

const STORE_MEANING = "(A store is the memory of a running program: it lists what is kept at each location `l0`, `l1`, ….)";
/** How the empty context, store or store typing is printed with keyboard characters only. The parsers read it back. */
const EMPTY_WORD = "empty";

function parsers(opts: LanguageOptions) {
  const on = activeFeatures(opts);
  /** How many `case … of` headers are being read right now (for a better message when `of` is missing). */
  let scrutinees = 0;
  /** How many brackets are open where the parser is now. After a parse error it says how deep the error was. */
  let brackets = 0;
  const allowed = (g: Gate) => g === null || (typeof g === "string" ? on.has(g) : g.some((f) => on.has(f)));
  const refuse = (t: Token, f: Feature): never => {
    throw new ParseError(`\`${t.text}\` cannot be used here: ${FEATURE_NAMES[f]} are not part of the language in use.`, t.pos);
  };
  /** Refuses the next token if it belongs only to features that are switched off. */
  const gate = (c: Cursor, words: Readonly<Record<string, Gate>>, symbols: Readonly<Record<string, Gate>>) => {
    const t = c.peek();
    const table = t.kind === "id" ? words : t.kind === "sym" ? symbols : null;
    if (table && Object.hasOwn(table, t.text) && !allowed(table[t.text]!)) {
      const g = table[t.text]!;
      refuse(t, typeof g === "string" ? g : g![0]!);
    }
  };
  const gateTerm = (c: Cursor) => {
    if (c.is("num") && !on.has("nat")) refuse(c.peek(), "nat");
    gate(c, TERM_WORDS, TERM_SYMBOLS);
  };
  const gateType = (c: Cursor) => gate(c, TYPE_WORDS, TYPE_SYMBOLS);

  const exampleType = on.has("nat") ? "Nat" : on.has("bool") ? "Bool" : on.has("unit") ? "Unit" : "T";
  /**
   * Names such as `l0` are kept for store locations whenever they could be
   * confused with one: when the language has references, and when the caller
   * asks for locations to be read. So a variable is never named like a
   * location there, and a printed term always reads back as the same term.
   */
  const locationNames = !!opts.locations || on.has("ref");
  /** The words of the language in use, for the hint about capital letters. */
  const words = Object.keys(TERM_WORDS).filter((w) => allowed(TERM_WORDS[w]!) && w !== "fst" && w !== "snd");
  const capitals = (word: string) => (Object.hasOwn(TYPE_WORDS, word) ? null : capitalHint(word, words));

  // ---- Types ---------------------------------------------------------------

  function type(c: Cursor): Type {
    const from = sumType(c);
    if (c.is("sym", "=>") || c.is("sym", "⇒")) c.say("The arrow in a function type is written `→` or `->`, not `=>`.");
    return c.eat("sym", "->") || c.eat("sym", "→") ? arrow(from, type(c)) : from;
  }
  function sumType(c: Cursor): Type {
    const left = prodType(c);
    if (!c.is("sym", "+")) return left;
    gateType(c);
    c.next();
    return sum(left, sumType(c));
  }
  function prodType(c: Cursor): Type {
    const first = refType(c);
    if (!c.is("sym", "×") && !c.is("sym", "*")) return first;
    gateType(c);
    c.next();
    return prod(first, prodType(c));
  }
  function refType(c: Cursor): Type {
    if (!c.is("id", "Ref")) return atomicType(c);
    gateType(c);
    c.next();
    return refTo(refType(c));
  }
  function atomicType(c: Cursor): Type {
    gateType(c);
    const base = parseBaseType(c);
    if (base) return base;
    if (c.eat("id", "Unit")) return Unit;
    if (c.eat("sym", "(")) {
      const t = type(c);
      c.expect("sym", ")");
      return t;
    }
    const t = c.peek();
    if (t.kind === "num") c.say(`\`${t.text}\` is a number, not a type. A type says what kind of value something is, such as \`${exampleType}\`.`);
    if (t.kind === "id") {
      const hint = typeNameHint(t.text);
      if (hint && allowed(TYPE_WORDS[/^b/i.test(t.text) ? "Bool" : "Nat"]!)) c.say(hint);
      if (t.text === "unit" && on.has("unit")) c.say("The type is written `Unit`, with a capital letter. In lower case, `unit` is the value of that type.");
      if (t.text === "ref" && on.has("ref")) c.say("The type of a reference cell is written `Ref T`, with a capital letter. In lower case, `ref t` makes a new cell.");
    }
    return c.fail(`Expected a type, such as \`${exampleType}\` or the function type \`${exampleType}→${exampleType}\``);
  }

  // ---- Terms ---------------------------------------------------------------

  const atAtom = (c: Cursor) =>
    c.is("sym", "(") || c.is("sym", "{") || c.is("num") || (c.is("id") && (!RESERVED.has(c.peek().text) || CONSTANT_WORDS.has(c.peek().text)));

  /** Reads the name a binder introduces, refusing anything that cannot be a variable. `where` says which binder. */
  function checkName(c: Cursor, where: string): void {
    const t = c.peek();
    if (t.kind !== "id") return void c.fail(`Expected a variable name ${where}`);
    if (Object.hasOwn(TYPE_WORDS, t.text)) c.say(`\`${t.text}\` is the name of a type, so it cannot be a variable name. Pick another name ${where}, such as \`x\`.`);
    if (RESERVED.has(t.text)) c.say(`\`${t.text}\` is a word of the language, so it cannot be a variable name. Pick another name ${where}, such as \`x\`.`);
    const hint = capitals(t.text);
    if (hint) c.say(hint);
    if (locationNames && LOCATION.test(t.text))
      c.say(`Names like \`${t.text}\` stand for store locations (the places where reference cells are kept while a program runs), so \`${t.text}\` cannot be a variable name. Pick another name ${where}, such as \`x\`.`);
  }
  function binder(c: Cursor, where: string): string {
    checkName(c, where);
    return c.next().text;
  }

  function term(c: Cursor): Term {
    const first = statement(c);
    if (!c.is("sym", ";")) return first;
    gateTerm(c);
    c.next();
    return seq(first, term(c));
  }

  /** A form whose last part runs on to the right, or null if none starts here. */
  function open(c: Cursor): Term | null {
    gateTerm(c);
    if (atLambda(c)) return abstraction(c);
    const conditional = parseIf(c, term);
    if (conditional) return conditional;
    if (c.eat("id", "let")) {
      const name = binder(c, "after `let`");
      if (!c.eat("sym", "=")) c.say(`After \`let ${name}\` comes \`=\` and the term that \`${name}\` stands for, as in \`let ${name} = … in …\`. Found ${c.found()} instead.`);
      // Read like `term`, but notice a `;` on the way: a beginner may write `let x = 0; x` and mean `let x = 0 in x`.
      const usesIn = `A \`let\` is written \`let ${name} = t1 in t2\`: after the term that \`${name}\` stands for comes the word \`in\`, and then the term that uses \`${name}\`.`;
      const outside = brackets;
      let bound: Term;
      try {
        bound = statement(c);
      } catch (e) {
        // Without sequencing in the language, a `;` right after the first part can only be a slip for `in`.
        if (e instanceof ParseError && !on.has("seq") && brackets === outside && c.is("sym", ";") && e.pos === c.peek().pos)
          throw new ParseError(`${usesIn} Write \`in\` here instead of \`;\`.`, e.pos);
        throw e;
      }
      let semicolon = false;
      if (c.is("sym", ";")) {
        semicolon = true;
        c.next();
        bound = seq(bound, term(c));
      }
      if (!c.is("id", "in")) c.say(`${usesIn} ${semicolon ? "If the `;` was meant to end the first part, write `in` there instead. " : ""}Expected \`in\` here but found ${c.found()}.`);
      c.next();
      return letIn(name, bound, term(c));
    }
    if (c.eat("id", "case")) {
      scrutinees++;
      const scrut = term(c);
      scrutinees--;
      if (!c.eat("id", "of")) c.say(`After \`case\` and the term to examine comes \`of\`, as in \`case t of inl x ⇒ … | inr y ⇒ …\`. Found ${c.found()} instead.`);
      const branch = (word: "inl" | "inr") => {
        if (!c.eat("id", word)) c.say(`A \`case\` has two branches, written \`inl x ⇒ …\` first and then \`| inr y ⇒ …\`. Expected \`${word}\` here but found ${c.found()}.`);
        const name = binder(c, `after \`${word}\``);
        if (!c.eat("sym", "⇒") && !c.eat("sym", "=>")) c.say(`After \`${word} ${name}\` comes \`⇒\` (or \`=>\`) and what to do in that case. Found ${c.found()} instead.`);
        return { name, body: term(c) };
      };
      const left = branch("inl");
      if (!c.eat("sym", "|")) c.say(`The two branches of a \`case\` are separated by \`|\`. Expected \`| inr y ⇒ …\` here but found ${c.found()}.`);
      const right = branch("inr");
      return caseOf(scrut, left.name, left.body, right.name, right.body);
    }
    return null;
  }

  function statement(c: Cursor): Term {
    const opened = open(c);
    if (opened) return opened;
    const left = ascription(c);
    if (!c.is("sym", ":=")) return left;
    gateTerm(c);
    c.next();
    const right = open(c) ?? ascription(c);
    if (c.is("sym", ":=")) c.say("Assignments do not chain. Put the second one in parentheses if that is what you mean: `a := (b := c)`.");
    return assign(left, right);
  }

  function ascription(c: Cursor): Term {
    let t = application(c);
    while (c.is("id", "as")) {
      if (!on.has("ascribe")) refuse(c.peek(), "ascribe");
      c.next();
      t = ascribe(t, type(c));
    }
    return t;
  }

  function application(c: Cursor): Term {
    gateTerm(c);
    const first = c.peek();
    const head = unary(c);
    // A prefix form written without parentheses around it cannot be given a second argument.
    const bareOperator = (first.kind === "id" && PREFIX_WORDS.has(first.text)) || (first.kind === "sym" && first.text === "!") ? first.text : null;
    return parseApplications(c, head, {
      atAtom,
      atom: postfix,
      abstraction,
      app,
      check(c, soFar) {
        gateTerm(c);
        const next = c.peek();
        if (next.kind === "sym" && next.text === ":")
          c.say("Only a term can be written here. `t : T` is a typing statement (a claim that a term has a type), not a term; leave out the `:` and the type.");
        if (next.kind === "sym" && next.text === ".")
          c.say(
            on.has("pair")
              ? `A \`.\` comes right after \`λx:T\`, or before \`1\` or \`2\` to take one part of a pair (\`p.1\`). Neither fits here.`
              : `A \`.\` only comes right after \`λx:T\`. To write a function, use \`λx:${exampleType}. …\` or \`lambda x:${exampleType}. …\`.`,
          );
        if (next.kind === "id" && Object.hasOwn(OPEN_WORDS, next.text))
          c.say(next.text === "if" ? IF_NEEDS_PARENS : `A ${OPEN_WORDS[next.text]} in this position needs parentheses around it.`);
        if (scrutinees > 0 && next.kind === "id" && next.text === "inl")
          c.say("After `case` and the term to examine comes `of`, as in `case t of inl x ⇒ … | inr y ⇒ …`. Found `inl` instead.");
        if ((next.kind === "id" && PREFIX_WORDS.has(next.text)) || (next.kind === "sym" && next.text === "!")) {
          const sp = next.text === "!" ? "" : " ";
          c.say(`\`${next.text}\` and the term after it need parentheses when they are an argument, as in \`f (${next.text}${sp}x)\`.`);
        }
        if (next.kind === "id" && Object.hasOwn(TYPE_WORDS, next.text)) c.say(`\`${next.text}\` is the name of a type. It cannot be used as a term or as the name of a variable.`);
        if (bareOperator && soFar === head && (atAtom(c) || atLambda(c))) {
          const sp = bareOperator === "!" ? "" : " ";
          c.say(
            `\`${bareOperator}\` takes one argument. Add parentheses to say what you mean: \`${bareOperator}${sp}(f x)\` gives it the result of an application, \`(${bareOperator}${sp}f) x\` applies its result.`,
          );
        }
      },
    });
  }

  function unary(c: Cursor): Term {
    gateTerm(c);
    const arith = parsePrefix<Term>(c, unary);
    if (arith) return arith;
    if (c.eat("id", "fix")) return fix(unary(c));
    if (c.eat("id", "ref")) return ref(unary(c));
    if (c.eat("sym", "!")) return deref(unary(c));
    for (const word of ["inl", "inr"] as const) {
      if (!c.eat("id", word)) continue;
      const inner = unary(c);
      if (!c.eat("id", "as"))
        c.say(`\`${word}\` must say which sum type it builds, as in \`${word} t as T1+T2\`. Expected \`as\` and a sum type here but found ${c.found()}.`);
      return (word === "inl" ? inl : inr)(inner, type(c));
    }
    return postfix(c);
  }

  /** An atom followed by any number of `.1` or `.2`. */
  function postfix(c: Cursor): Term {
    let t = atom(c);
    while (c.is("sym", ".") && c.peek2().kind === "num") {
      if (!on.has("pair")) throw new ParseError(`\`.${c.peek2().text}\` cannot be used here: ${FEATURE_NAMES.pair} are not part of the language in use.`, c.peek().pos);
      c.next();
      const n = c.peek();
      if (n.text !== "1" && n.text !== "2") c.say(`A pair has just two parts: write \`.1\` for the first or \`.2\` for the second, not \`.${n.text}\`.`);
      c.next();
      t = proj(t, n.text === "1" ? 1 : 2);
    }
    return t;
  }

  function abstraction(c: Cursor): Term {
    return parseAbstraction(c, {
      reserved: RESERVED,
      checkName: (c) => checkName(c, "after `λ`"),
      annotation(c, x) {
        if (!c.eat("sym", ":"))
          c.say(`Every parameter needs a type, written after a colon, as in \`λ${x}:${exampleType}. …\`. Here \`λ${x}\` is followed by ${c.found()}.`);
        const ty = type(c);
        if (!c.is("sym", "."))
          c.say(`A \`.\` must separate the parameter \`${x}:${printType(ty)}\` from the body of the function, as in \`λ${x}:${printType(ty)}. …\`. Found ${c.found()} instead.`);
        return ty;
      },
      body: term,
      make: lam,
    });
  }

  function atom(c: Cursor): Term {
    gateTerm(c);
    const constant = parseConstant<Term>(c);
    if (constant) return constant;
    if (c.eat("id", "unit")) return unit;
    if (c.eat("sym", "(")) {
      brackets++;
      const t = term(c);
      if (c.is("sym", ",") && on.has("pair")) pairInParentheses(c, t);
      c.expect("sym", ")");
      brackets--;
      return t;
    }
    if (c.eat("sym", "{")) {
      brackets++;
      const first = term(c);
      if (!c.eat("sym", ",")) c.say(`A pair is written \`{t1, t2}\`, with a comma between its two parts. Expected \`,\` here but found ${c.found()}.`);
      const second = term(c);
      if (c.is("sym", ",")) c.say("A pair has exactly two parts. For three things, put a pair inside a pair: `{a, {b, c}}`.");
      c.expect("sym", "}");
      brackets--;
      return pair(first, second);
    }
    const t = c.peek();
    if (t.kind === "id") {
      const hint = capitals(t.text);
      if (hint) c.say(hint);
      const lower = t.text.toLowerCase();
      if ((lower === "fst" || lower === "snd") && on.has("pair")) c.say(`The parts of a pair \`p\` are written \`p.1\` and \`p.2\` here, not with \`${t.text}\`.`);
      if (!RESERVED.has(t.text)) {
        if (!LOCATION.test(t.text) || !locationNames) {
          c.next();
          return v(t.text);
        }
        // A location is part of the language only with references, and is only written when the caller asks for it.
        if (!on.has("ref")) refuse(t, "ref");
        if (!opts.locations)
          c.say(
            `\`${t.text}\` is the name of a store location: a place where a reference cell is kept while a program runs. A program cannot mention one directly, and a variable cannot have such a name. Use another name, such as \`x\`.`,
          );
        c.next();
        return loc(t.text);
      }
      if (t.text === "if") c.say(IF_NEEDS_PARENS);
      if (Object.hasOwn(OPEN_WORDS, t.text)) c.say(`A ${OPEN_WORDS[t.text]} in this position needs parentheses around it.`);
      if (Object.hasOwn(TYPE_WORDS, t.text))
        c.say(
          t.text === "Unit"
            ? "`Unit` is the name of a type. The value of that type is written `unit`, in lower case."
            : t.text === "Ref"
              ? "`Ref` is the name of a type. To make a new reference cell, write `ref t`, in lower case."
              : `\`${t.text}\` is the name of a type. It cannot be used as a term or as the name of a variable.`,
        );
      if (t.text === "fst" || t.text === "snd") c.say(`The parts of a pair \`p\` are written \`p.1\` and \`p.2\` here, not with \`${t.text}\`.`);
    }
    if (atLambda(c)) c.say("A function in this position needs parentheses around it: `(λx:T. …)`.");
    return c.fail("Expected a term");
  }

  /** `(a, b)`: the comma after `a` has just been met. Points to the pair notation, showing the pair meant when it can be read. */
  function pairInParentheses(c: Cursor, first: Term): never {
    const at = c.peek().pos;
    let meant = "{t1, t2}";
    try {
      c.next();
      const second = term(c);
      if (c.is("sym", ")")) meant = print(pair(first, second));
    } catch (e) {
      if (!(e instanceof ParseError)) throw e;
    }
    throw new ParseError(`Parentheses only group one term. A pair is written with curly brackets: \`${meant}\`.`, at);
  }

  // ---- Contexts, stores and store typings ----------------------------------

  /** Reads `∅` or nothing as the empty list, else entries separated by commas. `∅, entry, …` is fine too. */
  function list<E>(c: Cursor, entry: (c: Cursor) => E): E[] {
    if (c.is("eof")) return [];
    // `empty` is how an empty list is printed with keyboard characters only. (Followed by `:` it is a variable of that name.)
    const emptyWord = c.is("id", EMPTY_WORD) && !(c.peek2().kind === "sym" && [":", "↦", "|->"].includes(c.peek2().text));
    if ((c.is("sym", "∅") || emptyWord) && c.next() && !c.eat("sym", ",")) return [];
    const out: E[] = [];
    do out.push(entry(c));
    while (c.eat("sym", ","));
    if (c.is("id")) c.say(`Put a comma between the entries of the list, before ${c.found()}.`);
    if (c.is("sym", ";")) c.say("The entries of the list are separated by commas, not by `;`.");
    return out;
  }

  function context(c: Cursor): Ctx {
    if (c.is("sym", "Γ"))
      c.say(`\`Γ\` is the book's name for "some context". Here, write the actual list of variables and their types, such as \`x:${exampleType}\`, or leave it empty.`);
    if (c.is("sym", "·") || c.is("sym", "{")) c.say("To write the empty context, leave this blank or write `∅`.");
    return list(c, (c) => {
      const name = binder(c, "in the context");
      if (!c.eat("sym", ":")) c.fail(`Expected \`:\` and the type of \`${name}\`, as in \`${name}:${exampleType}\``);
      return { name, type: type(c) };
    });
  }

  function location(c: Cursor): string {
    const t = c.peek();
    if (t.kind !== "id" || !LOCATION.test(t.text)) c.say(`Expected a store location here, written \`l0\`, \`l1\`, \`l2\` and so on, but found ${c.found()}. ${STORE_MEANING}`);
    return c.next().text;
  }
  const noRepeats = (seen: Set<string>, name: string, pos: number) => {
    if (seen.has(name)) throw new ParseError(`The location \`${name}\` is listed twice. Each location appears once.`, pos);
    seen.add(name);
  };

  /**
   * Called where the value of a store entry starts. Looks ahead for a `↦`
   * before the next comma: that is a second entry begun without a comma, as in
   * `l0 ↦ 0 l1 ↦ 1` or `l0 ↦ 0; l1 ↦ 1`. Without this the term parser would
   * read `0 l1` or `0; l1` as one term and complain about something else.
   */
  function missedComma(c: Cursor): void {
    let nesting = 0;
    for (let n = 0; ; n++) {
      const t = c.ahead(n);
      if (t.kind !== "sym" && t.kind !== "id" && t.kind !== "num") return;
      if (t.kind !== "sym") continue;
      if (t.text === "(" || t.text === "{") nesting++;
      else if (t.text === ")" || t.text === "}") nesting--;
      else if (t.text === "," && nesting <= 0) return;
      else if ((t.text === "↦" || t.text === "|->") && n >= 2) {
        const name = c.ahead(n - 1);
        const before = c.ahead(n - 2);
        if (before.kind === "sym" && before.text === ";")
          throw new ParseError(`The entries of a store are separated by commas, not by \`;\`. Write a comma before \`${name.text}\`.`, before.pos);
        throw new ParseError(`Put a comma between the entries of the list, before \`${name.text}\`.`, name.pos);
      } else if (t.text === "↦" || t.text === "|->") return;
    }
  }

  function store(c: Cursor): Store {
    if (c.is("sym", "{") || c.is("sym", "·")) c.say("To write the empty store, leave this blank or write `∅`.");
    const seen = new Set<string>();
    return list(c, (c): Cell => {
      const at = c.peek().pos;
      const name = location(c);
      noRepeats(seen, name, at);
      if (!c.eat("sym", "↦") && !c.eat("sym", "|->"))
        c.say(`After the location \`${name}\` comes \`↦\` (or \`|->\`) and the value kept there, as in \`${name} ↦ 0\`. Found ${c.found()} instead.`);
      const start = c.peek().pos;
      missedComma(c);
      const value = term(c);
      if (!isValue(value)) {
        // Say truthfully what was found: a variable is not a value, and neither is a term that still needs work or can never finish.
        const found =
          value.tag === "var"
            ? `\`${value.name}\` is a variable, not a value`
            : `\`${print(value)}\` is not a value: it is a term that has not been worked out to a finished answer`;
        throw new ParseError(`A store only holds values, the finished answers such as \`0\` or a function. ${found}. ${STORE_MEANING}`, start);
      }
      return { loc: name, value };
    });
  }

  function storeTyping(c: Cursor): StoreTyping {
    if (c.is("sym", "{") || c.is("sym", "·")) c.say("To write the empty store typing, leave this blank or write `∅`.");
    const seen = new Set<string>();
    return list(c, (c): CellType => {
      const at = c.peek().pos;
      const name = location(c);
      noRepeats(seen, name, at);
      if (!c.eat("sym", ":")) c.fail(`Expected \`:\` and the type of value kept at \`${name}\`, as in \`${name}:${exampleType}\``);
      return { loc: name, type: type(c) };
    });
  }

  return { term, type, context, store, storeTyping };
}

export function parse(src: string, opts: LanguageOptions = {}): ParseResult<Term> {
  return runParser(src, SYMBOLS, parsers(opts).term, "term", depth);
}

export function parseType(src: string, opts: LanguageOptions = {}): ParseResult<Type> {
  return runParser(src, SYMBOLS, parsers(opts).type, "type");
}

/**
 * Reads a context such as `x:Bool, f:Nat→Nat`. The empty string and `∅` both
 * mean the empty context. A later binding of a name hides an earlier one.
 */
export function parseContext(src: string, opts: LanguageOptions = {}): ParseResult<Ctx> {
  return runParser(src, SYMBOLS, parsers(opts).context, "context");
}

/**
 * Reads a store such as `l0 ↦ 0, l1 ↦ λx:Nat. x`: what is kept at each
 * location. The empty string and `∅` mean the empty store. Every entry must be
 * a value; values may mention locations.
 */
export function parseStore(src: string, opts: LanguageOptions = {}): ParseResult<Store> {
  return runParser(src, SYMBOLS, parsers({ ...opts, locations: true }).store, "store");
}

/** Reads a store typing such as `l0:Nat, l1:Nat→Nat`: the type of value kept at each location. */
export function parseStoreTyping(src: string, opts: LanguageOptions = {}): ParseResult<StoreTyping> {
  return runParser(src, SYMBOLS, parsers(opts).storeTyping, "store typing");
}

export interface PrintOptions {
  /** Use only characters found on a keyboard: `lambda` for λ, `->` for →, `*` for ×, `=>` for ⇒, `|->` for ↦. */
  ascii?: boolean;
}

/** Terms that need no parentheses anywhere: names, constants, pairs and projections. */
const isAtomic = (t: Term) =>
  t.tag === "var" || t.tag === "true" || t.tag === "false" || t.tag === "zero" || t.tag === "unit" || t.tag === "loc" || t.tag === "pair" || t.tag === "proj" || isHole(t);
/** Terms whose last part runs on to the right as far as it can. */
const isOpen = (t: Term) => t.tag === "if" || t.tag === "abs" || t.tag === "let" || t.tag === "case";
/** Terms that are kept in parentheses where another part of the same term follows them. */
const isLoose = (t: Term) => isOpen(t) || t.tag === "seq";
/** Terms at least as tight as an ascription: they can sit on either side of `:=`. */
const isTight = (t: Term) => !isLoose(t) && t.tag !== "assign";

function rawPrint(t: Term, opts: PrintOptions): string {
  const wrap = (x: Term, parens: boolean) => (parens ? `(${go(x)})` : go(x));
  const operand = (x: Term) => wrap(x, !isAtomic(x));
  const h = {
    ascii: opts.ascii,
    print: go,
    headParens: (t: Term) => t.tag !== "app" && !isAtomic(t),
    argParens: (t: Term) => !isAtomic(t),
    atomic: isAtomic,
    open: isLoose,
  };
  /**
   * A body: the part of a function, an `else`, a `let … in` or a `case` branch
   * that runs on to the right. The parser would read `c := true; !c` there
   * without help, but a reader may take the `;` or `:=` to end the body, so
   * the parentheses are kept: `λc:Ref Bool. (c := true; !c)`.
   */
  const body = (x: Term) => wrap(x, x.tag === "seq" || x.tag === "assign");
  function go(t: Term): string {
    switch (t.tag) {
      case "abs":
        return `${opts.ascii ? "lambda " : "λ"}${typeof t.param === "string" ? t.param : HOLE_TEXT}:${printType(t.type, opts)}. ${body(t.body)}`;
      case "if": {
        const inner = (x: Term) => wrap(x, isLoose(x));
        return `if ${inner(t.guard)} then ${inner(t.thn)} else ${body(t.els)}`;
      }
      case "var":
      case "app":
        return printLambda(t, h)!;
      case "unit":
        return "unit";
      case "loc":
        return t.name;
      case "seq":
        return `${wrap(t.first, isLoose(t.first))}; ${go(t.second)}`;
      case "ascribe":
        return `${wrap(t.t, !isTight(t.t) || t.t.tag === "inl" || t.t.tag === "inr")} as ${printType(t.type, opts)}`;
      case "let":
        return `let ${t.name} = ${wrap(t.bound, isLoose(t.bound))} in ${body(t.body)}`;
      case "pair":
        return `{${go(t.first)}, ${go(t.second)}}`;
      case "proj":
        return `${operand(t.t)}.${t.index}`;
      case "inl":
      case "inr":
        return `${t.tag} ${operand(t.t)} as ${printType(t.type, opts)}`;
      case "case": {
        const to = opts.ascii ? "=>" : "⇒";
        return `case ${wrap(t.scrut, isLoose(t.scrut))} of inl ${t.lname} ${to} ${wrap(t.lbody, isLoose(t.lbody) || t.lbody.tag === "assign")} | inr ${t.rname} ${to} ${body(t.rbody)}`;
      }
      case "fix":
      case "ref":
        return `${t.tag} ${operand(t.t)}`;
      case "deref":
        return `!${operand(t.t)}`;
      case "assign":
        return `${wrap(t.target, !isTight(t.target))} := ${wrap(t.value, !isTight(t.value))}`;
      default:
        return printArith(t, h);
    }
  }
  return go(t);
}

/**
 * Prints with the fewest parentheses that `parse` reads back as the same term,
 * plus a few that make a term easier to read (around a function or a `;` in
 * the middle of a larger term, and around a sequence or an assignment that is
 * the body of a function, an `else`, a `let` or a `case` branch).
 *
 * Never throws. A part that is missing or is not a term prints as `?`, so a
 * half-built term prints as far as it goes (`if ? then 0 else ?`). A term too
 * deeply nested to print gives a placeholder.
 */
export function print(t: Term, opts: PrintOptions = {}): string {
  return total(
    () => rawPrint(wellFormed(t) ? t : repair(t), opts ?? {}),
    () => TOO_LARGE_TO_SHOW,
  );
}

const name = (x: unknown): string => (typeof x === "string" ? x : HOLE_TEXT);
/** Prints a list of entries; the empty list is `∅`, or the word `empty` in ASCII. Something that is not a list prints as `?`. */
function printList<E>(list: readonly E[], opts: PrintOptions, entry: (e: E) => string): string {
  if (!Array.isArray(list)) return HOLE_TEXT;
  if (list.length === 0) return opts?.ascii ? EMPTY_WORD : "∅";
  return list.map((e) => (e && typeof e === "object" ? entry(e) : HOLE_TEXT)).join(", ");
}

/** Prints a context; the empty one is `∅` (the word `empty` in ASCII). Never throws. */
export function printContext(ctx: Ctx, opts: PrintOptions = {}): string {
  return printList(ctx, opts, (b) => `${name(b.name)}:${printType(b.type, opts)}`);
}

/** Prints a store, such as `l0 ↦ 0, l1 ↦ true`; the empty one is `∅` (the word `empty` in ASCII). Never throws. */
export function printStore(store: Store, opts: PrintOptions = {}): string {
  return printList(store, opts, (c) => `${name(c.loc)} ${opts?.ascii ? "|->" : "↦"} ${print(c.value, opts)}`);
}

/** Prints a store typing, such as `l0:Nat, l1:Bool`; the empty one is `∅` (the word `empty` in ASCII). Never throws. */
export function printStoreTyping(sigma: StoreTyping, opts: PrintOptions = {}): string {
  return printList(sigma, opts, (c) => `${name(c.loc)}:${printType(c.type, opts)}`);
}

export { STORE_MEANING };
