// Random statements, proof states and moves for the logic tests. Everything is
// made from one seed, so a failing case can be repeated.
import { all, and, atom, eq, ex, falsum, fn, iff, imp, not, or, v, type Formula, type Tm } from "../../src/core/logic/ast.ts";
import { MOVES, printStatement, printTerm, symbolsToSpellOut, Work, type MoveArgs, type Problem, type ProofNode, type ProofState, type Theory } from "../../src/core/logic/index.ts";

export class Rng {
  constructor(private s: number) {}
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int = (n: number): number => Math.floor(this.next() * n);
  chance = (p: number): boolean => this.next() < p;
  pick = <T>(xs: readonly T[]): T => xs[this.int(xs.length)]!;
  shuffle = <T>(xs: T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
}

export type Vars = { name: string; sort: string }[];
export interface Shape {
  theory: Theory;
  sorts: string[];
  preds: string[];
  equalities?: string[];
}

export function randomTerm(r: Rng, t: Theory, sort: string, vars: Vars, depth: number): Tm {
  const mine = vars.filter((x) => x.sort === sort);
  const fns = [...t.fns.values()].filter((f) => f.result === sort);
  const small = fns.filter((f) => f.args.length === 0);
  if (mine.length && (depth <= 0 || r.chance(0.6) || !fns.length)) return v(r.pick(mine).name);
  const possible = fns.filter((f) => f.args.every((a) => a === sort || t.sorts.get(a)!.constructors || vars.some((x) => x.sort === a)));
  const leaves = possible.filter((f) => !f.args.includes(sort));
  const f = depth <= 0 && small.length ? r.pick(small) : depth <= 0 && leaves.length ? r.pick(leaves) : depth < -3 ? undefined : possible.length ? r.pick(possible) : undefined;
  return f ? fn(f.name, ...f.args.map((s) => randomTerm(r, t, s, vars, depth - 1))) : v(mine[0]?.name ?? "x");
}
export function randomFormula(r: Rng, s: Shape, vars: Vars, depth: number): Formula {
  if (depth <= 0 || r.chance(0.2)) {
    if (r.chance(0.04)) return falsum;
    if (s.equalities?.length && r.chance(0.2)) {
      const sort = r.pick(s.equalities);
      if (vars.some((x) => x.sort === sort)) return eq(sort, randomTerm(r, s.theory, sort, vars, 1), randomTerm(r, s.theory, sort, vars, 1));
    }
    // A thing about which nothing is known can only be named by a variable.
    const nameable = (a: string) => vars.some((x) => x.sort === a) || s.theory.sorts.get(a)!.constructors !== null;
    const usable = s.preds.map((p) => s.theory.preds.get(p)!).filter((p) => p.args.every(nameable));
    if (!usable.length) return s.sorts.length ? quantify(r, s, vars, depth) : falsum;
    const p = r.pick(usable);
    return atom(p.name, ...p.args.map((a) => randomTerm(r, s.theory, a, vars, 1)));
  }
  const go = () => randomFormula(r, s, vars, depth - 1);
  const k = r.int(s.sorts.length ? 9 : 6);
  if (k === 0) return not(go());
  if (k === 1) return and(go(), go());
  if (k === 2) return or(go(), go());
  if (k === 3 || k === 4) return imp(go(), go());
  if (k === 5) return iff(go(), go());
  return quantify(r, s, vars, depth);
}
function quantify(r: Rng, s: Shape, vars: Vars, depth: number): Formula {
  const sort = r.pick(s.sorts);
  const name = r.pick(["x", "y", "z", "w"]);
  const body = randomFormula(r, s, [...vars.filter((x) => x.name !== name), { name, sort }], depth - 1);
  return (r.chance(0.5) ? all : ex)(name, sort, body);
}

/** A copy of an expression with one or more small changes: a variable swapped, a connective or predicate changed. */
export function disturb(r: Rng, s: Shape, f: Formula, vars: Vars, rate = 0.15): Formula {
  const thing = (t: Tm, vs: Vars): Tm => {
    if (t.tag === "var") {
      const sort = vs.find((x) => x.name === t.name)?.sort;
      return sort && r.chance(rate) ? randomTerm(r, s.theory, sort, vs, 1) : t;
    }
    const kin = [...s.theory.fns.values()].filter((g) => g.result === s.theory.fns.get(t.name)?.result && g.args.join() === s.theory.fns.get(t.name)?.args.join());
    return fn(kin.length && r.chance(rate) ? r.pick(kin).name : t.name, ...t.args.map((a) => thing(a, vs)));
  };
  const go = (f: Formula, vs: Vars): Formula => {
    const swap = r.chance(rate);
    switch (f.tag) {
      case "false":
        return f;
      case "atom": {
        const kin = [...s.theory.preds.values()].filter((p) => p.args.join() === s.theory.preds.get(f.pred)!.args.join());
        return atom(swap ? r.pick(kin).name : f.pred, ...f.args.map((t) => thing(t, vs)));
      }
      case "eq":
        return eq(f.sort, thing(f.left, vs), thing(f.right, vs));
      case "not":
        return swap ? go(f.body, vs) : not(go(f.body, vs));
      case "all":
      case "ex":
        return { ...f, tag: swap && r.chance(0.5) ? r.pick(["all", "ex"] as const) : f.tag, body: go(f.body, [...vs.filter((x) => x.name !== f.v), { name: f.v, sort: f.sort }]) };
      default: {
        const [a, b] = [go(f.left, vs), go(f.right, vs)];
        const tag = swap ? r.pick(["and", "or", "imp", "iff"] as const) : f.tag;
        return r.chance(rate / 2) ? { tag, left: b, right: a } : { tag, left: a, right: b };
      }
    }
  };
  return go(f, vars);
}

/** Arguments for a move, mostly sensible and sometimes not, drawn from what is in the state. */
export function randomArgs(r: Rng, p: Problem, s: ProofState, move: string): MoveArgs {
  const t = p.theory;
  const known = [...s.givens.map((g) => g.name), ...p.lemmas.keys()];
  const given = () => (known.length ? r.pick(known) : "h1");
  const term = () => {
    const sort = r.pick([...t.sorts.keys()]);
    const bySort = s.vars.length && r.chance(0.8) ? r.pick(s.vars).name : printTerm(t, randomTerm(r, t, sort, s.vars, 2));
    return r.chance(0.1) ? "" : bySort;
  };
  const many = <T>(make: () => T, most: number): T[] => Array.from({ length: r.int(most + 1) }, make);
  const args: Record<string, unknown> = {};
  for (const f of MOVES.get(move)!.fields) {
    if (f.optional && r.chance(0.35)) continue;
    switch (f.kind) {
      case "given":
        args[f.name] = given();
        break;
      case "lemma":
        args[f.name] = p.lemmas.size ? r.pick([...p.lemmas.keys()]) : "none";
        break;
      case "givens":
        args[f.name] = many(given, 2);
        break;
      case "name":
        args[f.name] = r.pick(["k", "h1", "h2", "IH", "new"]);
        break;
      case "names":
        args[f.name] = many(() => r.pick(["x", "y", "a", "b", "t", "k", "h1", ...s.vars.map((x) => x.name)]), 2);
        break;
      case "term":
        args[f.name] = r.pick(["size", "depth"].filter((x) => t.fns.has(x)).flatMap((x) => s.vars.map((y) => `${x}(${y.name})`)).concat(term(), "1"));
        break;
      case "terms":
        args[f.name] = many(term, 3);
        break;
      case "statement": {
        const parts = [...s.givens.map((g) => g.statement), s.goal].flatMap((g) => ("left" in g && g.tag !== "eq" ? [g, g.left, g.right] : [g]));
        args[f.name] = printStatement(t, r.pick(parts));
        break;
      }
      case "choice":
        args[f.name] = f.choices?.length ? r.pick(f.choices) : r.pick([...t.sorts.keys()]);
        break;
      case "variable": {
        const names = s.vars.map((x) => x.name);
        for (let g: Formula = s.goal; g.tag === "all"; g = g.body) names.push(g.v);
        args[f.name] = names.length ? r.pick(names) : "x";
        break;
      }
      case "rule":
        args[f.name] = t.rules.size ? r.pick([...t.rules.keys()]) : "none";
        break;
      case "symbols":
        args[f.name] = many(() => r.pick([...symbolsToSpellOut(new Work(t, p.lemmas, s, {})).map((x) => x.id), ...(r.chance(0.1) ? [...t.fns.keys()] : []), "="]), 3);
        break;
      case "place":
        args[f.name] = r.pick(["goal", "everywhere", given()]);
        break;
      case "toggle":
        args[f.name] = r.chance(0.5);
        break;
    }
  }
  // Names for what each case brings in, some of them in use already.
  const pins = MOVES.get(move)!.pins;
  if (pins && r.chance(0.3)) {
    const names = () => many(() => r.pick(["", "a", "b", "k", "n'", "t2", "h9", "IH", "x", "y", "h1", ...s.vars.map((x) => x.name)]), 4);
    args.names = pins === "list" ? names() : many(() => names().join(", "), 3);
  }
  return args;
}

/** A copy of a proof with a few random changes: moves, arguments, order, missing and repeated parts. */
export function mutateProof(r: Rng, p: Problem, proof: ProofNode, states: ProofState[], changes = 1 + r.int(3)): ProofNode {
  const copy = JSON.parse(JSON.stringify(proof)) as ProofNode;
  for (let i = 0; i < changes; i++) {
    const nodes: ProofNode[] = [];
    const list = (n: ProofNode | null) => {
      if (!n) return;
      nodes.push(n);
      n.sub?.forEach(list);
    };
    list(copy);
    const n = r.pick(nodes);
    const kind = r.int(7);
    if (kind === 0) {
      n.move = r.pick([...MOVES.keys()]);
      n.args = randomArgs(r, p, r.pick(states), n.move);
    } else if (kind === 1 && MOVES.has(n.move)) n.args = { ...n.args, ...randomArgs(r, p, r.pick(states), n.move) };
    else if (kind === 2) n.sub = n.sub && r.shuffle(n.sub);
    else if (kind === 3) n.sub = n.sub?.slice(0, -1);
    else if (kind === 4 && n.sub?.length) n.sub[r.int(n.sub.length)] = r.chance(0.5) ? null : (JSON.parse(JSON.stringify(r.pick(nodes))) as ProofNode);
    else if (kind === 5) {
      // Another node's arguments: the wrong hypothesis, the wrong instance.
      const o = r.pick(nodes.filter((x) => x.move === n.move));
      n.args = { ...o.args };
    } else {
      const args = Object.entries(n.args ?? {});
      if (args.length) {
        const [k, x] = r.pick(args);
        const names = ["h1", "h2", "h3", "h4", "IH", "IH1", "IH2"];
        n.args = { ...n.args, [k]: Array.isArray(x) ? (r.chance(0.5) ? [...(x as unknown[])].reverse() : (x as unknown[]).map((y) => (r.chance(0.5) ? r.pick(names) : y))) : typeof x === "string" ? r.pick(names) : !x };
      }
    }
  }
  return copy;
}


export const problemFor = (theory: Theory, state: ProofState): Problem => ({ theory, state, lemmas: theory.facts, moves: null, autoClose: true });
/** A state as one statement: for all its variables, if all its givens then its goal. */
export const closed = (s: ProofState): Formula =>
  s.vars.reduceRight<Formula>((f, x) => ({ tag: "all", v: x.name, sort: x.sort, body: f }), s.givens.reduceRight<Formula>((f, g) => ({ tag: "imp", left: g.statement, right: f }), s.goal));
export const show = (theory: Theory, s: ProofState) => printStatement(theory, closed(s));

export function randomState(r: Rng, shape: Shape, vars: Vars, depth: number): ProofState {
  const givens = Array.from({ length: r.int(4) }, (_, i) => ({ name: `h${i + 1}`, statement: randomFormula(r, shape, vars, depth), from: "given" as const }));
  return { vars, givens, goal: randomFormula(r, shape, vars, depth) };
}
