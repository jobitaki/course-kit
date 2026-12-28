// The types of chapter 8: Bool for true-or-false answers, Nat for the numbers 0, 1, 2 and so on.
import { runParser, type Cursor, type ParseResult } from "../lexer";

export type Type = { tag: "Bool" } | { tag: "Nat" };

export const Bool: Type = { tag: "Bool" };
export const Nat: Type = { tag: "Nat" };

export const typeEq = (a: Type, b: Type): boolean => a.tag === b.tag;
/** Prints a type. Never throws: something that is not a type prints as `?`. */
export const printType = (t: Type): string => (t && (t.tag === "Bool" || t.tag === "Nat") ? t.tag : "?");

/** `Bool` or `Nat` if one comes next, else null with nothing consumed. Larger calculi reuse this. */
export function parseBaseType(c: Cursor): Type | null {
  if (c.eat("id", "Bool")) return Bool;
  if (c.eat("id", "Nat")) return Nat;
  return null;
}

/** A hint for a type name written with the wrong capitals or borrowed from another language, or null. */
export function typeNameHint(word: string): string | null {
  const lower = word.toLowerCase();
  if (word === "Bool" || word === "Nat") return null;
  if (lower === "bool" || lower === "boolean") return `Type names start with a capital letter: write \`Bool\`, not \`${word}\`.`;
  if (lower === "nat") return `Type names start with a capital letter: write \`Nat\`, not \`${word}\`.`;
  if (lower === "int" || lower === "integer" || lower === "number") return `The type of numbers is called \`Nat\` here (the numbers 0, 1, 2 and so on), not \`${word}\`.`;
  return null;
}

export function parseType(src: string): ParseResult<Type> {
  return runParser(
    src,
    [],
    (c) => {
      const base = parseBaseType(c);
      if (base) return base;
      const hint = c.is("id") ? typeNameHint(c.peek().text) : null;
      if (hint) c.say(hint);
      return c.fail("Expected a type, which here is `Bool` or `Nat`");
    },
    "type",
  );
}
