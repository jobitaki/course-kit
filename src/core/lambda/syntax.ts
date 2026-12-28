// Parser and pretty-printer for the untyped lambda calculus in the textbook's notation.
//
//   t ::= λx. t | p
//   p ::= a | p a | p λx. t        application associates to the left;
//   a ::= x | ( t )                an abstraction body extends as far right as possible
//
// `λ`, `lambda` and `\` all introduce an abstraction.
import { Cursor, runParser, type ParseResult } from "../lexer";
import { HOLE_TEXT, isHole, TOO_LARGE_TO_SHOW, total, type Tagged } from "../derivation";
import { app, asLambda, depth, lam, repair, v, wellFormed, type Term } from "./ast";

const SYMBOLS = ["(", ")", ".", "λ", "\\"];
const NO_NUMBERS = "This language has only variables, functions and applications, no numbers. A variable or `(` can come here.";
const RESERVED = new Set(["lambda"]);

export const atLambda = (c: Cursor) => c.is("sym", "λ") || c.is("sym", "\\") || c.is("id", "lambda");
const atAtom = (c: Cursor) => c.is("sym", "(") || (c.is("id") && !RESERVED.has(c.peek().text));

// The two parsing functions and the printer below serve any host term type T.

/**
 * A run of applications starting from the already parsed `head`: each further
 * atom is one more argument (so application associates to the left), and a
 * function written without parentheses can only be the last argument, because
 * its body runs on to the right as far as it can. `check` may refuse the next
 * token with a helpful message before it is looked at.
 */
export function parseApplications<T>(
  c: Cursor,
  head: T,
  h: { atAtom(c: Cursor): boolean; atom(c: Cursor): T; abstraction(c: Cursor): T; app(fn: T, arg: T): T; check?(c: Cursor, soFar: T): void },
): T {
  let t = head;
  for (;;) {
    h.check?.(c, t);
    if (atLambda(c)) return h.app(t, h.abstraction(c));
    if (!h.atAtom(c)) return t;
    t = h.app(t, h.atom(c));
  }
}

/**
 * `λx<annotation>. body`, with the cursor on the λ. `annotation` reads whatever
 * the host writes between the variable and the dot (nothing here, `:T` in a
 * typed calculus) and may fail with a message of its own.
 */
export function parseAbstraction<T, A>(
  c: Cursor,
  h: {
    reserved: ReadonlySet<string>;
    /** May refuse the token where the variable name should be, with a message of its own. */
    checkName?(c: Cursor): void;
    annotation(c: Cursor, name: string): A;
    body(c: Cursor): T;
    make(param: string, annotation: A, body: T): T;
  },
): T {
  c.next();
  h.checkName?.(c);
  const x = c.peek();
  if (x.kind !== "id" || h.reserved.has(x.text)) c.fail("Expected a variable name after λ");
  c.next();
  const annotation = h.annotation(c, x.text);
  c.expect("sym", ".");
  return h.make(x.text, annotation, h.body(c));
}

const STRAY_DOT = "A `.` only comes right after `λx`. To write a function, use `λx. …` or `lambda x. …`.";

/**
 * Prints a variable, function or application of any host, or returns null for
 * any other construct. `annotation` is what the host writes after a function's
 * variable; `headParens` and `argParens` say which terms need parentheses as
 * the left and right half of an application.
 */
export function printLambda<T extends Tagged>(
  t: T,
  h: { ascii?: boolean; print(t: T): string; annotation?(t: T): string; headParens(t: T): boolean; argParens(t: T): boolean },
): string | null {
  const l = asLambda(t);
  if (l.tag === "var") return l.name;
  if (l.tag === "abs") return `${h.ascii ? "lambda " : "λ"}${l.param}${h.annotation?.(t) ?? ""}. ${h.print(l.body)}`;
  if (l.tag !== "app") return null;
  const wrap = (x: T, parens: boolean) => (parens ? `(${h.print(x)})` : h.print(x));
  return `${wrap(l.fn, h.headParens(l.fn))} ${wrap(l.arg, h.argParens(l.arg))}`;
}

function term(c: Cursor): Term {
  if (atLambda(c)) return abstraction(c);
  return parseApplications(c, atom(c), {
    atAtom,
    atom,
    abstraction,
    app,
    check(c) {
      if (c.is("num")) c.say(NO_NUMBERS);
      if (c.is("sym", ".")) c.say(STRAY_DOT);
    },
  });
}

function abstraction(c: Cursor): Term {
  return parseAbstraction(c, {
    reserved: RESERVED,
    annotation(c, x) {
      if (c.is("id")) c.say(`A \`.\` must come right after \`λ${x}\`. Each λ introduces one variable; for two, write \`λx. λy. …\`.`);
    },
    body: term,
    make: (x, _none, body) => lam(x, body),
  });
}

function atom(c: Cursor): Term {
  if (c.eat("sym", "(")) {
    const t = term(c);
    c.expect("sym", ")");
    return t;
  }
  if (atAtom(c)) return v(c.next().text);
  if (c.is("num")) c.say(NO_NUMBERS);
  return c.fail("Expected a term");
}

export function parse(src: string): ParseResult<Term> {
  return runParser(src, SYMBOLS, term, "term", depth);
}

/**
 * Prints a term. Never throws: a part that is missing or is not a term prints
 * as `?`, and a term too deeply nested to print gives a placeholder.
 */
export function print(t: Term, opts: { ascii?: boolean } = {}): string {
  const h = { ascii: opts?.ascii, print: go, headParens: (t: Term) => t.tag === "abs", argParens: (t: Term) => t.tag !== "var" && !isHole(t) };
  function go(t: Term): string {
    return printLambda(t, h) ?? HOLE_TEXT;
  }
  return total(
    () => go(wellFormed(t) ? t : repair(t)),
    () => TOO_LARGE_TO_SHOW,
  );
}
