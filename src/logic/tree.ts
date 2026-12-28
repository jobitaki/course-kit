// A proof while it is being built: a tree of moves, the way back to what the
// checker reads, and reading it back from storage. Pure functions, no React.
import { alphaEq, applyMove, MOVES, parseStatement, printStatement, SIMILAR, type MoveArgs, type Origin, type Problem, type ProofNode, type ProofState } from "../core/logic";
import { splitTop } from "../core/logic/state";

export type ArgValue = string | boolean | string[];
export type Args = Readonly<Record<string, ArgValue>>;
export type Path = readonly number[];

/** A proof state written down as text, so that it can be stored. */
export interface SavedState {
  vars: [name: string, sort: string][];
  givens: [name: string, statement: string, from: Origin][];
  goal: string;
  /** Names used up earlier, which nothing new may have. */
  used?: string[];
}
/** The place some later work was written for. */
export interface Kept {
  key?: string;
  state: SavedState;
}
/** Later work that has no place after a change of move. It comes back when its place does. */
export interface Aside extends Kept {
  i: number;
  node: PNode;
}
/** A name in a step that used to mean something which is no longer there. */
export interface Lost {
  name: string;
  kind: "given" | "variable";
  /** What it said (a given) or its sort (a variable) when the step was made. */
  was: string;
}

/** One move of a proof being built. */
export interface PNode {
  move: string;
  args: Args;
  /** What follows, one entry for each thing the move leaves to show. `null` is a place where nothing has been chosen. */
  sub: (PNode | null)[];
  /** Put there by the exercise: it cannot be changed or taken away. */
  given?: true;
  /** Names whose meaning went away when an earlier step was changed. Shown with the step until it is changed too. */
  lost?: Lost[];
  /** While this move does not work: where the steps after it were made, so that they can be fitted again once it does. */
  kept?: Kept[];
  aside?: Aside[];
}

export const pathKey = (path: Path): string => path.join(".");
export const samePath = (a: Path, b: Path): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export const isInside = (path: Path, top: Path): boolean => path.length >= top.length && top.every((x, i) => x === path[i]);

export function getAt(tree: PNode | null, path: Path): PNode | null {
  let n: PNode | null | undefined = tree;
  for (const i of path) n = n?.sub[i];
  return n ?? null;
}

/** Open places at the end are not written down, so that one proof has one form and undo gives back exactly what was there. */
export function trimSub(sub: readonly (PNode | null)[]): (PNode | null)[] {
  let n = sub.length;
  while (n > 0 && !sub[n - 1]) n -= 1;
  return sub.slice(0, n);
}

/** The tree with another node (or none) at a place. A place whose parent is not there is left alone. */
export function putAt(tree: PNode | null, path: Path, node: PNode | null): PNode | null {
  if (path.length === 0) return node;
  if (!tree) return tree;
  const [i, ...rest] = path as [number, ...number[]];
  const sub = [...tree.sub];
  while (sub.length <= i) sub.push(null);
  sub[i] = putAt(sub[i]!, rest, node);
  return { ...tree, sub: trimSub(sub) };
}

export const countMoves = (n: PNode | null): number => (n ? 1 + n.sub.reduce((s, x) => s + countMoves(x), 0) : 0);

/** The moves in reading order, with their places. */
export function movesOf(n: PNode | null, path: Path = []): { path: number[]; node: PNode }[] {
  return n ? [{ path: [...path], node: n }, ...n.sub.flatMap((x, i) => movesOf(x, [...path, i]))] : [];
}

/** The proof as the checker takes it. */
export function toCore(n: PNode | null): ProofNode | null {
  return n && { move: n.move, args: n.args as MoveArgs, sub: n.sub.map(toCore) };
}

/** What a move leaves to show, each with its short name; null when the move does not work. */
export function leaves(p: Problem, state: ProofState, move: string, args: Args): { state: ProofState; key?: string }[] | null {
  if (move === SIMILAR) return [];
  const r = applyMove(p, state, move, args);
  return "condition" in r ? null : r.subgoals;
}

/** The arguments with spaces and blanks taken out: a field left empty is a field not given. */
export function tidyArgs(args: Args): Args {
  const out: Record<string, ArgValue> = {};
  for (const [k, x] of Object.entries(args)) {
    if (typeof x === "string") {
      if (x.trim()) out[k] = x.trim();
    } else if (Array.isArray(x)) {
      const list = x.map((s) => s.trim());
      while (list.length && !list[list.length - 1]) list.pop();
      if (list.length) out[k] = list;
    } else if (x) out[k] = true;
  }
  return out;
}

/** A list argument, however it was written. */
export const listArg = (x: ArgValue | undefined): string[] => (Array.isArray(x) ? x : typeof x === "string" && x.trim() ? splitTop(x).map((s) => s.trim()) : []);
export const textArg = (x: ArgValue | undefined): string => (typeof x === "string" ? x : Array.isArray(x) ? x.join(", ") : "");

// ---- states as text

