// A small shared lexer and token cursor for every calculus's parser.

export interface Token {
  /** "bad" is something no token can start with; the parser fails when it reaches it. */
  kind: "id" | "num" | "sym" | "eof" | "bad";
  text: string;
  /** 0-based offset into the source. */
  pos: number;
  /** For a "bad" token that deserves more than "Unexpected character": the whole message. */
  message?: string;
}

export class ParseError extends Error {
  constructor(
    message: string,
    public pos: number,
  ) {
    super(message);
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string; pos: number };

const PLAIN_ID = /[A-Za-z_][A-Za-z0-9_']*/y;
const NUM = /[0-9]+/y;
const NAME_CHAR = /[A-Za-z_']/;

/** `letters` are more letters that a name may start with, such as `Γ`. */
export function lex(src: string, symbols: readonly string[], letters = ""): Token[] {
  const ID = letters ? new RegExp(`[A-Za-z_${letters}][A-Za-z0-9_']*`, "y") : PLAIN_ID;
  const syms = [...symbols].sort((a, b) => b.length - a.length);
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    if (/\s/.test(src[i]!)) {
      i++;
      continue;
    }
    const sym = syms.find((s) => src.startsWith(s, i));
    if (sym) {
      out.push({ kind: "sym", text: sym, pos: i });
      i += sym.length;
      continue;
    }
    ID.lastIndex = i;
    NUM.lastIndex = i;
    const m = ID.exec(src) ?? NUM.exec(src);
    if (!m) {
      // Stop here, but let the parser report any earlier mistake first.
      out.push({ kind: "bad", text: String.fromCodePoint(src.codePointAt(i)!), pos: i });
      return out;
    }
    const isNum = /[0-9]/.test(m[0][0]!);
    const after = src[i + m[0].length];
    if (isNum && after !== undefined && NAME_CHAR.test(after)) {
      ID.lastIndex = i + m[0].length;
      const glued = m[0] + (ID.exec(src)?.[0] ?? after);
      out.push({
        kind: "bad",
        text: glued,
        pos: i,
        message: `\`${glued}\` runs a number straight into a name. Put a space between them (\`${m[0]} ${glued.slice(m[0].length)}\`), or start the name with a letter.`,
      });
      return out;
    }
    out.push({ kind: isNum ? "num" : "id", text: m[0], pos: i });
    i += m[0].length;
  }
  out.push({ kind: "eof", text: "", pos: src.length });
  return out;
}

export class Cursor {
  private i = 0;
  constructor(private toks: Token[]) {}

  peek(): Token {
    return this.toks[this.i]!;
  }
  /** The token after the next one (the last token if there is none). */
  peek2(): Token {
    return this.toks[Math.min(this.i + 1, this.toks.length - 1)]!;
  }
  /** The token `n` places after the next one (before it, for a negative `n`); the first or last token if there is none. */
  ahead(n: number): Token {
    return this.toks[Math.max(0, Math.min(this.i + n, this.toks.length - 1))]!;
  }
  next(): Token {
    const t = this.toks[this.i]!;
    if (t.kind !== "eof" && t.kind !== "bad") this.i++;
    return t;
  }
  /** Where the cursor is, for a parser that has to try one reading and go back for another (see `reset`). */
  mark(): number {
    return this.i;
  }
  reset(mark: number): void {
    this.i = mark;
  }
  is(kind: Token["kind"], text?: string): boolean {
    const t = this.peek();
    return t.kind === kind && (text === undefined || t.text === text);
  }
  /** Consumes the token if it matches. */
  eat(kind: Token["kind"], text: string): boolean {
    if (!this.is(kind, text)) return false;
    this.next();
    return true;
  }
  expect(kind: Token["kind"], text: string): void {
    if (!this.eat(kind, text)) this.fail(`Expected \`${text}\``);
  }
  /** How a message names the next token. */
  found(): string {
    const t = this.peek();
    return t.kind === "eof" ? "the end of the input" : `\`${t.text}\``;
  }
  private bad(): void {
    const t = this.peek();
    if (t.kind === "bad") throw new ParseError(t.message ?? `Unexpected character \`${t.text}\``, t.pos);
  }
  /** Fails with "<what> but found <the next token>". `what` is a short phrase such as "Expected a term". */
  fail(what: string): never {
    this.bad();
    throw new ParseError(`${what}${what.length > 48 ? "," : ""} but found ${this.found()}`, this.peek().pos);
  }
  /** Fails at the next token with a message made of whole sentences. */
  say(message: string): never {
    this.bad();
    throw new ParseError(message, this.peek().pos);
  }
}

/**
 * The most a source text may hold, counted in words and symbols. Parentheses
 * and the word `succ` are free, so that the printed form of a term that was
 * read (which spells the number 3 as `succ (succ (succ 0))` and may add
 * parentheses) is never refused for its length.
 */
export const MAX_SOURCE_LENGTH = 2000;
/** A cap on raw characters, far above anything printed from a term that was read. */
const MAX_RAW_LENGTH = 1_000_000;
/** The deepest nesting a parsed term may have. Every operation on terms is safe well beyond it. */
export const MAX_TERM_DEPTH = 500;

const FREE = (t: Token) => (t.kind === "sym" && (t.text === "(" || t.text === ")")) || (t.kind === "id" && t.text === "succ");

/**
 * Lexes, runs `parse`, and requires that it consumed the whole input. `what`
 * names the thing being read. `depth`, when given, measures the nesting of the
 * result so that a term too deep to work with is refused here.
 */
export function runParser<T>(
  src: string,
  symbols: readonly string[],
  parse: (c: Cursor) => T,
  what = "term",
  depth?: (value: T) => number,
  letters?: string,
): ParseResult<T> {
  const tooLong: ParseResult<T> = {
    ok: false,
    message: `That is too long to read here; keep it under ${MAX_SOURCE_LENGTH} words and symbols.`,
    pos: Math.min(src.length, MAX_RAW_LENGTH),
  };
  if (src.length > MAX_RAW_LENGTH) return tooLong;
  const tooDeep: ParseResult<T> = {
    ok: false,
    message: `That ${what} is nested too deeply to work with here (more than ${MAX_TERM_DEPTH} levels).`,
    pos: 0,
  };
  try {
    const tokens = lex(src, symbols, letters);
    let counted = 0;
    for (const t of tokens) {
      if (!FREE(t) && ++counted > MAX_SOURCE_LENGTH + 1) return { ...tooLong, pos: t.pos };
    }
    const c = new Cursor(tokens);
    const value = parse(c);
    if (!c.is("eof")) c.fail(`Expected the end of the ${what}`);
    if (depth && depth(value) > MAX_TERM_DEPTH) return tooDeep;
    return { ok: true, value };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, message: e.message, pos: e.pos };
    if (e instanceof RangeError) return tooDeep;
    throw e;
  }
}
