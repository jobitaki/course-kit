// "True or false": the student says whether a statement is true, and breaks a
// false one with a case. The core judges the case; whether the statement is
// true is the author's word, checked by a test. Pure functions, no React.
import { checkCounterexample, claimInWords, describeWorld, parseStatement, showStatement, World, type Formula, type Theory } from "../core/logic";
import { freeVars, symbolsIn } from "../core/logic/ast";
import { front } from "../core/logic/model";
import { theoryOf } from "./options";
import type { Exercise } from "../course/types";
import type { SmallWorld } from "./types";
import type { Graded } from "../app/exercises/verdict";

export type CounterEx = Extract<Exercise, { kind: "counterexample" }>;
export interface CounterAnswer {
  said: boolean | null;
  /** What the student puts in for each variable, or "true" or "false" for each letter. */
  values: Record<string, string>;
}
export const FRESH_COUNTER: CounterAnswer = { said: null, values: {} };

interface Ask {
  name: string;
  sort: string;
  one: string;
  /** Answered with true or false. */
  letter: boolean;
  /** A plain fact of the small world: its relation, and what it is about as `World.holds` writes it. */
  fact?: { pred: string; at: string };
}
export interface CounterSetup {
  theory: Theory;
  statement: Formula;
  shown: string;
  /** In words, or null when that would only say the signs again. */
  english: string | null;
  /** The things to choose. A letter (P, Q) is true or false, and so is a plain fact of the small world (`W(a, b)`). */
  asks: Ask[];
  world?: World;
  about?: string;
}

/** The letters of a statement: facts about nothing in particular, which can be true or false. */
function letters(theory: Theory, f: Formula): string[] {
  const out = new Set<string>();
  const go = (g: Formula): void => {
    if (g.tag === "atom") {
      if (g.args.length === 0 && !theory.preds.get(g.pred)?.rules.length) out.add(g.pred);
    } else if (g.tag === "not" || g.tag === "all" || g.tag === "ex") go(g.body);
    else if (g.tag !== "false" && g.tag !== "eq") {
      go(g.left);
      go(g.right);
    }
  };
  go(f);
  return [...out].sort();
}

function worldOf(theory: Theory, w: SmallWorld): World | string {
  const elements = Object.fromEntries(Object.entries(w.things).map(([s, xs]) => [s, [...xs]]));
  const sortOf = (n: string) => Object.entries(elements).find(([, xs]) => xs.includes(n))?.[0];
  const holds = new Map<string, Set<string>>();
  const twice = Object.values(elements).flat().find((x, i, all) => all.indexOf(x) < i);
  if (twice !== undefined) return `Two things of the world are called ${twice}, so a statement could not say which one it means.`;
  // Every relation about these things is settled: what is not listed does not hold. One that is worked out (being in a set) is not the world's to settle.
  for (const [name, pred] of theory.preds) if (pred.args.some((s) => elements[s]) && !pred.rules.length && !pred.decide) holds.set(name, new Set());
  for (const text of w.holds) {
    const f = parseStatement(theory, text, { sortOf, names: Object.values(elements).flat() });
    if (!f.ok) return `The fact ${text} does not read: ${f.message}`;
    if (f.value.tag !== "atom") return `${text} is not a plain fact.`;
    const names = f.value.args.map((a) => (a.tag === "var" ? a.name : ""));
    if (names.some((n) => !n)) return `${text} is not about things of the world.`;
    holds.set(f.value.pred, (holds.get(f.value.pred) ?? new Set()).add(names.map((n) => `@${n}`).join("|")));
  }
  return new World(theory, elements, holds);
}

/** More facts than this are too many to go through on a page. */
const MOST_FACTS = 9;
/**
 * A statement with no for-all at its front and no letters, about a small
 * world: a case is what holds in that world. The student settles every
 * relation that the statement mentions and `holds` gives no fact of.
 */
