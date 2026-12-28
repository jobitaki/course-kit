// Draws the derivation of a term's next step as TeX, straight from the core,
// so a lesson's picture cannot disagree with the rules.
import * as arith from "../core/arith";
import * as lambda from "../core/lambda";
import type { Deriv } from "../core/derivation";
import type { Calculus, DerivationRef } from "./types";
import { judgmentOps, type AnyDeriv, type JudgmentOps } from "./lang";

/** Terms are page-authored, but escape them anyway: only plain text may reach \texttt. */
const tt = (s: string) => String.raw`\texttt{${s.replace(/[\\{}$&#^_%~]/g, (c) => (c === "\\" ? String.raw`\textbackslash{}` : `\\${c}`))}}`;

function stack<T>(d: Deriv<{ from: T; to: T }>, print: (t: T) => string): string {
  const line = String.raw`${tt(print(d.conclusion.from))} \;\longrightarrow\; ${tt(print(d.conclusion.to))}`;
  const label = String.raw`\;\;\scriptsize\textsf{${d.rule}}`;
  const above = d.premises.map((p) => stack(p, print)).join(String.raw`\qquad `);
  return String.raw`\dfrac{${above}}{${line}}${label}`;
}

export interface DerivationPicture {
  tex: string;
  /** The same content in words, for screen readers. */
  words: string;
}

function picture<T>(src: string, lang: { parse(s: string): { ok: true; value: T } | { ok: false }; step(t: T): Deriv<{ from: T; to: T }> | null; print(t: T): string }): DerivationPicture | null {
  const parsed = lang.parse(src);
  const d = parsed.ok ? lang.step(parsed.value) : null;
  if (!d) return null;
  const lines: string[] = [];
  for (let n: typeof d | undefined = d; n; n = n.premises[0]) lines.push(`${lang.print(n.conclusion.from)} steps to ${lang.print(n.conclusion.to)} by ${n.rule}`);
  return { tex: stack(d, lang.print), words: `Derivation, from the bottom line up: ${lines.join("; because ")}.` };
}

/** A derivation of any shape (a typing derivation branches), drawn with the statement printer of its language. */
function tree(d: AnyDeriv, j: JudgmentOps): string {
  const above = d.premises.map((p) => tree(p, j)).join(String.raw`\qquad `);
  return String.raw`\dfrac{${above}}{${j.tex(d.conclusion)}}\;\;\scriptsize\textsf{${d.rule}}`;
}

/** The same derivation in words, bottom line first, premises left to right. */
function treeWords(d: AnyDeriv, j: JudgmentOps): string[] {
  return [`${j.print(d.conclusion)} by ${d.rule}`, ...d.premises.flatMap((p) => treeWords(p, j))];
}

/**
 * The picture of a derivation the core builds: a term's next step, or with
 * `judgment: "typing"` its typing (in `ctx`, for a language with contexts).
 * Null when the term does not read, takes no step, or has no type.
 */
export function derivationPicture(calculus: Calculus, term: string, of: Partial<Pick<DerivationRef, "judgment" | "ctx" | "features" | "store" | "sigma">> = {}): DerivationPicture | null {
  const kind = of.judgment ?? "eval";
  if (kind === "eval" && calculus === "arith") return picture(term, arith);
  if (kind === "eval" && calculus === "lambda") return picture(term, lambda);
  if (calculus === "arith" || calculus === "lambda") return null;
  const j = judgmentOps(calculus === "simple" ? { calculus, features: of.features } : { calculus }, kind);
  // With references: a step starts from `store`, and a typing has the store typing `sigma` after a bar, as its statement does.
  const d = j?.solve(term, { ctx: of.sigma !== undefined ? `${of.ctx ?? ""} | ${of.sigma}` : of.ctx, store: of.store });
  if (!j || !d) return null;
  const lines = treeWords(d, j);
  return kind === "typing"
    ? { tex: tree(d, j), words: `Typing derivation, from the bottom line up: ${lines.join("; because ")}.` }
    : { tex: tree(d, j), words: `Derivation, from the bottom line up: ${lines.map((l) => l.replace(" ⟶ ", " steps to ")).join("; because ")}.` };
}
