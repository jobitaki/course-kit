// The types of `simple`: the base types, function types (chapter 9), and the
// types of the chapter 11 and 13 extensions.
//
//   T1→T2    a function that takes a T1 and gives back a T2
//   T1×T2    a pair of a T1 and a T2
//   T1+T2    either a T1 (tagged `inl`) or a T2 (tagged `inr`)
//   Ref T    a reference cell holding a T
//   Unit     the type whose only value is `unit`
//
// How tightly the type operators bind, loosest first: `→`, then `+`, then `×`,
// then `Ref`. All of them group to the right. So `Ref Nat×Bool+Unit→Nat`
// means `(((Ref Nat)×Bool)+Unit)→Nat`, and `A→B→C` means `A→(B→C)`.
import type { Type as BaseType } from "../tyarith/types";

export type Type =
  | BaseType
  | { tag: "Unit" }
  | { tag: "Arrow"; from: Type; to: Type }
  | { tag: "Prod"; first: Type; second: Type }
  | { tag: "Sum"; left: Type; right: Type }
  | { tag: "Ref"; of: Type };

export { Bool, Nat } from "../tyarith/types";
export const Unit: Type = { tag: "Unit" };
export const arrow = (from: Type, to: Type): Type => ({ tag: "Arrow", from, to });
export const prod = (first: Type, second: Type): Type => ({ tag: "Prod", first, second });
export const sum = (left: Type, right: Type): Type => ({ tag: "Sum", left, right });
export const refTo = (of: Type): Type => ({ tag: "Ref", of });

/** The types directly inside a type, left to right. */
export function typeParts(t: Type): Type[] {
  switch (t.tag) {
    case "Arrow":
      return [t.from, t.to];
    case "Prod":
      return [t.first, t.second];
    case "Sum":
      return [t.left, t.right];
    case "Ref":
      return [t.of];
    default:
      return [];
  }
}

export function typeEq(a: Type, b: Type): boolean {
  // The very same object is the same type. Types built by `typeOf` share their parts, so this is the usual case.
  if (a === b) return true;
  if (a.tag !== b.tag) return false;
  const pa = typeParts(a);
  const pb = typeParts(b);
  return pa.every((x, i) => typeEq(x, pb[i]!));
}

/** Binding strength for printing: a part is parenthesised when it binds more loosely than its place allows. */
const LEVEL: Readonly<Record<Type["tag"], number>> = { Arrow: 0, Sum: 1, Prod: 2, Ref: 3, Bool: 4, Nat: 4, Unit: 4 };

const isTypeNode = (t: unknown): t is Type => !!t && typeof t === "object" && typeof (t as Type).tag === "string" && Object.hasOwn(LEVEL, (t as Type).tag);

function rawPrintType(t: Type, opts: { ascii?: boolean }): string {
  // A part that is missing or is not a type prints as `?`.
  if (!isTypeNode(t)) return "?";
  const at = (x: Type, min: number) => (isTypeNode(x) && LEVEL[x.tag] < min ? `(${rawPrintType(x, opts)})` : rawPrintType(x, opts));
  switch (t.tag) {
    case "Arrow":
      return `${at(t.from, 1)}${opts.ascii ? "->" : "→"}${at(t.to, 0)}`;
    case "Sum":
      return `${at(t.left, 2)}+${at(t.right, 1)}`;
    case "Prod":
      return `${at(t.first, 3)}${opts.ascii ? "*" : "×"}${at(t.second, 2)}`;
    case "Ref":
      return `Ref ${at(t.of, 3)}`;
    default:
      return t.tag;
  }
}

/**
 * Prints a type with the fewest parentheses that `parseType` reads back as
 * the same type. Never throws: a part that is missing or is not a type prints
 * as `?`, and a type too large or too deeply nested to print gives a
 * placeholder.
 */
export function printType(t: Type, opts: { ascii?: boolean } = {}): string {
  if (typeTooLarge(t)) return TYPE_TOO_LARGE_TO_SHOW;
  try {
    return rawPrintType(t, opts ?? {});
  } catch (e) {
    if (e instanceof RangeError) return TYPE_TOO_LARGE_TO_SHOW;
    throw e;
  }
}
export const TYPE_TOO_LARGE_TO_SHOW = "(a type too large to show)";

/** Number of constructors in a type. */
export const typeSize = (t: Type): number => typeParts(t).reduce((n, p) => n + typeSize(p), 1);

/**
 * The largest type the typechecker works with, counted in constructors.
 * Nothing a lesson needs comes near it. The limit matters because a term can
 * double the size of its type at every step (`let a = {x,x} in let b = {a,a}
 * in …`), so that a short term has a type with millions of parts.
 */
export const MAX_TYPE_SIZE = 10_000;

/**
 * Whether a type has more than `max` constructors. A loop that stops as soon
 * as the answer is known, so it is quick even for a type with shared parts
 * that would be astronomically large written out. Never throws.
 */
export function typeTooLarge(t: unknown, max = MAX_TYPE_SIZE): boolean {
  let n = 0;
  const todo: unknown[] = [t];
  while (todo.length) {
    const x = todo.pop();
    if (++n > max) return true;
    if (isTypeNode(x)) for (const part of typeParts(x)) todo.push(part);
  }
  return false;
}

/**
 * Whether a value really is a type: every constructor known and every part
 * present, and no larger than `MAX_TYPE_SIZE`. Never throws.
 */
export function wellFormedType(t: unknown): t is Type {
  let n = 0;
  const todo: unknown[] = [t];
  while (todo.length) {
    const x = todo.pop();
    if (++n > MAX_TYPE_SIZE || !isTypeNode(x)) return false;
    for (const part of typeParts(x)) todo.push(part);
  }
  return true;
}