function factsToSettle(theory: Theory, f: Formula, world: World): Ask[] {
  const seen = new Set<string>();
  const go = (g: Formula): void => {
    if (g.tag === "atom") {
      if (seen.has(g.pred)) return;
      seen.add(g.pred);
      // A defined word (blocked) stands for what its definition speaks about (WaitsFor).
      for (const d of theory.defs) if (d.about === g.pred) go(d.right);
    } else if ("body" in g) go(g.body);
    else if (g.tag !== "eq" && "left" in g) [g.left, g.right].forEach(go);
  };
  go(f);
  return [...seen].flatMap((pred) => {
    const args = theory.preds.get(pred)!.args;
    if (theory.defs.some((d) => d.about === pred) || world.holds.get(pred)?.size !== 0 || !args.length || !args.every((s) => world.elements[s])) return [];
    const every = args.reduce<string[][]>((all, s) => all.flatMap((t) => world.elements[s]!.map((x) => [...t, x])), [[]]);
    return every.map((t): Ask => ({ name: showStatement(theory, { tag: "atom", pred, args: t.map((name) => ({ tag: "var", name })) }), sort: "", one: "", letter: true, fact: { pred, at: t.map((x) => `@${x}`).join("|") } }));
  });
}

const ready = new WeakMap<CounterEx, CounterSetup | string>();
/** Reads the exercise. A message for its author when something is wrong with it. */
export function counterSetup(ex: CounterEx): CounterSetup | string {
  let s = ready.get(ex);
  if (s === undefined) ready.set(ex, (s = build(ex)));
  return s;
}
function build(ex: CounterEx): CounterSetup | string {
  const theory = theoryOf(ex.theory);
  if (!theory) return `There is no theory called ${ex.theory}.`;
  const world = ex.world ? worldOf(theory, ex.world) : undefined;
  if (typeof world === "string") return world;
  // The statement may speak of a thing of the world by its name: `∀x : Thing. Likes(ann, x)`.
  const f = parseStatement(theory, ex.statement, world?.scope());
  if (!f.ok) return f.message;
  const { vars } = front(f.value);
  const asks: Ask[] = vars.length ? vars.map((x) => ({ ...x, one: theory.sorts.get(x.sort)?.one ?? x.sort, letter: false })) : letters(theory, f.value).map((name) => ({ name, sort: "", one: "", letter: true }));
  if (!asks.length) {
    asks.push(...(world ? factsToSettle(theory, f.value, world) : []));
    if (!asks.length) return "The statement has neither a for-all at its front nor letters. Give it a small world, and leave out of `holds` a relation that the statement speaks about: the student then says what holds.";
    if (asks.length > MOST_FACTS) return `The student would have to settle ${asks.length} facts. Take a smaller world (at most ${MOST_FACTS} facts).`;
  }
  const shown = showStatement(theory, f.value);
  const english = claimInWords({ theory, state: { givens: [], goal: f.value } });
  return { theory, statement: f.value, shown, english: english === `\`${shown}\`.` ? null : english, asks, ...(world ? { world, about: aboutWorld(world, f.value, asks) } : {}) };
}

/** "No node is done, and no node can move.": what the statement says of single things and is so of none here. "Nothing else" alone would leave the student to work that out. */
function ofNothing(world: World, f: Formula): string {
  const said = [...symbolsIn(f)].flatMap((x) => {
    const p = world.theory.preds.get(x);
    const one = p?.args.length === 1 ? world.theory.sorts.get(p.args[0]!)?.one : undefined;
    return p && one && p.english?.startsWith("{0} ") && world.holds.get(x)?.size === 0 ? [`no ${one}${p.english.slice(3)}`] : [];
  });
  if (!said.length) return "";
  const all = said.length === 1 ? said[0]! : `${said.slice(0, -1).join(", ")}, and ${said.at(-1)}`;
  return `${all[0]!.toUpperCase()}${all.slice(1)}.`;
}
function aboutWorld(world: World, f: Formula, asks: readonly Ask[]): string {
  const open = new Set(asks.flatMap((a) => (a.fact ? [a.fact.pred] : [])));
  if (!open.size) return [describeWorld(world), ofNothing(world, f)].filter(Boolean).join(" ");
  const settled = new World(world.theory, world.elements, new Map([...world.holds].filter(([p]) => !open.has(p))));
  return `${describeWorld(settled, f)} The rest is for you to settle: a case says what holds in it.`;
}

