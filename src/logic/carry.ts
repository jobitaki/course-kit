// Changing an early step without spoiling the later ones. Every later step was
// written for a certain state: when that state changes, the names in the step
// are made to mean what they meant before (h1 may now be called h2), and a
// name whose meaning is gone is kept and marked, so that no step ever comes to
// say something else unnoticed. Pure functions, no React.
import { alphaEq, applyMove, freshName, MOVES, parseStatement, printStatement, same, SIMILAR, substAll, type Formula, type Given, type Problem, type ProofState, type Tm } from "../core/logic";
import { withNames } from "./names";
import { listArg, readState, sameState, saveState, trimSub, type Aside, type Args, type ArgValue, type Kept, type Lost, type PNode } from "./tree";

/** What each variable of the old state is called now; null when it is gone. */
type Renaming = ReadonlyMap<string, string | null>;
interface Place {
  state: ProofState;
  key?: string;
}

const WORD = /[A-Za-z_ΓΔ][A-Za-z0-9_']*/g;
const varsOf = (s: ProofState): Set<string> => new Set(s.vars.map((x) => x.name));
const idle = (r: Renaming): boolean => [...r].every(([a, b]) => a === b);

/** A statement of the old state as it reads in the new one, or null when it speaks about something that is gone. */
function moved(f: Formula, vars: Renaming): Formula | null {
  const by = new Map<string, Tm>();
  for (const [x, y] of vars) if (y !== null && y !== x) by.set(x, { tag: "var", name: y });
  const gone = [...vars].filter(([, y]) => y === null).map(([x]) => x);
  if (gone.length) {
    // Only free variables matter; a bound one of the same name is not the thing that went away.
    const probe = substAll(new Map(gone.map((x): [string, Tm] => [x, { tag: "fn", name: "?gone", args: [] }])), f);
    if (!alphaEq(probe, f)) return null;
  }
  return by.size ? substAll(by, f) : f;
}
const findIn = (s: ProofState, f: Formula): Given | undefined => s.givens.find((g) => alphaEq(g.statement, f)) ?? s.givens.find((g) => same(g.statement, f));

/** The names a proof uses or gives, anywhere in it. */
export function namesUsed(n: PNode | null, out = new Set<string>()): Set<string> {
  if (!n) return out;
  for (const x of Object.values(n.args)) for (const s of Array.isArray(x) ? x : typeof x === "string" ? [x] : []) for (const w of s.match(WORD) ?? []) out.add(w);
  n.sub.forEach((k) => namesUsed(k, out));
  n.aside?.forEach((a) => namesUsed(a.node, out));
  return out;
}

/** Rewrites the names in one step for its new state. */
function refit(p: Problem, node: PNode, was: ProofState, now: ProofState, vars: Renaming, later: ReadonlySet<string>): PNode {
  const lost = new Map<string, Lost>();
  const before = new Map((node.lost ?? []).map((l) => [`${l.kind} ${l.name}`, l]));
  const givenName = (name: string): string => {
    const old = before.get(`given ${name}`);
    if (old) {
      // It lost its meaning at an earlier change. If that is there again, the step is as good as before.
      const scope = { sortOf: (n: string) => now.vars.find((x) => x.name === n)?.sort };
      const f = parseStatement(p.theory, old.was, scope);
      const g = f.ok ? findIn(now, f.value) : undefined;
      if (g) return g.name;
      lost.set(`given ${name}`, old);
      return name;
    }
    const g = was.givens.find((x) => x.name === name);
    if (!g) return name;
    const want = moved(g.statement, vars);
    const here = now.givens.find((x) => x.name === name);
    if (want && here && same(here.statement, want)) return name;
    const other = want && findIn(now, want);
    if (other) return other.name;
    lost.set(`given ${name}`, { name, kind: "given", was: printStatement(p.theory, g.statement) });
    return name;
  };
  const varName = (name: string): string => {
    if (!vars.has(name)) return name;
    const to = vars.get(name)!;
    if (to !== null) return to;
    lost.set(`variable ${name}`, { name, kind: "variable", was: was.vars.find((x) => x.name === name)?.sort ?? "" });
    return name;
  };
  const inTerm = (text: string): string => text.replace(WORD, varName);
  const inStatement = (text: string): string => {
    if (idle(vars) && ![...text.matchAll(WORD)].some((w) => vars.get(w[0]) === null)) return text;
    const sorts = new Map(was.vars.map((x) => [x.name, x.sort]));
    const f = parseStatement(p.theory, text, { sortOf: (n) => sorts.get(n), names: [...sorts.keys()] });
    if (!f.ok) return inTerm(text);
    const to = moved(f.value, vars);
    if (to) return alphaEq(to, f.value) ? text : printStatement(p.theory, to);
    for (const w of text.match(WORD) ?? []) varName(w);
    return text;
  };
  /** The for-alls at the front of a goal go by position: their names may change with the goal. */
  const front = (s: ProofState): string[] => {
    const out: string[] = [];
    for (let f = s.goal; f.tag === "all"; f = f.body) out.push(f.v);
    return out;
  };
  const onName = (name: string): string => {
    const i = front(was).indexOf(name);
    return i >= 0 ? (front(now)[i] ?? name) : varName(name);
  };
  const [oldNames, newNames] = [new Set([...varsOf(was), ...was.givens.map((g) => g.name), ...(was.used ?? [])]), new Set([...varsOf(now), ...now.givens.map((g) => g.name), ...(now.used ?? []), ...p.lemmas.keys()])];
  const ownName = (name: string): string => (name && newNames.has(name) && !oldNames.has(name) ? freshName(name, new Set([...newNames, ...later])) : name);

  const args: Record<string, ArgValue> = { ...node.args };
  const each = (x: ArgValue, change: (s: string) => string): ArgValue => (Array.isArray(x) ? x.map((s) => (s ? change(s) : s)) : typeof x === "string" ? change(x) : x);
  for (const f of MOVES.get(node.move)?.fields ?? []) {
    const x = args[f.name];
    if (x === undefined) continue;
    if (f.kind === "given" || f.kind === "place") args[f.name] = each(x, givenName);
    else if (f.kind === "givens") args[f.name] = listArg(x).map((s) => (s ? givenName(s) : s));
    else if (f.kind === "variable") args[f.name] = each(x, onName);
    else if (f.kind === "term" || f.kind === "terms") args[f.name] = each(x, inTerm);
    else if (f.kind === "statement") args[f.name] = each(x, inStatement);
    else if (f.kind === "name" || f.kind === "names") args[f.name] = each(x, ownName);
  }
  // The number an induction goes down on is written with the name of its variable.
  const [on, onNow] = [node.args.on, args.on];
  if (typeof on === "string" && typeof onNow === "string" && on !== onNow && typeof args.measure === "string" && !vars.has(on)) args.measure = args.measure.replace(WORD, (w) => (w === on ? onNow : w));
  if (MOVES.get(node.move)?.pins && args.names !== undefined) {
    args.names = listArg(args.names).map((one) => one.split(",").map((s) => ownName(s.trim())).join(", "));
    // The cases may bring in other things now than the names were written for.
    const { names: _names, ...plain } = args;
    if ("condition" in applyMove(p, now, node.move, args) && !("condition" in applyMove(p, now, node.move, plain))) Object.assign(args, { names: [] }, withNames(p, now, node.move, plain, later));
  }
  const { lost: _old, ...rest } = node;
  return { ...rest, args, ...(lost.size ? { lost: [...lost.values()] } : {}) };
}

/** How the variables of one case are called in the case that takes its place. New ones are paired in order, sort by sort. */
function pairVars(top: { was: ProofState; now: ProofState; vars: Renaming }, was: ProofState, now: ProofState, byName: boolean): Renaming {
  const out = new Map<string, string | null>();
  const [oldTop, newTop, here] = [varsOf(top.was), varsOf(top.now), varsOf(now)];
  const intro = now.vars.filter((x) => !newTop.has(x.name));
  for (const x of was.vars) {
    if (oldTop.has(x.name)) {
      const to = top.vars.has(x.name) ? top.vars.get(x.name)! : x.name;
      out.set(x.name, to !== null && here.has(to) ? to : null);
      continue;
    }
    let i = byName ? intro.findIndex((y) => y.name === x.name && y.sort === x.sort) : -1;
    if (i < 0) i = intro.findIndex((y) => y.sort === x.sort);
    out.set(x.name, i < 0 ? null : intro.splice(i, 1)[0]!.name);
  }
  return out;
}

/**
 * Puts the steps that followed the old version of a move under the new
 * version. `was` and `now` are the states the two versions start from.
 */
function regrow(p: Problem, old: PNode, node: PNode, was: ProofState | null, now: ProofState, vars: Renaming): PNode {
  const oldKids: (Place | undefined)[] = (was && kidsOf(p, was, old)) ?? old.kept?.map((k) => placeOf(p, k)) ?? [];
  const work: { i: number; key?: string; state?: ProofState; node: PNode }[] = [
    ...old.sub.flatMap((n, i) => (n ? [{ i, key: oldKids[i]?.key, state: oldKids[i]?.state, node: n }] : [])),
    ...(old.aside ?? []).map((a) => ({ i: a.i, key: a.key, state: readState(p, a.state) ?? undefined, node: a.node })),
  ];
  const { kept: _k, aside: _a, ...bare } = node;
  if (!work.length) return { ...bare, sub: [] };
  const newKids = kidsOf(p, now, node);
  if (!newKids) {
    // The new version does not work: the later steps wait where they are, with a note of what they were made for.
    const kept = oldKids.map((k) => k && keep(p, k));
    return { ...bare, sub: old.sub, ...(kept.length && kept.every((k): k is Kept => !!k) ? { kept } : {}), ...(old.aside ? { aside: old.aside } : {}) };
  }
  const sameMove = old.move === node.move;
  const alike = oldKids.length === newKids.length || newKids.length === 1 || oldKids.length === 1;
  const sub: (PNode | null)[] = newKids.map(() => null);
  const spots = new Map<number, { from: (typeof work)[number]; to: number }>();
  const aside: Aside[] = [];
  for (const w of work) {
    let to = w.key === undefined ? -1 : newKids.findIndex((k) => k.key === w.key);
    if (to < 0 && alike && w.i < newKids.length) to = w.i;
    if (to < 0 || spots.has(to)) {
      aside.push({ i: w.i, ...(w.key !== undefined ? { key: w.key } : {}), state: saveState(p, w.state ?? now), node: w.node });
      continue;
    }
    spots.set(to, { from: w, to });
  }
  for (const { from, to } of spots.values()) {
    const place = newKids[to]!;
    let n = from.node;
    if (n.move === SIMILAR && typeof n.args.to === "string") {
      // "Just like case X": the case may have another name now.
      const target = work.find((w) => w.key === n.args.to);
      const spot = target && [...spots.values()].find((s) => s.from === target);
      const key = spot && newKids[spot.to]!.key;
      if (key !== undefined && key !== n.args.to) n = { ...n, args: { to: key } };
    }
    sub[to] = from.state ? carry(p, n, from.state, place.state, was ? pairVars({ was, now, vars }, from.state, place.state, !sameMove) : identity(from.state, place.state)) : n;
  }
  return { ...bare, sub: trimSub(sub), ...(aside.length ? { aside } : {}) };
}
const identity = (was: ProofState, now: ProofState): Renaming => {
  const here = varsOf(now);
  return new Map(was.vars.map((x) => [x.name, here.has(x.name) ? x.name : null]));
};
const keep = (p: Problem, k: Place): Kept => ({ ...(k.key !== undefined ? { key: k.key } : {}), state: saveState(p, k.state) });
const placeOf = (p: Problem, k: Kept): Place | undefined => {
  const state = readState(p, k.state);
  return state ? { state, ...(k.key !== undefined ? { key: k.key } : {}) } : undefined;
};
function kidsOf(p: Problem, state: ProofState, n: PNode): Place[] | null {
  if (n.move === SIMILAR) return [];
  const r = applyMove(p, state, n.move, n.args);
  return "condition" in r ? null : r.subgoals.map((s) => ({ state: s.state, ...(s.key !== undefined ? { key: s.key } : {}) }));
}

/** A proof written for one state, made to fit another. */
function carry(p: Problem, node: PNode, was: ProofState, now: ProofState, vars: Renaming): PNode {
  if (idle(vars) && sameState(was, now) && !node.lost) return node;
  const next = refit(p, node, was, now, vars, namesUsed(node));
  return regrow(p, node, next, was, now, vars);
}

/** Puts another move (or the same with other arguments) at a place, and fits the steps after it. */
export function replaceMove(p: Problem, state: ProofState, old: PNode | null, move: string, args: Args): PNode {
  const node: PNode = { move, args, sub: [] };
  return old ? regrow(p, old, node, state, state, identity(state, state)) : node;
}
