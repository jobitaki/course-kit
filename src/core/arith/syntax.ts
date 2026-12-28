// Parser and pretty-printer for arithmetic expressions in the textbook's notation.
//
//   t ::= if t then t else t | u
//   u ::= succ u | pred u | iszero u | a
//   a ::= true | false | 0 | <numeral> | ( t )
//
// A numeral n is shorthand for succ applied n times to 0. The book writes the
// argument of succ/pred/iszero in parentheses unless it is atomic, and the
// printer does the same; the parser also accepts `succ succ 0`.
import { HOLE_TEXT, isHole, TOO_LARGE_TO_SHOW, total } from "../derivation";
import { Cursor, ParseError, runParser, type ParseResult } from "../lexer";
import { depth, repair, up, wellFormed, type ArithNode, type Term } from "./ast";

const SYMBOLS = ["(", ")"];
const MAX_NUMERAL = 64;
export const PREFIX: ReadonlySet<string> = new Set(["succ", "pred", "iszero"]);
export const IF_NEEDS_PARENS = "A conditional in this position needs parentheses around it: `(if … then … else …)`.";

const ARITH_WORDS: readonly string[] = ["true", "false", "if", "then", "else", "succ", "pred", "iszero"];

/**
 * A hint for `True`, `FALSE` and the like, or null. `words` lists the words of
 * the language in use (those of arithmetic when left out); all of them are
 * written in lower case.
 */
export function capitalHint(word: string, words: readonly string[] = ARITH_WORDS): string | null {
  const lower = word.toLowerCase();
  if (word !== lower && words.includes(lower)) return `\`${word}\` is not a word of this language. Write \`${lower}\`, all in lower case.`;
  return null;
}

// The three parsing functions below serve any host term type T: each returns
// null, consuming nothing, when the next token does not start its construct.

/** `if t then t else t`, with `term` parsing each of the three parts. */
export function parseIf<T>(c: Cursor, term: (c: Cursor) => T): T | null {
  if (!c.eat("id", "if")) return null;
  const guard = term(c);
  c.expect("id", "then");
  const thn = term(c);
  c.expect("id", "else");
  return up<T>({ tag: "if", guard, thn, els: term(c) });
}

/** `succ u`, `pred u` or `iszero u`, with `operand` parsing u. */
export function parsePrefix<T>(c: Cursor, operand: (c: Cursor) => T): T | null {
  const t = c.peek();
  if (t.kind !== "id" || !PREFIX.has(t.text)) return null;
  c.next();
  return up<T>({ tag: t.text as "succ" | "pred" | "iszero", t: operand(c) });
}

/** `true`, `false`, or a numeral (shorthand for that many `succ`s around `0`). */
export function parseConstant<T>(c: Cursor): T | null {
  if (c.eat("id", "true")) return up<T>({ tag: "true" });
  if (c.eat("id", "false")) return up<T>({ tag: "false" });
  if (!c.is("num")) return null;
  const n = Number(c.peek().text);
  if (n > MAX_NUMERAL) throw new ParseError(`Numbers above ${MAX_NUMERAL} are not supported here.`, c.peek().pos);
  c.next();
  let t = up<T>({ tag: "zero" });
  for (let i = 0; i < n; i++) t = up<T>({ tag: "succ", t });
  return t;
}

/**
 * Prints an arithmetic construct of any host. `atomic` says which subterms can
 * follow `succ` without parentheses; `open` says which subterms run on to the
 * right as far as they can and so need parentheses before `then` or `else`.
 */
export function printArith<T>(t: ArithNode<T>, h: { print(t: T): string; atomic(t: T): boolean; open(t: T): boolean }): string {
  switch (t.tag) {
    case "true":
    case "false":
      return t.tag;
    case "zero":
      return "0";
    case "succ":
    case "pred":
    case "iszero":
      return `${t.tag} ${h.atomic(t.t) ? h.print(t.t) : `(${h.print(t.t)})`}`;
    case "if": {
      const inner = (x: T) => (h.open(x) ? `(${h.print(x)})` : h.print(x));
      return `if ${inner(t.guard)} then ${inner(t.thn)} else ${h.print(t.els)}`;
    }
    default:
      // A hole in a half-built term (see `HOLE`).
      return HOLE_TEXT;
  }
}

const term = (c: Cursor): Term => parseIf(c, term) ?? unary(c);
const unary = (c: Cursor): Term => parsePrefix(c, unary) ?? atom(c);

function atom(c: Cursor): Term {
  const k = parseConstant<Term>(c);
  if (k) return k;
  if (c.eat("sym", "(")) {
    const t = term(c);
    c.expect("sym", ")");
    return t;
  }
  if (c.is("id", "if")) c.say(IF_NEEDS_PARENS);
  const hint = c.is("id") ? capitalHint(c.peek().text) : null;
  if (hint) c.say(hint);
  return c.fail("Expected a term");
}

export function parse(src: string): ParseResult<Term> {
  return runParser(src, SYMBOLS, term, "term", depth);
}

const isAtom = (t: Term) => t.tag === "true" || t.tag === "false" || t.tag === "zero" || isHole(t);
const PRINTING = { print, atomic: isAtom, open: (t: Term) => t.tag === "if" };

function print(t: Term): string {
  return printArith(t, PRINTING);
}
/**
 * Prints a term. Never throws: a part that is missing or is not a term prints
 * as `?` (so a half-built term such as `succ` with nothing inside is `succ ?`),
 * and a term too deeply nested to print gives a placeholder.
 */
const safePrint = (t: Term): string => total(() => print(wellFormed(t) ? t : repair(t)), () => TOO_LARGE_TO_SHOW);
export { safePrint as print };
