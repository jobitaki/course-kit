// How function symbols and predicates are written.

/** How a function symbol or a predicate is written. The first symbol of a list is the one printed; the others may be typed. */
export type Notation =
  /** `size(t)`, or just the name when there is nothing to apply it to. */
  | { kind: "call" }
  /** `succ t`: one argument, in parentheses unless it is a single word. */
  | { kind: "prefix" }
  /** `A ∪ B`. A higher `prec` binds tighter. */
  | {
      kind: "infix";
      symbols: string[];
      prec?: number;
      /** For a predicate: what may be typed for its opposite, `∉` for "is not in". It is printed with `¬`, unless `printsNegated`. */
      negated?: string[];
      printsNegated?: boolean;
      /** `A→B→C` is `A→(B→C)`. */
      right?: boolean;
      /** Printed without spaces around it. */
      tight?: boolean;
      /**
       * Parentheses are printed around an operand that is itself written with such a sign, also where it could be read
       * back without them: "others" where it is another sign, "all" where it is the same one too.
       */
      parens?: "others" | "all";
    }
  /**
   * `|A|`, `{x}`. With `several`, more than one thing may stand inside, with
   * commas between them: `{1, 2}` is read as `{1} ∪ {2}` with "union" for
   * `join`, and `{}` as `none`.
   */
  | { kind: "around"; open: string; close: string; several?: { join: string; none: string } }
  /** `if a then b else c`. */
  | { kind: "if" }
  /** A thing with no arguments that has its own symbol: `∅`. */
  | { kind: "constant"; symbols: string[] }
  /** For a predicate of one argument: `t is a value`. */
  | { kind: "phrase"; text: string }
  /** Only for the constructor of the next number: `n + 1`. */
  | { kind: "next" }
  // The notations of calculi with functions (theories in lambda.ts).
  /** `λx:T. t`: a name, a type and a term. */
  | { kind: "lambda" }
  /** `t1 t2`. */
  | { kind: "apply" }
  /** A name used as a term. Nothing is written for it: `x`. */
  | { kind: "name" }
  /** `Γ, x:T`. */
  | { kind: "extend" }
  /** `[x ↦ s]t`. */
  | { kind: "substitution" }
  /** For a predicate: `Γ ⊢ t : T`, and `⊢ t : T` when Γ is the constant called `none`. */
  | { kind: "judgment"; none: string }
  /** For a predicate: `x:T ∈ Γ`. */
  | { kind: "binding" };

/** What may be typed for the signs of these notations, the printed one first. */
export const LAMBDA = ["λ", "\\"];
export const TURNSTILE = ["⊢", "|-"];
export const MAPS_TO = ["↦", "|->"];

/** What may be typed for a function symbol or predicate, the printed form first. */
export function symbolsOf(d: { name: string; notation: Notation }): string[] {
  const n = d.notation;
  if (n.kind === "infix" || n.kind === "constant") return n.symbols;
  if (n.kind === "around") return [n.open, n.close];
  if (n.kind === "lambda") return LAMBDA;
  if (n.kind === "substitution") return MAPS_TO;
  if (n.kind === "judgment") return TURNSTILE;
  return n.kind === "call" || n.kind === "prefix" ? [d.name] : [];
}