export function saveState(p: Problem, s: ProofState): SavedState {
  return {
    vars: s.vars.map((x) => [x.name, x.sort]),
    givens: s.givens.map((g) => [g.name, printStatement(p.theory, g.statement), g.from]),
    goal: printStatement(p.theory, s.goal),
    ...(s.used?.length ? { used: [...s.used] } : {}),
  };
}
export function readState(p: Problem, s: SavedState): ProofState | null {
  const sorts = new Map(s.vars);
  const scope = { sortOf: (n: string) => sorts.get(n), names: [...sorts.keys()] };
  const goal = parseStatement(p.theory, s.goal, scope);
  const givens = s.givens.map(([name, text, from]) => ({ name, from, r: parseStatement(p.theory, text, scope) }));
  if (!goal.ok) return null;
  const out: ProofState = { vars: s.vars.map(([name, sort]) => ({ name, sort })), givens: [], goal: goal.value, ...(s.used ? { used: s.used } : {}) };
  for (const g of givens) {
    if (!g.r.ok) return null;
    out.givens.push({ name: g.name, statement: g.r.value, from: g.from });
  }
  return out;
}
export function sameState(a: ProofState, b: ProofState): boolean {
  return (
    a.vars.length === b.vars.length &&
    a.vars.every((x, i) => x.name === b.vars[i]!.name && x.sort === b.vars[i]!.sort) &&
    a.givens.length === b.givens.length &&
    a.givens.every((g, i) => g.name === b.givens[i]!.name && alphaEq(g.statement, b.givens[i]!.statement)) &&
    alphaEq(a.goal, b.goal)
  );
}

// ---- reading back

const MAX_TREE = 600;
const MAX_LEVEL = 160;
const MAX_TEXT = 2000;
const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const isText = (x: unknown, max = MAX_TEXT): x is string => typeof x === "string" && x.length <= max;
const ORIGINS: readonly Origin[] = ["given", "assumed", "hypothesis", "premise", "derived"];

export function parseArgs(data: unknown): Args | null {
  const d = obj(data);
  if (!d) return null;
  const out: Record<string, ArgValue> = {};
  for (const [k, x] of Object.entries(d).slice(0, 12)) {
    if (!/^[a-z]{1,20}$/i.test(k)) return null;
    if (isText(x) || typeof x === "boolean") out[k] = x;
    else if (Array.isArray(x) && x.length <= 100 && x.every((s) => isText(s))) out[k] = x as string[];
    else return null;
  }
  return out;
}
export const parsePath = (x: unknown): number[] | null => (Array.isArray(x) && x.length <= MAX_LEVEL && x.every((i) => Number.isInteger(i) && i >= 0 && i < 100) ? (x as number[]) : null);
const isMove = (x: unknown): x is string => typeof x === "string" && (MOVES.has(x) || x === SIMILAR);
export const parseMoveId = (x: unknown): string | null => (isMove(x) ? x : null);

function parseSaved(data: unknown): SavedState | null {
  const d = obj(data);
  if (!d || !Array.isArray(d.vars) || !Array.isArray(d.givens) || d.vars.length > 200 || d.givens.length > 200 || !isText(d.goal, 20_000)) return null;
  const vars = d.vars.every((x) => Array.isArray(x) && x.length === 2 && x.every((s) => isText(s, 60)));
  const givens = d.givens.every((x) => Array.isArray(x) && x.length === 3 && isText(x[0], 60) && isText(x[1], 20_000) && ORIGINS.includes(x[2] as Origin));
  return vars && givens ? { vars: d.vars as SavedState["vars"], givens: d.givens as SavedState["givens"], goal: d.goal, ...(Array.isArray(d.used) && d.used.length <= 400 && d.used.every((x) => isText(x, 60)) ? { used: d.used as string[] } : {}) } : null;
}
function parseKept(data: unknown): Kept | null {
  const d = obj(data);
  const state = parseSaved(d?.state);
  if (!state) return null;
  return isText(d!.key, 400) ? { key: d!.key, state } : { state };
}

/** Reads a stored proof back. `undefined` when it is not one (a proof can itself be `null`: nothing chosen yet). */
export function parseTree(data: unknown): PNode | null | undefined {
  let count = 0;
  const go = (x: unknown, level: number): PNode | null => {
    if (x === null) return null;
    const d = obj(x);
    const args = parseArgs(d?.args);
    if (!d || !isMove(d.move) || !args || !Array.isArray(d.sub) || d.sub.length > 100 || ++count > MAX_TREE || level > MAX_LEVEL) throw new Error("not a proof");
    const out: PNode = { move: d.move, args, sub: d.sub.map((k) => go(k, level + 1)) };
    if (d.given === true) out.given = true;
    if (Array.isArray(d.lost)) {
      const lost = d.lost.slice(0, 40).flatMap((l): Lost[] => {
        const r = obj(l);
        return r && isText(r.name, 60) && isText(r.was, 20_000) && (r.kind === "given" || r.kind === "variable") ? [{ name: r.name, kind: r.kind, was: r.was }] : [];
      });
      if (lost.length) out.lost = lost;
    }
    if (Array.isArray(d.kept)) {
      const kept = d.kept.map(parseKept);
      if (kept.every((k): k is Kept => k !== null)) out.kept = kept;
    }
    if (Array.isArray(d.aside)) {
      const aside = d.aside.slice(0, 40).flatMap((a): Aside[] => {
        const k = parseKept(a);
        const node = go(obj(a)?.node ?? null, level + 1);
        const i = obj(a)?.i;
        return k && node && Number.isInteger(i) ? [{ ...k, i: i as number, node }] : [];
      });
      if (aside.length) out.aside = aside;
    }
    return out;
  };
  try {
    return data === undefined ? undefined : go(data, 0);
  } catch {
    return undefined;
  }
}

/** Whether a stored proof still has the moves the exercise put there, in the same places. */
export function fitsStart(tree: PNode | null, start: PNode | null): boolean {
  if (!start) return !tree?.given;
  if (!tree || !tree.given || tree.move !== start.move || JSON.stringify(tree.args) !== JSON.stringify(start.args)) return false;
  return Array.from({ length: Math.max(tree.sub.length, start.sub.length) }, (_, i) => i).every((i) => fitsStart(tree.sub[i] ?? null, start.sub[i] ?? null));
}