/** The statement for things of any world: one that it calls by name becomes "every thing of that kind". */
export function forEveryWorld(s: CounterSetup): Formula {
  const named = s.world?.scope();
  return [...freeVars(s.statement)].reduceRight<Formula>((f, x) => ({ tag: "all", v: x, sort: named?.sortOf(x) ?? "", body: f }), s.statement);
}

/** The world as a picture: its things as dots, and an arrow for each fact of its one relation. */
export interface WorldPicture {
  nodes: string[];
  edges: [string, string][];
  /** The student settles the facts. The arrows are then only those they have said are there. */
  building: boolean;
}
/**
 * A picture of the small world, when it is one relation between a handful of
 * things of one kind. It shows what the page says in words or what the student
 * has put in, and nothing that has to be worked out.
 */
export function worldPicture(s: CounterSetup, values: Readonly<Record<string, string>> = {}): WorldPicture | null {
  const { world, theory } = s;
  const things = Object.entries(world?.elements ?? {});
  if (!world || things.length !== 1 || things[0]![1].length < 2 || things[0]![1].length > 6) return null;
  const [sort, nodes] = things[0]!;
  const about = new Set([...world.holds].filter(([, facts]) => facts.size).map(([p]) => p));
  for (const p of relationsIn(theory, s.statement)) if (world.holds.has(p)) about.add(p);
  const [pred, ...others] = [...about];
  if (pred === undefined || others.length) return null;
  const args = theory.preds.get(pred)!.args;
  if (args.length !== 2 || args.some((x) => x !== sort)) return null;
  const asked = s.asks.filter((a) => a.fact);
  const facts = asked.length ? asked.filter((a) => values[a.name] === "true").map((a) => a.fact!.at) : [...world.holds.get(pred)!];
  return { nodes: [...nodes], edges: facts.map((f) => f.split("|").map((x) => x.slice(1)) as [string, string]), building: asked.length > 0 };
}

/** The relations a statement speaks of, also through a definition or the rules of another. */
function relationsIn(theory: Theory, f: Formula): Set<string> {
  const seen = new Set<string>();
  const go = (g: Formula): void => {
    if (g.tag === "atom") {
      if (seen.has(g.pred)) return;
      seen.add(g.pred);
      for (const d of theory.defs) if (d.about === g.pred) go(d.right);
      for (const r of theory.preds.get(g.pred)?.rules ?? []) theory.rules.get(r)?.premises.forEach(go);
    } else if ("body" in g) go(g.body);
    else if (g.tag !== "eq" && "left" in g) [g.left, g.right].forEach(go);
  };
  go(f);
  return seen;
}

const pending = (message: string): Graded => ({ ok: false, pending: true, message });

/** Judges a case alone: whether it breaks the statement. */
function breaks(s: CounterSetup, values: Readonly<Record<string, string>>): Graded {
  if (s.asks.some((a) => a.letter)) {
    const blank = s.asks.find((a) => values[a.name] !== "true" && values[a.name] !== "false");
    if (blank) return pending(`Say whether \`${blank.name}\` is true or false in your case.`);
    if (s.asks.some((a) => a.fact)) return breaksWorld(s, values);
    const world = new World(s.theory, {}, new Map(s.asks.map((a) => [a.name, new Set(values[a.name] === "true" ? [""] : [])])));
    const t = world.truth(s.statement);
    const chosen = s.asks.map((a) => `\`${a.name}\` is ${values[a.name]}`).join(" and ");
    if (t === null) return pending("This cannot be checked here.");
    return t ? { ok: false, message: `When ${chosen}, the statement is still true.` } : { ok: true, message: `When ${chosen}, the statement is false.` };
  }
  const v = checkCounterexample(s.theory, s.statement, values, s.world ?? new World(s.theory));
  if (v.ok) return { ok: true, message: v.message };
  return { ok: false, message: v.message, ...(["incomplete", "unreadable", "cannot-tell", "not-for-all"].includes(v.condition) ? { pending: true } : {}) };
}

