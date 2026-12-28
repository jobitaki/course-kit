// A small prover, for validating exercises (is this provable at all?) and for
// making test proofs. It handles statements built from and, or, not and if-then,
// and easy ones with for-all and there-exists. It never does induction. Like a
// student, it can only make moves, so the checker has the last word on what it finds.
import type { Formula } from "./ast";
import { applyMove, node, type Problem, type ProofNode } from "./check";
import { printStatement } from "./print";
import { finished, type ProofState } from "./state";

/** Whether a statement ends in something after an if-part, so that one can work backwards from it. */
function hasIfPart(f: Formula): boolean {
  while (f.tag === "all") f = f.body;
  return f.tag === "imp" || f.tag === "iff" || f.tag === "not";
}

type Choice = { move: string; args: Record<string, unknown> };

/** Moves that never lose anything: if the goal can be proved, it can still be proved after them. */
function safe(p: Problem, s: ProofState): Choice | null {
  const g = s.goal;
  for (const a of s.givens) {
    const f = a.statement;
    if (f.tag === "and" || f.tag === "ex") return { move: "apart", args: { given: a.name } };
    if (f.tag === "not" && s.givens.some((b) => printStatement(p.theory, b.statement) === printStatement(p.theory, f.body))) return { move: "contradiction", args: { given: a.name, other: s.givens.find((b) => printStatement(p.theory, b.statement) === printStatement(p.theory, f.body))!.name } };
  }
  if (g.tag === "all") return { move: "take", args: {} };
  if (g.tag === "imp" || g.tag === "not") return { move: "assume", args: {} };
  if (g.tag === "and" || g.tag === "iff") return { move: "split", args: {} };
  const or = s.givens.find((a) => a.statement.tag === "or");
  return or ? { move: "cases", args: { given: or.name } } : null;
}

function choices(p: Problem, s: ProofState): Choice[] {
  const g = s.goal;
  const out: Choice[] = [];
  const things = (sort: string) => s.vars.filter((x) => x.sort === sort).map((x) => x.name);
  for (const a of s.givens) {
    const f = a.statement;
    if (f.tag === "imp") for (const b of s.givens) out.push({ move: "use", args: { given: a.name, facts: [b.name] } });
    if (f.tag === "iff") for (const direction of ["forward", "backward"]) for (const b of s.givens) out.push({ move: "use", args: { given: a.name, facts: [b.name], direction } });
    if (f.tag === "all") {
      for (const b of s.givens) out.push({ move: "use", args: { given: a.name, facts: [b.name] } });
      for (const x of things(f.sort)) out.push({ move: "use", args: { given: a.name, terms: [x] } });
    }
  }
  if (g.tag === "or") for (const side of ["left", "right"]) out.push({ move: "choose", args: { side } });
  if (g.tag === "ex") for (const x of things(g.sort)) out.push({ move: "witness", args: { terms: [x] } });
  for (const a of s.givens) if (hasIfPart(a.statement)) for (const direction of a.statement.tag === "iff" ? ["forward", "backward"] : [null]) out.push({ move: "enough", args: { given: a.name, ...(direction ? { direction } : {}) } });
  if (g.tag === "eq" || g.tag === "atom") out.push({ move: "equal", args: {} });
  if (g.tag !== "false") out.push({ move: "byContradiction", args: {} });
  return out;
}

const keyOf = (p: Problem, s: ProofState): string => [...new Set(s.givens.map((g) => printStatement(p.theory, g.statement)))].sort().join(" ; ") + " ⊢ " + printStatement(p.theory, s.goal);

/**
 * Looks for a proof with at most `fuel` tries. Null means that none was
 * found (a found proof can itself be `null`, when there is nothing to do), not that there is none. `order` may shuffle the choices, to get
 * different proofs of the same statement. `ms` ends the search after so many
 * milliseconds: for a page that must not stand still, where no answer is as good
 * as a late one. The answer then depends on the machine, so tests leave it out.
 */
export function findProof(p: Problem, fuel = 4000, order: <T>(xs: T[]) => T[] = (xs) => xs, start: ProofState = p.state, ms = Infinity): { proof: ProofNode | null } | null {
  let left = fuel;
  const end = ms === Infinity ? Infinity : performance.now() + ms;
  const late = (): boolean => end !== Infinity && performance.now() > end;
  const go = (s: ProofState, seen: ReadonlySet<string>, depth: number): ProofNode | null | undefined => {
    if (--left < 0 || depth < 0 || late()) return undefined;
    if (finished(s)) {
      if (p.autoClose) return null;
      const g = s.givens.find((x) => applyOk(p, s, { move: "exact", args: { given: x.name } })) ?? s.givens.find((x) => x.statement.tag === "false");
      return g ? (g.statement.tag === "false" && s.goal.tag !== "false" ? node("contradiction", { given: g.name }) : node("exact", { given: g.name })) : node("equal");
    }
    const key = keyOf(p, s);
    if (seen.has(key)) return undefined;
    const now = new Set([...seen, key]);
    const sure = safe(p, s);
    for (const c of sure ? [sure] : order(choices(p, s))) {
      // A choice that does not work costs time too.
      if (late()) return undefined;
      const r = applyMove(p, s, c.move, c.args);
      if ("condition" in r) continue;
      const sub: (ProofNode | null)[] = [];
      let good = true;
      for (const g of r.subgoals) {
        const x = go(g.state, now, depth - 1);
        if (x === undefined) {
          good = false;
          break;
        }
        sub.push(x);
      }
      if (good) return node(c.move, c.args, ...sub);
    }
    return undefined;
  };
  for (const depth of [6, 10, 16, 24]) {
    left = fuel;
    const r = go(start, new Set(), depth);
    if (r !== undefined) return { proof: r };
  }
  return null;
}
const applyOk = (p: Problem, s: ProofState, c: Choice): boolean => !("condition" in applyMove(p, s, c.move, c.args));