/** The same when a case is what holds in the small world. There are finitely many things, so nothing is left open. */
function breaksWorld(s: CounterSetup, values: Readonly<Record<string, string>>): Graded {
  const given = s.world!;
  const holds = new Map([...given.holds].map(([p, set]) => [p, new Set(set)]));
  const yes = s.asks.filter((a) => values[a.name] === "true");
  for (const a of yes) holds.get(a.fact!.pred)!.add(a.fact!.at);
  const t = new World(s.theory, given.elements, holds).truth(s.statement);
  if (t === null) return pending("This cannot be checked here.");
  const names = yes.map((a) => `\`${a.name}\``);
  const when = !names.length ? "When none of these facts holds" : names.length === s.asks.length ? "When all of these facts hold" : `When ${names.length === 1 ? `only ${names[0]} holds` : `only ${names.slice(0, -1).join(", ")} and ${names.at(-1)} hold`}`;
  return t ? { ok: false, message: `${when}, the statement is still true.` } : { ok: true, message: `${when}, the statement is false.` };
}

/** The largest numbers a field may ask for, tried in turn. The first is the largest that the page reads at all. */
const RANGES = [100, 50, 40, 30, 20, 10, 5];
const ranges = new WeakMap<CounterSetup, number>();
/**
 * How far the numbers go that can be judged here, for the fields to say so
 * before anything is typed. It is less than 100 only where a value grows so
 * fast that it is no longer worked out exactly.
 */
export function numbersUpTo(s: CounterSetup): number {
  let most = ranges.get(s);
  if (most === undefined) {
    const judged = (n: number) => !breaks(s, Object.fromEntries(s.asks.map((a) => [a.name, String(n)]))).pending;
    // With things of other kinds beside the numbers there is no one case to try.
    most = s.asks.every((a) => a.sort === "Nat") ? (RANGES.find(judged) ?? RANGES.at(-1)!) : RANGES[0]!;
    ranges.set(s, most);
  }
  return most;
}

/** A nudge while there is still something to do. An exam leaves it out of its result. */
export const COULD_IT_BE_TRUE = " Could it be that no case breaks it?";

export function gradeCounter(ex: CounterEx, a: CounterAnswer): Graded {
  const s = counterSetup(ex);
  if (typeof s === "string") return pending("This exercise is not available.");
  if (a.said === null) return pending("Say first whether the statement is true or false.");
  if (a.said) {
    if (ex.truth) return { ok: true, message: `The statement is true. ${ex.why ?? ""}`.trim() };
    return { ok: false, message: "There is a case in which this statement is false. Try small and unusual cases." };
  }
  const g = breaks(s, a.values);
  // A case that breaks the statement decides, whatever the author wrote.
  if (g.ok || g.pending || !ex.truth) return g;
  return { ok: false, message: g.message + COULD_IT_BE_TRUE };
}

export function parseCounter(ex: CounterEx, data: unknown): CounterAnswer | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { said?: unknown; values?: unknown };
  const s = counterSetup(ex);
  const given = d.values && typeof d.values === "object" ? (d.values as Record<string, unknown>) : {};
  const values: Record<string, string> = {};
  for (const a of typeof s === "string" ? [] : s.asks) {
    const x = Object.hasOwn(given, a.name) ? given[a.name] : undefined;
    if (typeof x === "string" && x) values[a.name] = x.slice(0, 2000);
  }
  return { said: typeof d.said === "boolean" ? d.said : null, values };
}

/** A right answer as text, for a finished exercise. */
export function counterModel(ex: CounterEx): string {
  if (ex.truth) return `It is true. ${ex.why ?? ""}`.trim();
  return `It is false. One case that breaks it: ${Object.entries(ex.breaks ?? {}).map(([k, v]) => `${k} is ${v}`).join(", ")}.`;
}
export function counterText(ex: CounterEx, a: CounterAnswer): string {
  const s = counterSetup(ex);
  if (a.said === null) return "(no answer)";
  if (a.said || typeof s === "string") return "It is true.";
  return `It is false. ${s.asks.map((x) => `${x.name} is ${a.values[x.name]?.trim() || "(blank)"}`).join(", ")}.`;
}
