// The moves a proof is made of. Each one takes a proof state and what the
// student filled in, and answers with the states that are left to prove and
// with the sentence a written proof would have at that place.
//
// This file, with what it calls, is what has to be right for "proved" to mean
// true: if every state a move leaves can be proved, so can the state it
// started from. tests/logicSoundness.test.ts checks that for each move
// against small worlds where truth can be computed.
import { all, atom, boundNames, eq, falsum, flatten, fn, freeVars, freshName, imp, NAT, not, replaceAll, same, substAll, symbolsIn, v, type Formula, type Tm } from "./ast";
import { followsByEquality, namesDiffer } from "./equality";
import { symbolsOf } from "./notation";
import { follows, isNumberFact, stoppedByProduct } from "./numbers";
import { chain, englishStatement, listed, printTerm } from "./print";
import { neverHolds, renamed, rulesOf, waysToConclude, type Atom, type RuleCase } from "./relations";
import { checkSize, differsFromItself, missing, MoveError, otherWay, substState, wrong, type Applied, type Given, type ProofState, type Subgoal, Work } from "./state";
import { badName } from "./parse";
import type { Fn, LogicRule, Sort, Theory } from "./theory";
import { match, solve } from "./unify";

/** What a move works on: "What you want", something under "You know", or either of them. See `Move.works`. */
export type Works = "want" | "know" | "either";
/** Where a move belongs in a picker. */
export type MoveGroup = "goal" | "givens" | "equality" | "induction" | "relations" | "classical";
export type FieldKind =
  /** The name of a given. */
  | "given"
  /** Names of givens, in order. */
  | "givens"
  /** The name of an earlier result. */
  | "lemma"
  /** A new name, or several. */
  | "name"
  | "names"
  /** A thing, or several, in the order of the for-alls. */
  | "term"
  | "terms"
  | "statement"
  /** One of `choices`. */
  | "choice"
  | "variable"
  | "rule"
  /** Names of functions or predicates to spell out. */
  | "symbols"
  /** "goal", "everywhere" or the name of a given. */
  | "place"
  /** A yes or no. */
  | "toggle"
  /** The key of an earlier case. */
  | "case";
export interface Field {
  name: string;
  kind: FieldKind;
  label: string;
  /** May be left blank; the hint says what happens then. */
  optional?: boolean;
  hint?: string;
  choices?: string[];
}
export interface Move {
  id: string;
  /** What the picker shows, a few words. */
  title: string;
  group: MoveGroup;
  /**
   * "want": what it does depends on what you want, which it settles or changes; a fact named with it is only used for that.
   * "know": it is pointed at something you know and goes the same way whatever is wanted. "either": it can be pointed at the one or the
   * other. Null: it needs neither, and brings in something new. tests/worksOn.test.ts checks this against what the move accepts.
   */
  works: Works | null;
  /** One plain sentence: when to use it and what it does. */
  summary: string;
  /**
   * The words for one shape of what the move works on, where its general
   * title or summary speaks of several: what is wanted for a move of the group
   * "goal", else the fact it uses. The move is the same. `showing` chooses.
   */
  said?: Partial<Record<Formula["tag"], { title?: string; summary: string }>>;
  /**
   * The words for one kind of thing that the move is made on, for a move whose
   * general title speaks of any kind. Null where the general words are right,
   * undefined for a kind of thing that the move cannot be made on.
   */
  saidOf?(sort: Pick<Sort, "name" | "one" | "constructors">): { title: string; summary: string } | null | undefined;
  fields: Field[];
  /**
   * Set for a move that takes one more argument, `names`, which chooses what
   * the new variables and givens are called: the variables first, then the
   * givens, a blank for one that may have any name. "list": one list of names.
   * "cases": one text with commas for each case, `["", "t1, IH"]`. `pinNames`
   * in check.ts fills it in. It is not in `fields`, because a student need not see it.
   */
  pins?: "list" | "cases";
  /** Whether the shape of the goal and givens allows the move at all. It does not say whether the move helps. */
  fits(w: Work): boolean;
  apply(w: Work): Applied;
}

const NAME: Field = { name: "name", kind: "name", label: "Call it", optional: true, hint: "Left blank, a name is chosen for you." };
const GIVEN = (label = "Use"): Field => ({ name: "given", kind: "given", label });
const TERMS: Field = { name: "terms", kind: "terms", label: "Which things do you use it for?", optional: true, hint: "In order. Leave one blank if the facts you choose settle it." };
const FACTS: Field = { name: "facts", kind: "givens", label: "Which facts show the if-parts?", optional: true, hint: "One fact for each if-part, in order." };
const SETUP: Field = { name: "setup", kind: "toggle", label: "Also set up each case", optional: true, hint: "In each case, take the remaining for-alls and assume the if-parts." };
const DIRECTION: Field = { name: "direction", kind: "choice", label: "Read it", choices: ["forward", "backward"], optional: true, hint: "Forward if left blank." };

// ---- helpers

const one = (state: ProofState, say: string, lead?: string): Applied => ({ subgoals: [lead === undefined ? { state } : { state, lead }], say });
const done = (say: string): Applied => ({ subgoals: [], say });
/** How a proof names what it uses. */
const ref = (g: { name: string; from: string; cited?: boolean }): string => (g.cited ? `the earlier fact ${g.name}` : g.from === "hypothesis" ? `the induction hypothesis ${g.name}` : g.name);
const refs = (w: Work, names: string[]): string => listed(names.map((n) => ref(w.known(n))));

/** `A ⇒ B` as its two parts. `¬A` counts as `A ⇒ ⊥`, which is what it means. */
function conditional(f: Formula): [Formula, Formula] | null {
  return f.tag === "imp" ? [f.left, f.right] : f.tag === "not" ? [f.body, falsum] : null;
}
const wants = (w: Work, tag: Formula["tag"]): boolean => w.state.goal.tag === tag;
const has = (w: Work, test: (f: Formula) => boolean): boolean => w.state.givens.some((g) => test(g.statement));
/** The same for a move that may also name an earlier result. */
const hasKnown = (w: Work, test: (f: Formula) => boolean): boolean => has(w, test) || [...w.lemmas.values()].some((l) => test(l.statement));

/** The variables and givens that a state has and the one before it did not. */
export function broughtIn(before: ProofState, after: ProofState): { vars: string[]; givens: string[] } {
  // A case about `n + 1` may use the name n again for a new thing, so variables are compared as objects.
  return {
    vars: after.vars.filter((x) => !before.vars.includes(x)).map((x) => x.name),
    givens: after.givens.filter((g) => !before.givens.some((b) => b.name === g.name)).map((g) => g.name),
  };
}
/**
 * Lets a move take `names` (see `Move.pins`). It is run once to see how much
 * each case brings in, and then again with the names handed out in order.
 */
function pinned(how: "list" | "cases", run: (w: Work, start: (i: number) => void) => Applied): (w: Work) => Applied {
  return (w) => {
    const cases = how === "cases" ? w.caseNames() : [w.list("names")];
    const free = run(w, () => {});
    if (!cases.some((c) => c.some((n) => n !== null))) return free;
    if (cases.length > free.subgoals.length && !w.replay) wrong("too-many-names", `There ${free.subgoals.length === 1 ? "is one case" : `are ${free.subgoals.length} cases`} here, but you gave names for ${cases.length}.`);
    const counts = free.subgoals.map((g) => broughtIn(w.state, g.state));
    const start = (i: number): void => {
      const names = cases[i] ?? [];
      // In the proof of a case that is like another, the names stand where they stood there.
      const n = w.replay?.[i] ?? counts[i]!.vars.length;
      if (!w.replay && names.length > n + counts[i]!.givens.length) wrong("too-many-names", `${free.subgoals[i]!.key ? `The case ${free.subgoals[i]!.key}` : "This"} has ${n + counts[i]!.givens.length} new names to choose, but you gave ${names.length}.`);
      w.pins = { vars: names.slice(0, n), givens: names.slice(n), all: new Set(names.filter((x) => x !== null)) };
    };
    try {
      return run(w, start);
    } finally {
      w.pins = null;
    }
  };
}

interface Entered {
  state: ProofState;
  vars: { name: string; sort: string }[];
  added: Given[];
}
/** Takes for-alls and assumes if-parts at the front of the goal, as many as `more` allows. */
function enter(w: Work, start: ProofState, more: (f: Formula, count: number) => string | null | false): Entered {
  let state = start;
  const vars: Entered["vars"] = [];
  const added: Given[] = [];
  for (let n = 0; ; n++) {
    const goal: Formula = state.goal;
    const typed = goal.tag === "all" || goal.tag === "imp" || goal.tag === "not" ? more(goal, n) : false;
    if (typed === false) return { state, vars, added };
    if (goal.tag === "all") {
      const name = w.newVar(typed, goal.v, new Set(state.vars.map((x) => x.name)));
      vars.push({ name, sort: goal.sort });
      state = { ...state, vars: [...state.vars, { name, sort: goal.sort }], goal: substAll(new Map([[goal.v, v(name)]]), goal.body) };
    } else {
      const [a, b] = conditional(goal)!;
      const r = w.adding({ ...state, goal: b }, [{ name: typed, statement: a, from: "assumed" }]);
      state = r.state;
      added.push(...r.added);
    }
  }
}
function letBe(w: Work, vars: { name: string; sort: string }[]): string {
  const groups: { sort: string; names: string[] }[] = [];
  for (const x of vars) {
    const last = groups.at(-1);
    if (last?.sort === x.sort) last.names.push(x.name);
    else groups.push({ sort: x.sort, names: [x.name] });
  }
  const items = groups.map(({ sort, names }) => {
    const s = w.theory.sorts.get(sort);
    return names.length === 1 ? `\`${names[0]}\` be any ${s?.one ?? sort}` : `${listed(names.map((n) => `\`${n}\``))} be any ${s?.many ?? sort}`;
  });
  return `Let ${listed(items)}.`;
}
const entered = (w: Work, e: Entered): string => [e.vars.length ? letBe(w, e.vars) : "", e.added.length ? `Assume ${w.describe(e.added)}.` : ""].filter(Boolean).join(" ");
/** For-alls and if-parts, but not the inside of a negation: that is the moment to decide on a contradiction. */
const wholeFront = (f: Formula): null | false => (f.tag === "not" ? false : null);
function maybeSetup(w: Work, state: ProofState): { state: ProofState; words: string } {
  if (!w.flag("setup")) return { state: checkSize(state), words: "" };
  const e = enter(w, state, wholeFront);
  return { state: e.state, words: entered(w, e) };
}

/** A subgoal for each statement; numbered when there is more than one. */
const each = (w: Work, goals: Formula[]): Subgoal[] =>
  goals.map((goal, i) => ({
    state: w.state_({ goal }),
    ...(goals.length > 1 ? { key: `part ${i + 1}`, lead: `Part ${i + 1}. We show ${w.show(goal)}.` } : {}),
  }));

// ---- using a for-all or if-then

interface Walk {
  /** What is left after the instances and facts were used. */
  result: Formula;
  premises: Formula[];
  /** Which thing was put in for which for-all. */
  instances: [string, Tm][];
}
/** One reading of a statement: its for-alls opened (as `?0`, `?1`, …) and its first if-parts taken off. */
interface Opened {
  holes: { id: string; shown: string; sort: string }[];
  premises: Formula[];
  /** For an if-part that is one side of an "exactly when": the other side. */
  others: (Formula | null)[];
  rest: Formula;
}
export function openUp(f: Formula, direction: string | null, more: (o: Opened, next: "all" | "if") => boolean): Opened {
  const o: Opened = { holes: [], premises: [], others: [], rest: f };
  for (;;) {
    const r = o.rest;
    if (r.tag === "all") {
      if (!more(o, "all")) return o;
      const id = `?${o.holes.length}`;
      o.holes.push({ id, shown: r.v, sort: r.sort });
      o.rest = substAll(new Map([[r.v, v(id)]]), r.body);
      continue;
    }
    const c = r.tag === "iff" ? (direction === "backward" ? ([r.right, r.left] as const) : ([r.left, r.right] as const)) : conditional(r);
    if (!c || !more(o, "if")) return o;
    o.premises.push(c[0]);
    o.others.push(r.tag === "iff" ? c[1] : null);
    o.rest = c[1];
  }
}
/** Puts in what was found, and refuses if something is still open. */
function settle(w: Work, o: Opened, found: Map<string, Tm>, needed: Formula[]): Walk {
  const open = o.holes.filter((h) => !found.has(h.id) && needed.some((f) => freeVars(f).has(h.id)));
  if (open.length) {
    const h = open[0]!;
    missing(`Say which ${w.theory.sorts.get(h.sort)?.one ?? h.sort} to use for \`${h.shown}\`.`);
  }
  const put = (f: Formula) => substAll(found, f);
  const walk = { result: put(o.rest), premises: o.premises.map(put), instances: o.holes.flatMap((h): [string, Tm][] => (found.has(h.id) ? [[h.shown, found.get(h.id)!]] : [])) };
  checkSize({ vars: [], givens: [], goal: walk.result });
  walk.premises.forEach((goal) => checkSize({ vars: [], givens: [], goal }));
  return walk;
}
function typedTerms(w: Work, o: Opened, known?: ReadonlyMap<string, Tm>): Map<string, Tm> {
  const terms = w.list("terms");
  if (terms.length > o.holes.length) wrong("too-many-terms", o.holes.length ? `There ${o.holes.length === 1 ? "is only one for-all" : `are only ${o.holes.length} for-alls`} to fill here, but you gave ${terms.length} things.` : "This statement has no for-all, so there is no term to choose.");
  const found = new Map(known);
  const open = o.holes.filter((h) => !found.has(h.id));
  terms.forEach((text, i) => {
    const h = open[i]!;
    if (!text) return;
    try {
      found.set(h.id, w.readTerm(text, h.sort));
    } catch (e) {
      // With several for-alls it may only be in the wrong place.
      if (!(e instanceof MoveError) || e.condition !== "unreadable" || o.holes.length < 2) throw e;
      wrong("unreadable", `For \`${h.shown}\`: ${e.message} The things stand in the order of the for-alls, ${listed(o.holes.map((x) => `\`${x.shown}\``))}. Leave a place blank where the facts you choose settle it.`);
    }
  });
  return found;
}

/** Whether a statement says that a thing equals itself. */
const isItself = (f: Formula): boolean => f.tag === "eq" && same(f.left, f.right);

/** An if-part that needed nobody to show it, and what it rests on. */
interface Settled {
  statement: Formula;
  used: string[];
  /** The functions that had to be spelled out for it. */
  spelled: string[];
}
/** What `follows` works with by itself. */
const COUNTED = new Set(["+", "*", "max"]);
/**
 * An if-part that is simple arithmetic, such as `k < k + 2`, or
 * `size(t1) < size(succ t1)` once size is spelled out on the shape at hand.
 * It is decided exactly as by the moves "Spell out a definition" and "Simple
 * arithmetic", so what is taken here could be shown with those two. Null when
 * it does not follow that way: then somebody has to show it.
 */
function byArithmetic(w: Work, f: Formula): Settled | null {
  if (!isNumberFact(f) || f.tag === "false") return null;
  const plain = follows(w.state.givens, f);
  if (plain.ok) return { statement: f, used: plain.used, spelled: [] };
  const defined = new Set([...w.theory.fns.values()].filter((d) => d.equations.length && !COUNTED.has(d.name)).map((d) => d.name));
  try {
    const now = spellOut(w, defined, f);
    const givens = w.state.givens.filter((g) => isNumberFact(g.statement)).map((g) => ({ name: g.name, statement: spellOut(w, defined, g.statement).result }));
    const r = follows(givens, now.result);
    if (!r.ok) return null;
    const about = [f, ...w.state.givens.filter((g) => r.used.includes(g.name)).map((g) => g.statement)];
    return { statement: f, used: r.used, spelled: [...defined].filter((d) => about.some((x) => symbolsIn(x).has(d) && spellOut(w, new Set([d]), x).count > 0)) };
  } catch (e) {
    // Too much to spell out: then it is not simple.
    if (e instanceof MoveError) return null;
    throw e;
  }
}

/**
 * Uses a for-all or an if-then. The things stand in the order of the
 * for-alls. If they make no sense so, they may have been given for just those
 * that the facts do not settle.
 */
function useKnown(w: Work, g: Given & { cited: boolean }): Applied {
  try {
    return useWith(w, g, false);
  } catch (e) {
    const [terms, facts] = [w.list("terms"), w.list("facts")];
    if (!(e instanceof MoveError) || e.kind !== "wrong" || !terms.length || terms.includes(null) || !facts.length) throw e;
    try {
      return useWith(w, g, true);
    } catch {
      throw e;
    }
  }
}
function useWith(w: Work, g: Given & { cited: boolean }, factsFirst: boolean): Applied {
  const terms = w.list("terms");
  const facts = w.list("facts");
  const direction = w.text("direction");
  const whole = g.cited && terms.length === 0 && facts.length === 0;
  const o = openUp(g.statement, direction, (o, next) => !whole && (next === "all" ? o.holes.length < terms.length || o.premises.length < facts.length : o.premises.length < facts.length));
  const oneWay = o.rest.tag === "iff" && direction !== null;
  if (o.holes.length === 0 && o.premises.length === 0 && !whole && !oneWay) {
    const f = g.statement;
    if (f.tag === "all") missing(`Say which term to use for \`${f.v}\` in ${g.name}, or which fact shows its if-part.`);
    if (conditional(f) && !(f.tag === "imp" && byArithmetic(w, f.left))) missing(`${g.name} says ${w.show(f)}. Choose the fact that shows its if-part, ${w.show(conditional(f)![0])}.`);
    if (f.tag === "iff") missing(`${g.name} can be read in two directions. Choose the fact that shows one side of it.`);
    if (f.tag !== "imp") wrong("not-usable", `${g.name} says ${w.show(f)}. That is not a for-all or an if-then, so there is nothing to use it for.`);
  }
  if (facts.length > o.premises.length) wrong("too-many-facts", `${g.name} has ${o.premises.length === 0 ? "no if-part" : o.premises.length === 1 ? "only one if-part" : `only ${o.premises.length} if-parts`}, but you chose ${facts.length} facts to show ${facts.length === 1 ? "one" : "them"}.`);
  const holes = new Set(o.holes.map((h) => h.id));
  const settledByFacts = new Map<string, Tm>();
  if (factsFirst) {
    o.premises.forEach((p, i) => facts[i] != null && match(p, w.known(facts[i]!).statement, holes, settledByFacts));
    if (terms.length !== o.holes.length - settledByFacts.size) wrong("too-many-terms", "These are not the things that the facts leave open.");
  }
  const found = typedTerms(w, o, settledByFacts);
  const plain = (f: Formula) => substAll(new Map(o.holes.map((h) => [h.id, found.get(h.id) ?? v(h.shown)])), f);
  const ask = (p: Formula) => `Choose the fact that shows ${w.show(plain(p))}.`;
  const chosen = o.premises.map((p, i) => {
    // An if-part `a = a`, or one that is simple arithmetic, needs nobody to show it. Whether this is one may depend on the givens chosen for the others.
    if (facts[i] == null) return p.tag === "eq" || isNumberFact(p) ? null : missing(ask(p));
    const fact = w.known(facts[i]!);
    const before = new Map(found);
    if (!match(p, fact.statement, holes, found)) {
      found.clear();
      before.forEach((t, k) => found.set(k, t));
      const other = o.others[i];
      const turned = other && match(other, fact.statement, holes, new Map(before));
      wrong(
        "does-not-fit",
        `${g.name} needs ${w.show(plain(p))} here, but ${fact.name} says ${w.show(fact.statement)}.${turned ? ` That is the other side of the "exactly when", so read ${g.name} ${direction === "backward" ? "forward" : "backward"}.` : ""}`,
      );
    }
    return fact;
  });
  const settled: Settled[] = [];
  /** Whether an if-part holds by itself, and if it is by arithmetic, a note of that for the sentence. */
  const byItself = (f: Formula): boolean => {
    if (isItself(f)) return true;
    const s = byArithmetic(w, f);
    if (s) settled.push(s);
    return s !== null;
  };
  o.premises.forEach((p, i) => {
    if (chosen[i] === null && !(o.holes.every((h) => found.has(h.id) || !freeVars(p).has(h.id)) && byItself(plain(p)))) missing(ask(p));
  });
  const walk = settle(w, o, found, [o.rest, ...o.premises]);
  // The matching above only made a suggestion; this comparison is what counts.
  walk.premises.forEach((p, i) => {
    const fact = chosen[i];
    if (fact ? !same(p, fact.statement) : !isItself(p) && !settled.some((s) => same(s.statement, p))) wrong("does-not-fit", `${g.name} needs ${w.show(p)} here${fact ? `, but ${fact.name} says ${w.show(fact.statement)}` : ""}.`);
  });
  let result = oneWay && walk.result.tag === "iff" ? (direction === "backward" ? imp(walk.result.right, walk.result.left) : imp(walk.result.left, walk.result.right)) : walk.result;
  if (!whole) while (result.tag === "imp" && byItself(result.left)) result = result.right;
  // "taking t for t" tells a reader nothing.
  const instances = walk.instances.filter(([x, t]) => t.tag !== "var" || t.name !== x);
  const how = [
    instances.length ? `taking ${listed(instances.map(([x, t]) => `${w.term(t)} for \`${x}\``))}` : "",
    chosen.some((x) => x) ? `using ${listed(chosen.flatMap((x) => (x ? [ref(x)] : [])))}` : "",
    ...settled.map((s) => `with ${w.show(s.statement)} by ${s.spelled.length ? `the definition of ${listed(s.spelled.map((d) => `\`${d}\``))} and ` : ""}simple arithmetic${s.used.length ? ` from ${refs(w, s.used)}` : ""}`),
  ].filter(Boolean);
  const by = `By ${ref(g)}${how.length ? `, ${how.join(" and ")},` : ","}`;
  if (result.tag === "false") return done(`${by} we have a contradiction.`);
  if (same(result, w.state.goal)) return done(`${by} ${englishStatement(w.theory, result)}, which is what we want.`);
  const { state, added } = w.adding(w.state, [{ name: w.text("name"), statement: result, from: "derived" }]);
  return one(state, `${by} we know ${w.describe(added)}.`);
}

function enough(w: Work): Applied {
  const g = w.known(w.text("given"));
  const goal = w.state.goal;
  const total = openUp(g.statement, w.text("direction"), () => true);
  if (total.premises.length === 0) {
    wrong("no-if-part", `${g.name} says ${w.show(g.statement)}. It has no if-part, so there is no way to work backwards with it.`);
  }
  // The longest reading whose conclusion fits the goal.
  for (let k = total.premises.length; k > 0; k--) {
    const o = openUp(g.statement, w.text("direction"), (o, next) => (next === "if" ? o.premises.length < k : o.premises.length < k || o.rest.tag === "all"));
    if (o.premises.length !== k) continue;
    const found = typedTerms(w, o);
    if (!match(o.rest, goal, new Set(o.holes.map((h) => h.id)), found)) continue;
    const walk = settle(w, o, found, [o.rest, ...o.premises]);
    if (!same(walk.result, goal)) continue;
    return { subgoals: each(w, walk.premises), say: `By ${ref(g)}, it is enough to show ${listed(walk.premises.map((p) => w.show(p)))}.` };
  }
  return wrong("conclusion-differs", `${g.name} ends in ${w.show(substAll(new Map(total.holes.map((h) => [h.id, v(h.shown)])), total.rest))}. What you want is ${w.show(goal)}, which has a different shape.`);
}

// ---- spelling out definitions

const MAX_UNFOLDS = 400;
/** What can be spelled out in this state: the functions with equations and the predicates with definitions that its statements use. */
export function symbolsToSpellOut(w: Work): { id: string; shown: string }[] {
  const here = new Set([w.state.goal, ...w.state.givens.map((g) => g.statement)].flatMap((f) => [...symbolsIn(f)]));
  // `n + 1` for a variable n is not a sum but the next number, so there is nothing in it to spell out.
  return definable(w).filter((s) => (s.id === "=" ? w.theory.defs.some((d) => here.has(d.about) && d.about.startsWith("=")) : here.has(s.id)));
}
/** What can be spelled out in this theory. */
function definable(w: Work): { id: string; shown: string }[] {
  const t = w.theory;
  const fns = [...t.fns.values()].filter((f) => f.equations.length).map((f) => ({ id: f.name, shown: shownAs(t, f) }));
  const preds = [...t.preds.values()].filter((p) => t.defs.some((d) => d.about === p.name)).map((p) => ({ id: p.name, shown: p.notation.kind === "phrase" ? p.notation.text : (symbolsOf(p)[0] ?? p.name) }));
  return [...fns, ...preds, ...(t.defs.some((d) => d.about.startsWith("=")) ? [{ id: "=", shown: "=" }] : [])];
}
/** What a function is called where it stands by itself: `size`, and `|A|` for the count, with a letter for what goes inside. */
function shownAs(t: Theory, f: Fn): string {
  if (f.notation.kind === "substitution") return "[x ↦ s]t";
  if (f.notation.kind !== "around") return symbolsOf(f)[0]!;
  const inside = Object.entries(t.metavariables).find(([, sort]) => sort === f.args[0])?.[0] ?? " ";
  return `${f.notation.open}${inside}${f.notation.close}`;
}
/** What an equation with conditions rested on, and where one could not be used because nothing settles them. */
interface Conditions {
  used: Set<string>;
  open: { thing: Tm; asks: Formula[] }[];
}
/**
 * Whether a condition of an equation (`y ≠ x`, `y ∉ FV(s)`) is known here: as a
 * fact, or once FV and ∈ are spelled out. Null if not, else the facts it rests
 * on. `hidden` are the variables that a for-all or there-exists around the
 * place has taken: what is known about a `y` says nothing about another `y`.
 */
function settled(w: Work, f: Formula, hidden: readonly string[]): string[] | null {
  const about = [...freeVars(f)].some((x) => hidden.includes(x)) ? [] : w.state.givens;
  const both = (a: string[] | null, b: string[] | null) => a && b && [...a, ...b];
  const turn = (g: Formula): Formula => (g.tag === "eq" ? { ...g, left: g.right, right: g.left } : g.tag === "not" ? not(turn(g.body)) : g);
  const known = (g: Formula) => about.find((x) => same(x.statement, g) || same(x.statement, turn(g)));
  const go = (f: Formula, yes: boolean): string[] | null => {
    if (f.tag === "not") return go(f.body, !yes);
    const fact = known(yes ? f : not(f));
    if (fact) return [fact.name];
    switch (f.tag) {
      case "eq":
        return yes && same(f.left, f.right) ? [] : null;
      case "false":
        return yes ? null : [];
      case "and":
      case "or":
        return (f.tag === "and") === yes ? both(go(f.left, yes), go(f.right, yes)) : (go(f.left, yes) ?? go(f.right, yes));
      case "atom": {
        const plain = new Set([...w.theory.fns.values()].filter((d) => d.equations.length && d.equations.every((e) => !e.when)).map((d) => d.name));
        const r = spellOut(w, new Set([...plain, f.pred]), f);
        return r.count && r.result.tag !== "atom" ? go(r.result, yes) : null;
      }
      default:
        return null;
    }
  };
  return go(f, true);
}
function spellOut(w: Work, which: Set<string>, f: Formula, conditions?: Conditions): { result: Formula; count: number } {
  let count = 0;
  const hidden: string[] = [];
  const holesOf = (e: Tm | Formula) => new Set(freeVars(e));
  const tick = () => {
    if (++count > MAX_UNFOLDS) wrong("too-large", "Spelling this out takes too many steps. Try it with something smaller.");
  };
  const thing = (t: Tm): Tm => {
    if (t.tag === "var") return t;
    const args = t.args.map(thing);
    const now = fn(t.name, ...args);
    if (!which.has(t.name)) return now;
    const asked: Formula[] = [];
    for (const e of w.theory.fns.get(t.name)?.equations ?? []) {
      const found = new Map<string, Tm>();
      if (match(e.left, now, holesOf(e.left), found) && same(substAll(found, e.left), now)) {
        const asks = (e.when ?? []).map((c) => substAll(found, c));
        const known = asks.map((c) => settled(w, c, hidden));
        if (known.includes(null)) {
          asked.push(...asks.filter((_, i) => !known[i]));
          continue;
        }
        known.forEach((names) => names!.forEach((n) => conditions?.used.add(n)));
        tick();
        return thing(substAll(found, e.right));
      }
    }
    if (asked.length) conditions?.open.push({ thing: now, asks: asked });
    return now;
  };
  const go = (f: Formula): Formula => {
    if (f.tag === "atom" || f.tag === "eq") {
      const now: Formula = f.tag === "eq" ? { ...f, left: thing(f.left), right: thing(f.right) } : { ...f, args: f.args.map(thing) };
      const about = now.tag === "eq" ? "=" : now.pred;
      if (which.has(about)) {
        for (const d of w.theory.defs) {
          const found = new Map<string, Tm>();
          if (match(d.left, now, holesOf(d.left), found) && same(substAll(found, d.left), now)) {
            tick();
            return go(substAll(found, d.right));
          }
        }
      }
      return now;
    }
    if (f.tag === "false") return f;
    if (f.tag === "all" || f.tag === "ex") {
      hidden.push(f.v);
      const body = go(f.body);
      hidden.pop();
      return { ...f, body };
    }
    if (f.tag === "not") return { ...f, body: go(f.body) };
    return { ...f, left: go(f.left), right: go(f.right) };
  };
  return { result: go(f), count };
}

/** Why an equation with conditions could not be used, and what would settle it. */
function notSettled(w: Work, { thing, asks }: Conditions["open"][number]): string {
  const equal = asks.find((f) => f.tag === "eq");
  const other = asks.find((f) => f.tag !== "eq" && !(f.tag === "not" && f.body.tag === "eq"));
  const either = !w.allowed || w.allowed.has("either");
  // The name of a bound variable that a case brought in is new only to what was there before.
  if (other) {
    const place = (x: string) => w.state.vars.findIndex((y) => y.name === x);
    const need = asks.filter((f) => f.tag !== "eq");
    const about = [...new Set(need.flatMap((f) => [...freeVars(f)]))].filter((x) => place(x) >= 0);
    const y = w.state.vars.find((x) => x.binder && freeVars(other).has(x.name));
    const late = y ? about.filter((x) => place(x) > place(y.name)) : [];
    if (y && late.length) {
      const them = listed(late.map((x) => `\`${x}\``));
      const start = y.binder === "induction" ? "the induction" : "this case";
      const again = y.binder === "induction" ? "before the induction, pick" : "the step that gave this case, and pick";
      return `${w.term(thing)} can only be worked out when it is known that ${listed(need.map((f) => w.show(f)))}. Nothing says so here, because ${them} came in after ${start} had started. Go back to ${again} any ${them} first, and then ${y.binder === "induction" ? "start the induction" : "make that step"}. In the case of a function you will then know that its bound variable \`${y.name}\` is new to ${late.length > 1 ? "them" : "it"}.`;
    }
  }
  if (equal?.tag === "eq" && !settled(w, not(equal), [])) return `What ${w.term(thing)} is depends on whether ${w.show(equal)}, and nothing you know settles that.${either ? ` Look at both cases first, with "It is so, or it is not" for ${w.show(equal)}.` : ""}`;
  return `${w.term(thing)} can only be worked out when it is known that ${listed((other ? [other] : asks).map((f) => w.show(f)))}. Otherwise a variable that is free in what is put in would be caught by the λ.`;
}

/** Changes the goal, one given, or all of them, as the field "in" says. */
function inPlace(w: Work, skip: string | null, change: (f: Formula) => { result: Formula; count: number }): { state: ProofState; count: number; where: string; changed: Given[]; goal: boolean } {
  const place = w.text("in") ?? "goal";
  const target = place !== "goal" && place !== "everywhere" ? w.given("in").name : null;
  if (target !== null && target === skip) wrong("rewrites-itself", `${target} cannot be used to change itself.`);
  let count = 0;
  const changed: Given[] = [];
  const givens = w.state.givens.map((g) => {
    if (g.name === skip || (place !== "everywhere" && g.name !== target)) return g;
    const r = change(g.statement);
    if (!r.count) return g;
    count += r.count;
    const now = { ...g, statement: r.result };
    changed.push(now);
    return now;
  });
  let goal = w.state.goal;
  let touched = false;
  if (place !== target) {
    const r = change(goal);
    touched = r.count > 0;
    count += r.count;
    goal = r.result;
  }
  return { state: w.state_({ givens, goal }), count, where: place === "goal" ? "what you want" : (target ?? "what you want or anything you know"), changed, goal: touched };
}
const nowSays = (w: Work, r: { state: ProofState; changed: Given[]; goal: boolean }): string =>
  [r.goal ? `we now want ${w.show(r.state.goal)}` : "", r.changed.length ? `we know ${w.describe(r.changed)}` : ""].filter(Boolean).join(", and ");

// ---- induction

/** What an induction proves of each thing: the goal seen as a statement about one or more variables. */
interface Aim {
  /** The state without those variables. */
  base: ProofState;
  vars: { name: string; sort: string }[];
  body: Formula;
}
const aimAt = (a: Aim, things: Tm[]): Formula => substAll(new Map(a.vars.map((x, i) => [x.name, things[i]!])), a.body);

/** The goal as a statement about `name`: a leading for-all of the goal, or a variable about which nothing else is known. */
function aimOn(w: Work, name: string): Aim {
  const before: { name: string; sort: string }[] = [];
  let f = w.state.goal;
  while (f.tag === "all") {
    if (f.v === name) return { base: w.state, vars: [{ name, sort: f.sort }], body: before.reduceRight((b, x) => all(x.name, x.sort, b), f.body) };
    before.push({ name: f.v, sort: f.sort });
    f = f.body;
  }
  const sort = w.sortOf(name);
  if (sort === undefined) return wrong("unknown-variable", `There is no \`${name}\` to do induction on. Choose one that is already here, or one that a for-all at the front of what you want is about.`);
  nothingKnown(w, [name]);
  if (!freeVars(w.state.goal).has(name)) wrong("not-in-goal", `What you want says nothing about \`${name}\`, so induction on it would not help.`);
  return { base: { ...w.state, vars: w.state.vars.filter((x) => x.name !== name) }, vars: [{ name, sort }], body: w.state.goal };
}
/** Induction proves the goal for every value of a variable, so nothing may be assumed about the one value at hand. */
function nothingKnown(w: Work, names: string[], except?: string): void {
  for (const g of w.state.givens) {
    if (g.name === except) continue;
    const x = names.find((n) => freeVars(g.statement).has(n));
    if (x)
      wrong(
        "variable-in-givens",
        `${g.name} already says something about \`${x}\`: ${w.show(g.statement)}. Induction must work for every \`${x}\`, not only for one with that property. Go back and start the induction before you assume ${g.name}${!w.allowed || w.allowed.has("putBack") ? `, or put ${g.name} back into what you want first` : ""}.`,
      );
  }
}
/** The names in use in a case, to which its new variables are added as they come. */
const inUse = (s: ProofState): Set<string> => new Set(s.vars.map((x) => x.name));
/** Chooses a name for a new variable of a case and notes it down. A name bound in the goal is not wrong, but hard to read. */
function nameNew(w: Work, base: string, used: Set<string>, avoid: ReadonlySet<string>): string {
  const name = w.newVar(null, base, used, avoid);
  used.add(name);
  return name;
}
/**
 * What may be known about the names of bound variables in a case of an
 * induction: that they are new to every fixed thing the claim is about.
 *
 * `λy:T. t` is the same term for another y, so the claim for it can be proved
 * with a y that is as new as one likes, as long as the claim itself does not
 * change with y. That is why only the variables of the state count, which are
 * the same in the whole induction. What the claim says "for all" of may be
 * chosen later, and may then well be y: nothing is said about that.
 */
function newNames(w: Work, a: Aim, bound: string[], state: ProofState): { state: ProofState; words: string } {
  const claim = freeVars(a.body);
  return takenNew(w, bound, a.base.vars.filter((x) => claim.has(x.name)), state);
}
/**
 * The same in a case without a hypothesis: `t` turned out to be `λy:T. t1`,
 * by its form or by the rule that gave a fact about it.
 *
 * Every variable that was there before, other than those that the case says
 * more about, stands for the same thing whatever y is called. So take things
 * for which all givens hold. If the fact was concluded by a rule that says the
 * same for every name (`anyName`), it can also be concluded with a y that is
 * none of the finitely many names in those things, and with the body renamed
 * to match; everything else stays as it was. So nothing is lost by taking y to
 * be such a name. What the case itself brings in, the body above all, may
 * depend on y, and nothing is said about that.
 *
 * All of these facts would be true, but few are of use. They are given only
 * for what stands beside the function in something that is worked out under
 * conditions, `[x ↦ s](λy:T. t1)`: there they are what is asked for.
 */
function newInCase(w: Work, bound: string[], by: ReadonlyMap<string, Tm>, state: ProofState): { state: ProofState; words: string } {
  if (!bound.length) return { state, words: "" };
  const beside = new Set<string>();
  const visit = (t: Tm): void => {
    if (t.tag === "var") return;
    const free = freeVars(t);
    if (w.theory.fns.get(t.name)?.equations.some((e) => e.when) && [...free].some((x) => by.has(x) && [...freeVars(by.get(x)!)].some((y) => bound.includes(y)))) free.forEach((x) => beside.add(x));
    t.args.forEach(visit);
  };
  const look = (f: Formula): void => {
    if (f.tag === "atom") f.args.forEach(visit);
    else if (f.tag === "eq") [f.left, f.right].forEach(visit);
    else if ("body" in f) look(f.body);
    else if ("left" in f) [f.left, f.right].forEach(look);
  };
  [w.state.goal, ...w.state.givens.map((g) => g.statement)].forEach(look);
  return takenNew(w, bound, w.state.vars.filter((x) => beside.has(x.name) && !by.has(x.name)), state);
}
/** Adds what it means that the names `bound` are new to these things. */
function takenNew(w: Work, bound: string[], to: ProofState["vars"], state: ProofState): { state: ProofState; words: string } {
  const facts = bound.flatMap((y) =>
    to.flatMap((x) => {
      const n = w.theory.newNames.get(x.sort);
      return n ? [substAll(new Map([[n.fresh, v(y)], [n.other, v(x.name)]]), n.statement)] : [];
    }),
  );
  if (!facts.length) return { state, words: "" };
  const r = w.adding(state, facts.map((statement) => ({ base: "new1", statement, from: "derived" })));
  return { state: r.state, words: ` The name of a bound variable does not matter, so we take ${listed(bound.map((y) => `\`${y}\``))} to be new: ${w.describe(r.added)}.` };
}
/** The names hypotheses get: IH, or IH1, IH2 and so on. */
const hypotheses = (list: Formula[]): { base: string; statement: Formula; from: "hypothesis" }[] =>
  list.map((statement, i) => ({ base: list.length === 1 ? "IH" : `IH${i + 1}`, statement, from: "hypothesis" }));

const partNames = (c: Fn): string[] => c.args.map((a, i) => c.parts?.[i] ?? `${a[0]!.toLowerCase()}${c.args.length > 1 ? i + 1 : ""}`);
const constructorsOf = (w: Work, sort: string): Fn[] => {
  const s = w.theory.sorts.get(sort)!;
  return s.constructors ?? wrong("no-constructors", `Nothing is known about how a ${s.one} is built, so it cannot be split into cases.`);
};

function structural(w: Work, start: (i: number) => void): Applied {
  const x = w.text("on") ?? missing("Choose the variable to do induction on.");
  const a = aimOn(w, x);
  const { sort } = a.vars[0]!;
  const s = w.theory.sorts.get(sort)!;
  const subgoals = constructorsOf(w, sort).map((c, k): Subgoal => {
    start(k);
    const used = inUse(a.base);
    const names = partNames(c).map((n, i) => ({ name: nameNew(w, sort === NAT ? x : n, used, boundNames(a.body)), sort: c.args[i]!, ...(i === c.binds?.name ? { binder: "induction" as const } : {}) }));
    const thing = fn(c.name, ...names.map((n) => v(n.name)));
    const { state, added } = w.adding(
      { ...a.base, vars: [...a.base.vars, ...names], goal: aimAt(a, [thing]) },
      hypotheses(names.filter((n) => n.sort === sort).map((n) => aimAt(a, [v(n.name)]))),
    );
    const set = maybeSetup(w, state);
    const fresh = newNames(w, a, c.binds ? [names[c.binds.name]!.name] : [], set.state);
    const key = printTerm(w.theory, thing);
    const hyp = added.length ? ` The induction ${added.length === 1 ? "hypothesis is" : "hypotheses are"} ${w.describe(added)}.` : "";
    return { key, about: c.name, state: fresh.state, lead: `Case \`${key}\`.${hyp} We must show ${w.show(state.goal)}.${set.words ? ` ${set.words}` : ""}${fresh.words}` };
  });
  return { subgoals, say: `We use induction on \`${x}\`, with one case for each way a ${s.one} can be built.` };
}

/** What a number that is one more than another is called: not n itself, or "n is n + 1" would be read. */
const SMALLER = ["m", "k", "i", "j"];
function byForm(w: Work, start: (i: number) => void): Applied {
  const x = w.text("on") ?? missing("Choose the variable to split into cases.");
  const sort = w.sortOf(x) ?? wrong("unknown-variable", `There is no variable \`${x}\` here. If what you want starts with a for-all about it, pick any one first.`);
  const bound = new Set([w.state.goal, ...w.state.givens.map((g) => g.statement)].flatMap((f) => [...boundNames(f)]));
  // Nor does a letter come back that stood for something else on the way to this case, though that is settled by now.
  const taken = new Set([...w.names, ...(w.state.past ?? [])]);
  const smaller = SMALLER.find((n) => !taken.has(n) && !bound.has(n) && !badName(w.theory, n)) ?? SMALLER[0]!;
  const subgoals = constructorsOf(w, sort).map((c, k): Subgoal => {
    start(k);
    // The name x stays taken, though x itself is gone: "x is succ x" could not be understood.
    const used = new Set(taken);
    const names = partNames(c).map((n, i) => ({ name: nameNew(w, sort === NAT ? smaller : n, used, bound), sort: c.args[i]!, ...(i === c.binds?.name ? { binder: "case" as const } : {}) }));
    const thing = fn(c.name, ...names.map((n) => v(n.name)));
    const rest = substState(w.state, new Map([[x, thing]]));
    const { state, words } = newInCase(w, c.binds ? [names[c.binds.name]!.name] : [], new Map([[x, thing]]), checkSize({ ...rest, vars: [...rest.vars, ...names] }));
    const key = printTerm(w.theory, thing);
    return { key, about: c.name, state, lead: `Case ${w.show(eq(sort, v(x), thing))}. We must show ${w.show(state.goal)}.${words}` };
  });
  return { subgoals, say: `Look at what \`${x}\` can be: ${listed(subgoals.map((s) => `\`${s.key}\``), "or")}.` };
}

function byMeasure(w: Work, start: (i: number) => void): Applied {
  const x = w.text("on") ?? missing("Choose the variable to do induction on.");
  const a = aimOn(w, x);
  const { sort } = a.vars[0]!;
  const text = w.text("measure") ?? (sort === NAT ? x : missing(`Say which number gets smaller, such as a size of \`${x}\`.`));
  const m = w.readTerm(text, NAT, [[x, sort]]);
  if (!freeVars(m).has(x)) wrong("measure-ignores-variable", `The number ${w.term(m)} does not depend on \`${x}\`, so it can never get smaller.`);
  start(0);
  const names = inUse(a.base);
  const name = w.newVar(null, x, names);
  const other = freshName(`${x}'`, new Set([...names, name, ...boundNames(a.body), ...freeVars(m)]));
  const measure = (t: Tm) => substAll(new Map([[x, t]]), m);
  const smaller = atom("<", measure(v(other)), measure(v(name)));
  const hyp = all(other, sort, imp(smaller, aimAt(a, [v(other)])));
  const { state, added } = w.adding({ ...a.base, vars: [...a.base.vars, { name, sort }], goal: aimAt(a, [v(name)]) }, hypotheses([hyp]));
  const set = maybeSetup(w, state);
  const kind = w.theory.sorts.get(sort)!.one;
  return one(
    set.state,
    `We use induction on ${w.term(m)}. Let \`${name}\` be any ${kind}. The induction hypothesis is that the claim already holds for every ${kind} \`${other}\` with ${w.show(smaller)}: ${w.describe(added)}.${set.words ? ` ${set.words}` : ""}`,
  );
}

/**
 * With its box blank, an induction on a derivation is on the first if-part of
 * the goal that rules conclude. A goal without one was mostly set up before:
 * then it is on the only fact known that could be meant, exactly as if the
 * student had chosen it. Null when the goal has such an if-part.
 */
function theOneFact(w: Work): string | null {
  if (frontOf(w.state.goal).some((f) => derived(w, f))) return null;
  const known = w.state.givens.filter((g) => derived(w, g.statement));
  if (known.length <= 1) return known[0]?.name ?? null;
  const assumed = known.some((g) => g.from === "assumed") && frontOf(w.state.goal).length === 0;
  return wrong(
    "no-derivation",
    assumed
      ? `What you want has no if-part left to do the induction on. You have assumed them already. Choose one of the facts you know, such as ${known[0]!.name}, or go back and start the induction before you assume anything.`
      : `What you want has no if-part that rules conclude, so there is none to do the induction on. Choose one of the facts you know, such as ${known[0]!.name}.`,
  );
}

/** Induction on how a fact was derived: about a given, or about an if-part of the goal. */
function onDerivation(w: Work, start: (i: number) => void): Applied {
  const on = w.text("on") ?? theOneFact(w);
  const g = on === null ? undefined : w.state.givens.find((x) => x.name === on);
  let fact: Atom;
  let a: Aim;
  if (g) {
    if (g.statement.tag !== "atom") return wrong("not-a-relation", `${g.name} says ${w.show(g.statement)}. Induction on a derivation needs a fact that rules conclude.`);
    fact = g.statement;
    const names = distinct(w, fact, (n) => w.sortOf(n) !== undefined);
    nothingKnown(w, names, g.name);
    const vars = names.map((name) => ({ name, sort: w.sortOf(name)! }));
    a = { base: { ...w.state, vars: w.state.vars.filter((x) => !names.includes(x.name)), givens: w.state.givens.filter((x) => x !== g) }, vars, body: w.state.goal };
  } else {
    // Take the front of the goal apart, with every for-all given a name of its own so that they can be moved.
    const used = new Set([...w.names, ...freeVars(w.state.goal)]);
    const items: ({ all: { name: string; sort: string } } | { given: Formula })[] = [];
    let rest = w.state.goal;
    while (rest.tag === "all" || rest.tag === "imp") {
      if (rest.tag === "imp") {
        items.push({ given: rest.left });
        rest = rest.right;
      } else {
        const name = freshName(rest.v, used);
        used.add(name);
        items.push({ all: { name, sort: rest.sort } });
        rest = substAll(new Map([[rest.v, v(name)]]), rest.body);
      }
    }
    const candidates = items.flatMap((x, i) => ("given" in x && x.given.tag === "atom" && rulesOf(w.theory, x.given.pred).length ? [{ i, f: x.given }] : []));
    const pred = on === null ? null : ([...w.theory.preds.values()].find((p) => p.name === on || symbolsOf(p).includes(on) || (p.notation.kind === "phrase" && p.notation.text === on))?.name ?? null);
    if (on !== null && pred === null) wrong("unknown-given", `\`${on.slice(0, 40)}\` is neither a fact you know nor a relation here. Leave this blank to use the first if-part of what you want, or choose a fact.`);
    const found = candidates.find((c) => pred === null || c.f.pred === pred);
    if (!found) return wrong("no-derivation", "Induction on a derivation needs a fact that rules conclude: one you know, or an if-part at the front of what you want. There is none here.");
    fact = found.f;
    const mine = new Map(items.flatMap((x) => ("all" in x ? [[x.all.name, x.all.sort] as const] : [])));
    const names = distinct(w, fact, (n) => mine.has(n));
    const body = items.reduceRight<Formula>((f, x, i) => (i === found.i || ("all" in x && names.includes(x.all.name)) ? f : "all" in x ? all(x.all.name, x.all.sort, f) : imp(x.given, f)), rest);
    a = { base: w.state, vars: names.map((name) => ({ name, sort: mine.get(name)! })), body };
  }
  const rules = rulesOf(w.theory, fact.pred);
  if (rules.length === 0) wrong("no-rules", `${w.show(fact)} does not come from rules, so there is no derivation to do induction on.`);
  // A place with a particular thing in it, such as the empty context, stays as it is all the way through the induction.
  const kept = fact.args.flatMap((t, i) => (isKept(w, fact, i) ? [i] : []));
  const general = (args: Tm[]) => args.filter((_, i) => !kept.includes(i));
  const fitting = rules.flatMap((rule) => {
    const r = renamed(rule, (x) => `?${x}`);
    const s = solve(w.theory, kept.map((i): [Tm, Tm] => [r.conclusion.args[i]!, fact.args[i]!]), () => 1);
    if (!s.ok) return [];
    return s.rest.length ? wrong("not-general", `Induction on ${w.show(fact)} is not possible with a particular thing in that place.`) : [{ rule, found: s.subst }];
  });
  const subgoals = fitting.map(({ rule, found }, k): Subgoal => {
    start(k);
    const used = inUse(a.base);
    const own = rule.vars.filter(([x]) => !found.has(`?${x}`));
    const names = new Map(own.map(([x]) => [x, nameNew(w, x, used, boundNames(a.body))]));
    const put = <E extends Formula | Tm>(e: E): E => substAll(new Map(own.map(([x]): [string, Tm] => [`?${x}`, v(names.get(x)!)])), substAll(found, e));
    const q = renamed(rule, (x) => `?${x}`);
    const r = { vars: own.map(([x, sort]) => ({ name: names.get(x)!, sort, ...(rule.binders.includes(x) ? { binder: "induction" as const } : {}) })), conclusion: put(q.conclusion), premises: q.premises.map(put) };
    const first = w.adding({ ...a.base, vars: [...a.base.vars, ...r.vars], goal: aimAt(a, general(r.conclusion.args)) }, r.premises.map((statement) => ({ statement, from: "premise" })));
    const same_ = r.premises.filter((p): p is Atom => p.tag === "atom" && p.pred === fact.pred && kept.every((i) => same(p.args[i]!, fact.args[i]!)));
    const { state, added } = w.adding(first.state, hypotheses(same_.map((p) => aimAt(a, general(p.args)))));
    // A premise about the same relation without a hypothesis: say why, or it looks like something forgotten.
    const without = r.premises.flatMap((p) => (p.tag === "atom" && p.pred === fact.pred && !same_.includes(p) ? [{ p, i: kept.find((i) => !same(p.args[i]!, fact.args[i]!))! }] : []));
    const set = maybeSetup(w, state);
    const fresh = newNames(w, a, rule.binders.flatMap((x) => names.get(x) ?? []), set.state);
    const lead = [
      `Case ${rule.name}. The rule concludes ${w.show(r.conclusion)}${first.added.length ? ` from ${w.describe(first.added)}` : ""}.`,
      added.length ? `The induction ${added.length === 1 ? "hypothesis is" : "hypotheses are"} ${w.describe(added)}.` : "",
      ...without.map(({ p, i }) => `There is no induction hypothesis about ${w.show(p)}: the claim is only about ${w.term(fact.args[i]!)}, and here ${w.term(p.args[i]!)} stands in that place.`),
      `We must show ${w.show(state.goal)}.`,
      set.words,
      fresh.words.trim(),
    ];
    return { key: rule.name, about: rule.name, state: fresh.state, lead: lead.filter(Boolean).join(" ") };
  });
  return { subgoals, say: `We use induction on how ${w.show(fact)} was derived, with one case for each rule that could come last.` };
}
/** Induction on a derivation speaks about every fact of its kind, so the things in the fact must be plain, different variables. */
function distinct(w: Work, fact: Atom, mine: (name: string) => boolean): string[] {
  const names = fact.args.flatMap((t, i) =>
    t.tag === "var" && mine(t.name)
      ? t.name
      : isKept(w, fact, i)
      ? []
      : wrong("not-general", `Induction on ${w.show(fact)} needs a plain variable in each place, but ${w.term(t)} is a particular thing. First prove a more general claim, with a variable there, or look at which rule comes last instead.`),
  );
  if (new Set(names).size < names.length) wrong("not-general", `Induction on ${w.show(fact)} needs a different variable in each place.`);
  return names;
}

/** Whether a place in a fact has a particular thing that an induction may leave as it is (`PredicateSpec.fixed`). */
const isKept = (w: Work, fact: Atom, i: number): boolean => !!w.theory.preds.get(fact.pred)!.fixed?.includes(i) && freeVars(fact.args[i]!).size === 0;

// ---- relations

const NONE: ReadonlySet<string> = new Set();
/** One way to conclude a fact, with other names for the new things in it. */
function callFresh(c: RuleCase, names: string[]): RuleCase {
  if (c.fresh.every((x, i) => x.name === names[i])) return c;
  const by = new Map(c.fresh.map((x, i): [string, Tm] => [x.name, v(names[i]!)]));
  const put = (f: Formula) => substAll(by, f);
  return { ...c, subst: new Map([...c.subst].map(([x, t]) => [x, substAll(by, t)])), fresh: c.fresh.map((x, i) => ({ ...x, name: names[i]! })), premises: c.premises.map(put), equations: c.equations.map(put), binders: c.binders.map((x) => names[c.fresh.findIndex((y) => y.name === x)] ?? x) };
}

function inversion(w: Work, start: (i: number) => void): Applied {
  const g = w.given("given", "Choose the fact to look into.");
  if (g.statement.tag !== "atom" || rulesOf(w.theory, g.statement.pred).length === 0)
    return wrong("no-rules", `${g.name} says ${w.show(g.statement)}. That is not a fact that rules conclude, so there are no rules to look back at.`);
  const { cases: fitting, barred, impossible } = waysToConclude(w.theory, g.statement, w.state.vars);
  const reason = (f: Formula): string => (f.tag === "atom" ? "and no rule gives that" : "which is never so");
  // A rule can fit the fact itself and still be ruled out by another given, once that is read with what the rule tells.
  const against = (c: RuleCase) => w.state.givens.find((x) => x.name !== g.name && [...freeVars(x.statement)].some((y) => c.subst.has(y)) && neverHolds(w.theory, substAll(c.subst, x.statement)));
  const ruledOut = fitting.flatMap((c) => against(c) ?? []);
  // Why each of them does not fit: what the other given would then say. Rules that fall by the same given go together.
  const why = [...new Set(ruledOut)].map((x) => {
    const those = fitting.filter((c) => against(c) === x);
    const now = those.map((c) => substAll(c.subst, x.statement));
    const said = [...new Set(now.map((f) => w.show(f)))];
    return ` ${listed(those.map((c) => c.rule.name))} ${those.length === 1 ? "does" : "do"} not fit, because ${x.name} would then say ${said.length > 3 ? `something like ${said[0]}` : listed(said, "or")}, ${reason(now[0]!)}.`;
  }).join("");
  const live = fitting.filter((c) => !against(c));
  // When no rule is left but the shape of some fits, that is not the end of it: the student who goes through the rules finds
  // them, and has to see why they do not help. What such a rule needs is then a known fact, to be looked into in turn.
  const cases: RuleCase[] = live.length ? live : barred;
  const subgoals = cases.map((c0, k): Subgoal => {
    start(k);
    const used = new Set(w.names);
    const c = callFresh(c0, c0.fresh.map((x) => nameNew(w, x.name, used, NONE)));
    const s = substState(w.state, c.subst);
    const vars = c.fresh.map((x) => (c.binders.includes(x.name) ? { ...x, binder: "case" as const } : x));
    const { state: after, fresh } = w.adding({ ...s, vars: [...s.vars, ...vars] }, [...c.premises, ...c.equations].map((statement) => ({ statement, from: "premise" })));
    const { state, words } = newInCase(w, c.binders, c.subst, after);
    const now = [...c.subst].map(([x, t]) => `\`${x}\` is ${w.term(t)}`);
    const lead = [
      now.length ? `Then ${listed(now)}.` : "",
      fresh.length ? `We know ${w.describe(fresh)}.` : "",
      now.length ? `We must show ${w.show(state.goal)}.` : "",
      words.trim(),
    ].filter(Boolean);
    return { key: c.rule.name, about: c.rule.name, state, lead: cases.length > 1 ? [`Case ${c.rule.name}.`, ...lead].join(" ") : lead.join(" ") };
  });
  const fact = `${g.name}: ${w.show(g.statement)}`;
  const also = ruledOut.length ? ` when ${listed([...new Set(ruledOut.map((x) => ref(x)))])} also ${new Set(ruledOut).size === 1 ? "holds" : "hold"}` : "";
  // Beside rules that can have been used, one that cannot is only mentioned.
  const needed = live.length ? barred.map((c) => ` ${c.rule.name} would need ${w.show(c.needs)}, ${reason(c.needs)}.`).join("") : "";
  // The same where no rule is left at all but the student is given the case: something that differs from itself is not worth a search.
  const never = live.length ? "" : barred.filter((c) => c.needs.tag !== "atom").map((c) => ` ${c.rule.name} needs ${w.show(c.needs)}, ${reason(c.needs)}.`).join("");
  // "The two things differ" is no second fact to look for in the rules: it is what leaves every rule out.
  const differ = [...new Set(ruledOut)];
  const apart = differ.length > 0 && differ.every((x) => x.statement.tag === "not" && x.statement.body.tag === "eq");
  const sentence =
    cases.length === 0
      ? apart
        ? `This cannot happen: no rule gives ${fact} together with ${listed(differ.map((x) => `${x.name}: ${w.show(x.statement)}`))}.`
        : `No rule can conclude ${fact}${also}, so this cannot happen.`
      : cases.length === 1
        ? `The only rule that ${live.length ? "can conclude" : "fits the shape of"} ${fact}${also} is ${cases[0]!.rule.name}.${needed}`
        : `${impossible.length || also || barred.length ? "Only these rules" : "These rules"} ${live.length ? "can conclude" : "fit the shape of"} ${fact}${also}: ${listed(cases.map((c) => c.rule.name))}.${needed}`;
  const say = `${sentence}${why}${never}`;
  if (cases.length === 1) delete subgoals[0]!.key;
  return { subgoals, say };
}

/**
 * The relation a goal is about when it is `R`, or `A ∨ R`, or `∃u. R`: then a
 * rule for R shows which side to take and what u is. `open` lists the u's.
 */
export function core(w: Work, goal: Formula): { fact: Atom; open: { name: string; sort: string }[] }[] {
  return flatten("or", goal).flatMap((side) => {
    const open: { name: string; sort: string }[] = [];
    let f = side;
    while (f.tag === "ex") {
      const name = `!${open.length}${f.v}`;
      open.push({ name, sort: f.sort });
      f = substAll(new Map([[f.v, v(name)]]), f.body);
    }
    return f.tag === "atom" && rulesOf(w.theory, f.pred).length ? [{ fact: f, open }] : [];
  });
}

/** Each way a rule's conclusion can be made to fit the goal, with what the goal then leaves to choose. */
export function* fitRule(w: Work, rule: LogicRule): Generator<{ r: ReturnType<typeof renamed>; fact: Atom; found: Map<string, Tm>; loose: [string, string][] }> {
  const r = renamed(rule, (x) => `?${x}`);
  const holes = new Set(r.vars.map(([x]) => x));
  for (const { fact, open } of core(w, w.state.goal)) {
    if (fact.pred !== rule.conclusion.pred) continue;
    let found = new Map<string, Tm>();
    if (open.length) {
      const s = solve(w.theory, r.conclusion.args.map((a, i): [Tm, Tm] => [a, fact.args[i]!]), rank, (x) => x.startsWith("?") && rule.binders.includes(x.slice(1)));
      if (!s.ok || s.rest.length) continue;
      found = s.subst;
    } else if (!match(r.conclusion, fact, holes, found)) {
      const other = byValue(w, r.conclusion, fact, holes);
      if (!other) continue;
      found = other;
    }
    yield { r, fact, found, loose: r.vars.filter(([x]) => !found.has(x)) };
  }
}
/** Whether two facts are the same once the functions with `byValue` are worked out in both. What makes them so are the equations of those functions. */
function sameByValue(w: Work, a: Formula, b: Formula): boolean {
  const which = new Set([...w.theory.fns.values()].filter((f) => f.byValue).map((f) => f.name));
  return which.size > 0 && same(spellOut(w, which, a).result, spellOut(w, which, b).result);
}
/** The things in a rule by which its conclusion is the goal, where the goal has the value of something like `b ◁ x` in it. Null if there are none. */
function byValue(w: Work, conclusion: Atom, fact: Atom, holes: ReadonlySet<string>): Map<string, Tm> | null {
  const spots: string[] = [];
  const open = (t: Tm): Tm => {
    if (t.tag === "var") return t;
    if (!w.theory.fns.get(t.name)?.byValue) return fn(t.name, ...t.args.map(open));
    spots.push(`?#${spots.length}`);
    return v(spots.at(-1)!);
  };
  const outside = { ...conclusion, args: conclusion.args.map(open) };
  if (!spots.length) return null;
  const found = new Map<string, Tm>();
  if (!match(outside, fact, new Set([...holes, ...spots]), found)) return null;
  spots.forEach((x) => found.delete(x));
  if ([...freeVars(conclusion)].some((x) => holes.has(x) && !found.has(x))) return null;
  try {
    return sameByValue(w, substAll(found, conclusion), fact) ? found : null;
  } catch (e) {
    if (e instanceof MoveError) return null;
    throw e;
  }
}
const rank = (x: string) => (x.startsWith("?") ? 1 : x.startsWith("!") ? 2 : 0);

/** Why a rule does not fit the goal, if there is more to say than that the shapes differ. */
function whyNot(w: Work, rule: LogicRule): string {
  const plain = <E extends Formula | Tm>(e: E): E => substAll(new Map([...freeVars(e)].filter((x) => /^[?!]/.test(x)).map((x): [string, Tm] => [x, v(x.replace(/^\?|^!\d+/, ""))])), e);
  for (const { fact } of core(w, w.state.goal)) {
    if (fact.pred !== rule.conclusion.pred) continue;
    // The rule with a variable of its own at each place: does it fail only because one thing is needed twice?
    const spots: { x: string; id: string }[] = [];
    const apart = (t: Tm): Tm => {
      if (t.tag === "fn") return fn(t.name, ...t.args.map(apart));
      spots.push({ x: t.name, id: `?${spots.length}` });
      return v(spots.at(-1)!.id);
    };
    const found = new Map<string, Tm>();
    const loosened = { ...rule.conclusion, args: rule.conclusion.args.map(apart) };
    if (match(loosened, fact, new Set(spots.map((s) => s.id)), found)) {
      for (const s of spots) {
        const twin = spots.find((o) => o.x === s.x && o.id !== s.id && !same(found.get(o.id)!, found.get(s.id)!));
        if (twin) return ` It needs the same thing for \`${s.x}\` in both places, but here they are ${w.term(plain(found.get(s.id)!))} and ${w.term(plain(found.get(twin.id)!))}.`;
      }
    }
    // Would it fit if a variable of the goal were known more precisely?
    const r = renamed(rule, (x) => `?${x}`);
    const s = solve(w.theory, r.conclusion.args.map((a, i): [Tm, Tm] => [a, fact.args[i]!]), (x) => (/^[?!]/.test(x) ? 2 : 1));
    if (!s.ok || s.rest.length) continue;
    // The first of them in the statement: what a step starts from says more than what it leads to.
    const shape = [...freeVars(fact)].map((x): [string, Tm] => [x, s.subst.get(x) ?? v(x)]).find(([x, t]) => !/^[?!]/.test(x) && t.tag === "fn");
    if (shape) {
      const cases = (["cases", "inversion", "forms"] as const).some((m) => !w.allowed || w.allowed.has(m));
      return ` For that \`${shape[0]}\` would have to be ${w.term(plain(shape[1]))}, and nothing here says that it is.${cases ? ` Look at the cases for \`${shape[0]}\` first.` : ""}`;
    }
  }
  return "";
}

/**
 * For a rule that does not fit the goal as it stands but does once something in it is spelled out: what that is, and the
 * move for it. Without this a student with the right answer reads that it has the wrong shape.
 */
function onceSpelledOut(w: Work, rule: LogicRule): string {
  if (w.allowed && !w.allowed.has("unfold")) return "";
  const here = symbolsIn(w.state.goal);
  const could = definable(w).filter((s) => here.has(s.id));
  const fits = (which: typeof could): boolean => {
    const { result, count } = spellOut(w, new Set(which.map((s) => s.id)), w.state.goal);
    if (!count) return false;
    const after = new Work(w.theory, w.lemmas, { ...w.state, goal: result }, {}, w.allowed);
    return !fitRule(after, rule).next().done;
  };
  try {
    const works = (which: typeof could) => which.length > 0 && fits(which);
    const all = could.filter((s) => spellOut(w, new Set([s.id]), w.state.goal).count > 0);
    const one = all.find((s) => works([s]));
    const which = one ? [one] : works(all) ? all : [];
    if (!which.length) return "";
    const thing = workable(w, new Set(which.map((s) => s.id)), w.state.goal);
    const names = listed(which.map((s) => `\`${s.shown}\``));
    return `${thing ? ` But ${w.term(thing)} can still be worked out, and then ${rule.name} fits.` : ` But ${names} ${which.length === 1 ? "has" : "have"} a definition, and once ${which.length === 1 ? "that is" : "they are"} spelled out ${rule.name} fits.`} Use "Spell out a definition" with ${names} first.`;
  } catch (e) {
    if (e instanceof MoveError) return "";
    throw e;
  }
}
/** The first thing in a statement that spelling out these functions changes, with nothing smaller inside it that would change too. */
function workable(w: Work, which: Set<string>, f: Formula): Tm | null {
  const inThing = (t: Tm): Tm | null => {
    if (t.tag === "var") return null;
    for (const x of t.args) {
      const found = inThing(x);
      if (found) return found;
    }
    return which.has(t.name) && spellOut(w, which, eq("", t, t)).count > 0 ? t : null;
  };
  const go = (g: Formula): Tm | null => {
    if (g.tag === "atom") return first(g.args);
    if (g.tag === "eq") return first([g.left, g.right]);
    if (g.tag === "false") return null;
    if ("body" in g) return go(g.body);
    return go(g.left) ?? go(g.right);
  };
  const first = (ts: Tm[]): Tm | null => {
    for (const t of ts) {
      const found = inThing(t);
      if (found) return found;
    }
    return null;
  };
  return go(f);
}
/** For a goal that no rule concludes and that has a definition: how to get at what it means. */
function meansMore(w: Work): string {
  if (w.allowed && !w.allowed.has("unfold")) return "";
  const goal = w.state.goal;
  if (goal.tag !== "atom") return "";
  const it = definable(w).find((s) => s.id === goal.pred);
  return it ? ` It has a definition: use "Spell out a definition" with \`${it.shown}\` to see what it means.` : "";
}

function applyRule(w: Work): Applied {
  const goal = w.state.goal;
  const cores = core(w, goal);
  if (!cores.length) {
    const chosen = w.theory.rules.get(w.text("rule") ?? "");
    return wrong("no-rules", `What you want is ${w.show(goal)}. That is not a fact that rules conclude.${(chosen && onceSpelledOut(w, chosen)) || meansMore(w)}`);
  }
  const name = w.text("rule") ?? missing("Choose the rule that concludes what you want.");
  const rule = w.theory.rules.get(name) ?? wrong("unknown-rule", `There is no rule named ${name.slice(0, 40)} here.`);
  const about = cores.filter((c) => c.fact.pred === rule.conclusion.pred);
  if (!about.length) wrong("conclusion-differs", `What you want is ${w.show(goal)}. ${rule.name} is not a rule about that. It concludes ${w.show(rule.conclusion)}.${onceSpelledOut(w, rule)}`);
  for (const { r, fact, found, loose } of fitRule(w, rule)) {
    // What the goal does not settle has to be told.
    const terms = w.list("terms");
    if (terms.length > loose.length) wrong("too-many-terms", loose.length ? `${rule.name} leaves only ${loose.length} ${loose.length === 1 ? "thing" : "things"} to choose here.` : `What you want already settles everything in ${rule.name}, so there is nothing to fill in.`);
    const told = new Map(
      loose.map(([x, sort], i): [string, Tm] => {
        const text = terms[i] ?? missing(`${rule.name} also needs a ${w.theory.sorts.get(sort)?.one ?? sort} for \`${x.slice(1)}\`, which is not settled by what you want. Say which.`);
        return [x, w.readTerm(text, sort)];
      }),
    );
    const put = <E extends Formula | Tm>(e: E): E => substAll(told, substAll(found, e));
    const conclusion = put(r.conclusion);
    // The solving above only made a suggestion; this comparison is what counts.
    const exact = same(conclusion, put(fact));
    if (!(exact || sameByValue(w, conclusion, put(fact))) || [...freeVars(conclusion)].some((x) => rank(x) > 0)) continue;
    const premises = r.premises.map(put);
    const plain = same(conclusion, goal);
    // Where the goal has a value in place of `b ◁ x`, the reader sees both.
    const lead = plain ? "" : exact ? `We show ${w.show(conclusion)}. ` : `Worked out, ${w.show(conclusion)} is ${w.show(put(fact))}. `;
    return {
      subgoals: each(w, premises),
      say: `${lead}${premises.length ? `By the rule ${rule.name}, it is enough to show ${listed(premises.map((p) => w.show(p)))}.` : `This is what the rule ${rule.name} says.`}`,
    };
  }
  const later = onceSpelledOut(w, rule);
  return wrong("conclusion-differs", `${rule.name} concludes ${w.show(rule.conclusion)}. What you want is ${w.show(goal)}, which does not have that shape${later ? ` yet.${later}` : `.${whyNot(w, rule)}`}`);
}

// ---- all of them

const LIST: Move[] = [
  // ---- the goal
  {
    id: "take",
    title: "Pick any one, to prove a for-all",
    group: "goal",
    works: "want",
    summary: "To show something for every x, take one x about which nothing is known, and show it for that x.",
    fields: [{ name: "names", kind: "names", label: "Call it", optional: true, hint: "Several names take several for-alls at once." }],
    fits: (w) => wants(w, "all"),
    apply(w) {
      const names = w.list("names");
      if (!wants(w, "all")) return wrong("goal-shape", `What you want is ${w.show(w.state.goal)}. That does not start with a for-all.`);
      const e = enter(w, w.state, (f, n) => (f.tag === "all" && n < Math.max(1, names.length) ? (names[n] ?? null) : false));
      if (e.vars.length < names.length) wrong("too-many-names", `What you want starts with ${e.vars.length === 1 ? "one for-all" : `${e.vars.length} for-alls`}, but you gave ${names.length} names.`);
      return one(e.state, `${entered(w, e)} We must show ${w.show(e.state.goal)}.`);
    },
  },
  {
    id: "assume",
    title: "Assume the if-part",
    group: "goal",
    works: "want",
    summary: "To show an if-then, assume the if-part and show the then-part.",
    said: { not: { title: "Assume it and reach a contradiction", summary: "To show that something is not so, assume that it is. Then look for two facts that clash." } },
    fields: [{ name: "names", kind: "names", label: "Call it", optional: true, hint: "Several names assume several if-parts at once." }],
    fits: (w) => wants(w, "imp") || wants(w, "not"),
    apply(w) {
      const names = w.list("names");
      if (!conditional(w.state.goal)) return wrong("goal-shape", `What you want is ${w.show(w.state.goal)}. That is not an if-then, so it has no if-part to assume.`);
      const e = enter(w, w.state, (f, n) => (f.tag !== "all" && n < Math.max(1, names.length) ? (names[n] ?? null) : false));
      if (e.added.length < names.length) wrong("too-many-names", `What you want has ${e.added.length === 1 ? "one if-part" : `${e.added.length} if-parts`} at its front, but you gave ${names.length} names.`);
      return one(e.state, `${entered(w, e)} ${e.state.goal.tag === "false" ? "We look for a contradiction." : `We must show ${w.show(e.state.goal)}.`}`);
    },
  },
  {
    id: "setup",
    title: "Take everything and assume every if-part",
    group: "goal",
    works: "want",
    summary: "Pick any one thing for each for-all at the front, and assume each if-part, in one go.",
    fields: [],
    pins: "list",
    fits: (w) => wants(w, "all") || wants(w, "imp"),
    apply: pinned("list", (w, start) => {
      start(0);
      const e = enter(w, w.state, wholeFront);
      if (e.vars.length + e.added.length === 0) wrong("goal-shape", `What you want is ${w.show(w.state.goal)}. That starts with neither a for-all nor an if-part.`);
      return one(e.state, `${entered(w, e)} We must show ${w.show(e.state.goal)}.`);
    }),
  },
  {
    id: "split",
    title: "Show each part",
    group: "goal",
    works: "want",
    summary: "To show A and B, show A and show B. To show A exactly when B, show each direction.",
    said: { and: { summary: "To show A and B, show A and show B." }, iff: { summary: "To show A exactly when B, show each direction." } },
    fields: [],
    fits: (w) => wants(w, "and") || wants(w, "iff"),
    apply(w) {
      const g = w.state.goal;
      if (g.tag === "and") return { subgoals: each(w, chainOf(g)), say: "We show each part in turn." };
      if (g.tag === "iff") return { subgoals: each(w, [imp(g.left, g.right), imp(g.right, g.left)]), say: "We show the two directions in turn." };
      return wrong("goal-shape", `What you want is ${w.show(g)}. That is not made of two parts that both have to be shown.`);
    },
  },
  {
    id: "choose",
    title: "Choose a side",
    group: "goal",
    works: "want",
    summary: "To show A or B, it is enough to show one of them. Choose which.",
    fields: [{ name: "side", kind: "choice", label: "Show", choices: ["left", "right"] }],
    fits: (w) => wants(w, "or"),
    apply(w) {
      const g = w.state.goal;
      if (g.tag !== "or") return wrong("goal-shape", `What you want is ${w.show(g)}. That is not an "or", so there are no sides to choose from.`);
      const side = w.text("side") ?? missing("Choose the left or the right side.");
      if (side !== "left" && side !== "right") wrong("unknown-choice", "Choose either the left or the right side.");
      const goal = side === "left" ? g.left : g.right;
      return one(w.state_({ goal }), `We show the ${side} side, ${w.show(goal)}.`);
    },
  },
  {
    id: "witness",
    title: "Give an example",
    group: "goal",
    works: "want",
    summary: "To show that something exists, say what it is, and then show that it does what is asked.",
    fields: [{ name: "terms", kind: "terms", label: "Take", hint: "One for each there-exists at the front of what you want." }],
    fits: (w) => wants(w, "ex"),
    apply(w) {
      let goal = w.state.goal;
      if (goal.tag !== "ex") return wrong("goal-shape", `What you want is ${w.show(goal)}. That does not ask for something to exist.`);
      const terms = w.list("terms");
      if (terms.length === 0) missing(`Say what to take for \`${goal.v}\`.`);
      const said: string[] = [];
      for (const text of terms) {
        if (goal.tag !== "ex") return wrong("too-many-terms", `What you want asks for ${said.length === 1 ? "one thing" : `${said.length} things`}, but you gave ${terms.length}.`);
        const t = w.readTerm(text ?? missing(`Say what to take for \`${goal.v}\`.`), goal.sort);
        // "Take x for x" tells a reader nothing.
        said.push(t.tag === "var" && t.name === goal.v ? w.term(t) : `${w.term(t)} for \`${goal.v}\``);
        goal = substAll(new Map([[goal.v, t]]), goal.body);
        checkSize({ ...w.state, goal });
      }
      return one(w.state_({ goal }), `Take ${listed(said)}. We must show ${w.show(goal)}.`);
    },
  },
  {
    id: "claim",
    title: "Prove a helper fact first",
    group: "goal",
    works: null,
    summary: "State something useful, prove it, and then go on with it as a fact you know.",
    fields: [{ name: "statement", kind: "statement", label: "First show" }, NAME],
    fits: () => true,
    apply(w) {
      const f = w.readStatement(w.text("statement") ?? missing("Write the statement you want to show first."));
      const { state, added } = w.adding(w.state, [{ name: w.text("name"), statement: f, from: "derived" }]);
      return {
        subgoals: [
          { state: w.state_({ goal: f }), key: "the claim", lead: `First we show ${w.show(f)}.` },
          { state, key: "the rest", lead: `So we know ${w.describe(added)}.` },
        ],
        say: "",
      };
    },
  },
  {
    id: "putBack",
    title: "Put a fact back into what you want",
    group: "goal",
    works: "know",
    summary: "Show the same thing with the fact as an if-part at its front. That undoes an assumption that came too early, for example before an induction.",
    fields: [{ name: "givens", kind: "givens", label: "Put back", hint: "In order, if there are several." }],
    fits: (w) => w.state.givens.length > 0,
    apply(w) {
      const names = w.list("givens").filter((x) => x !== null);
      if (!names.length) missing("Choose the fact to put back into what you want.");
      const chosen = names.map((name) => {
        const g = w.known(name);
        return g.cited ? wrong("not-a-given", `\`${g.name}\` is a fact proved earlier. It holds for everything, so it is in nobody's way.`) : g;
      });
      const twice = names.find((x, i) => names.indexOf(x) < i);
      if (twice !== undefined) wrong("given-twice", `You chose ${twice} twice.`);
      const goal = chosen.reduceRight<Formula>((f, g) => imp(g.statement, f), w.state.goal);
      const state = w.state_({ givens: w.state.givens.filter((g) => !names.includes(g.name)), goal });
      return one(state, `We know ${listed(chosen.map(ref))}, so it is enough to show ${w.show(goal)}.`);
    },
  },
  {
    id: "some",
    title: "Name some thing",
    group: "goal",
    works: null,
    summary: "There is always at least one thing of each kind. Give one a name. Nothing else is known about it.",
    fields: [{ name: "sort", kind: "choice", choices: [], label: "Some", optional: true, hint: "Left blank, it is a kind of thing that the statements here speak about." }, NAME],
    fits: (w) => sortsToName(w).length > 0,
    apply(w) {
      const typed = w.text("sort");
      const s = typed === null ? undefined : [...w.theory.sorts.values()].find((s) => [s.name, s.one, s.many].includes(typed));
      if (typed !== null && !s) return wrong("unknown-sort", `There is no kind of thing called \`${typed.slice(0, 40)}\` here.`);
      const sort = s?.name ?? sortsToName(w)[0] ?? missing("Say which kind of thing you want one of.");
      const base = Object.entries(w.theory.metavariables).find(([, x]) => x === sort)?.[0] ?? sort[0]!.toLowerCase();
      const name = w.newVar(w.text("name"), base);
      const one_ = w.theory.sorts.get(sort)!.one;
      return one(w.state_({ vars: [...w.state.vars, { name, sort }] }), `Let \`${name}\` be some ${one_}. There is always at least one.`);
    },
  },

  // ---- the givens
  {
    id: "exact",
    title: "This is already known",
    group: "givens",
    works: "want",
    summary: "What you want is one of the facts you know. Say which.",
    fields: [GIVEN("It is")],
    // The facts of the theory are always there, so they alone are no reason to offer it, unless one of them says just this.
    fits: (w) => w.state.givens.length > 0 || [...w.lemmas.values()].some((l) => [w.state.goal, otherWay(w.state.goal)].some((f) => f && same(l.statement, f))),
    apply(w) {
      const g = w.known(w.text("given"), "Choose the fact that says exactly what you want.");
      const turned = otherWay(w.state.goal);
      if (turned && same(g.statement, turned)) return done(`This is what ${ref(g)} says, read the other way round.`);
      if (!same(g.statement, w.state.goal)) wrong("not-the-goal", `${g.name} says ${w.show(g.statement)}. What you want is ${w.show(w.state.goal)}. ${w.show(g.statement) === w.show(w.state.goal) ? `They look the same, but one is about names and the other about terms.${!w.allowed || w.allowed.has("equal") ? ` One follows from the other: use "It follows from equalities".` : ""}` : "They are not the same statement."}`);
      return done(`This is exactly ${ref(g)}.`);
    },
  },
  {
    id: "use",
    title: "Use a for-all or an if-then",
    group: "givens",
    works: "know",
    summary: "Say which things you use a for-all for, or which fact shows the if-part of an if-then, and learn what follows.",
    said: {
      all: { title: "Use a for-all", summary: "Say which thing you use the for-all for, and learn what it says about that thing." },
      imp: { title: "Use an if-then", summary: "Say which fact shows the if-part of an if-then, and learn its then-part." },
      not: { title: "Use an if-then", summary: "A \"not\" works like an if-then that ends in a contradiction: say which fact shows what it denies." },
      iff: { title: "Use an if-then", summary: "An exactly-when is an if-then in both directions: say which direction you use, and which fact shows its if-part." },
    },
    fields: [GIVEN(), TERMS, FACTS, DIRECTION, NAME],
    // An earlier result can be used here too, but `cite` is the move to offer for that where it can be made.
    fits: (w) => (w.allowed && !w.allowed.has("cite") ? hasKnown : has)(w, (f) => f.tag === "all" || f.tag === "iff" || conditional(f) !== null),
    apply: (w) => useKnown(w, w.known(w.text("given"))),
  },
  {
    id: "cite",
    title: "Use an earlier result",
    group: "givens",
    works: "know",
    summary: "Bring in something proved before, for the particular things you need it for.",
    fields: [{ name: "lemma", kind: "lemma", label: "Use" }, TERMS, FACTS, DIRECTION, NAME],
    fits: (w) => w.lemmas.size > 0,
    apply(w) {
      const name = w.text("lemma") ?? missing("Choose the earlier result.");
      const l = w.lemmas.get(name);
      if (!l) return wrong("unknown-lemma", `There is no earlier result called \`${name.slice(0, 40)}\` that may be used here.`);
      return useKnown(w, { name, statement: l.statement, from: "derived", cited: true });
    },
  },
  {
    id: "enough",
    title: "Work backwards from what you want",
    group: "givens",
    works: "want",
    summary: "When an if-then ends in what you want, it is enough to show its if-part.",
    fields: [{ ...GIVEN(), hint: "A fact you know, or an earlier result." }, TERMS, DIRECTION],
    fits: (w) => has(w, endsIf) || [...w.lemmas.values()].some((l) => endsIf(l.statement)),
    apply: enough,
  },
  {
    id: "apart",
    title: "Take a fact apart",
    group: "givens",
    works: "know",
    summary: "If you know A and B, you know each of them. If you know that something exists, give it a name and keep what is known about it.",
    said: {
      and: { summary: "If you know A and B, you know each of them." },
      ex: { summary: "If you know that something exists, give it a name and keep what is known about it." },
      iff: { summary: "If you know A exactly when B, you know an if-then in each direction." },
    },
    fields: [GIVEN("Take apart"), { name: "names", kind: "names", label: "Call the parts", optional: true, hint: "Left blank, names are chosen for you." }],
    fits: (w) => has(w, (f) => f.tag === "and" || f.tag === "ex" || f.tag === "iff"),
    apply(w) {
      const g = w.given("given", "Choose the fact to take apart.");
      if (!["and", "ex", "iff"].includes(g.statement.tag)) {
        return wrong("given-shape", `${g.name} says ${w.show(g.statement)}. ${g.statement.tag === "or" ? "Only one side of an \"or\" has to hold, so look at each case instead." : "That has no parts to take."}`);
      }
      const names = w.list("names");
      let i = 0;
      const vars = [...w.state.vars];
      const used = new Set(w.names);
      const found: { name: string; sort: string }[] = [];
      const parts: { name: string | null; statement: Formula; from: Given["from"] }[] = [];
      const go = (f: Formula, top: boolean): void => {
        if (f.tag === "and" || (f.tag === "iff" && top)) {
          const [a, b] = f.tag === "and" ? [f.left, f.right] : [imp(f.left, f.right), imp(f.right, f.left)];
          go(a, false);
          go(b, false);
        } else if (f.tag === "ex") {
          const name = w.newVar(names[i++], f.v, used);
          used.add(name);
          vars.push({ name, sort: f.sort });
          found.push({ name, sort: f.sort });
          go(substAll(new Map([[f.v, v(name)]]), f.body), false);
        } else parts.push({ name: names[i++] ?? null, statement: f, from: g.from === "hypothesis" ? "derived" : g.from });
      };
      go(g.statement, true);
      if (i < names.length) wrong("too-many-names", `${g.name} has ${i} parts to name, but you gave ${names.length} names.`);
      const { state, added } = w.adding({ ...w.state, vars, givens: w.state.givens.filter((x) => x.name !== g.name) }, parts);
      return one(state, found.length ? `By ${ref(g)} there ${found.length === 1 ? "is" : "are"} ${listed(found.map((x) => `\`${x.name}\``))} with ${w.describe(added)}.` : `From ${ref(g)} we know ${w.describe(added)}.`);
    },
  },
  {
    id: "cases",
    title: "Look at each case",
    group: "givens",
    works: "know",
    summary: "If you know A or B but not which, show what you want once from A and once from B.",
    fields: [GIVEN("The cases of")],
    fits: (w) => has(w, (f) => f.tag === "or"),
    apply(w) {
      const g = w.given("given", "Choose the fact that says \"or\".");
      if (g.statement.tag !== "or") return wrong("given-shape", `${g.name} says ${w.show(g.statement)}. That is not an "or", so it does not give separate cases.`);
      const sides = flatten("or", g.statement);
      return {
        subgoals: sides.map((statement, i) => ({
          key: `case ${i + 1}`,
          // One side of a hypothesis is what this case supposes, and no longer the hypothesis itself.
          state: w.state_({ givens: w.state.givens.map((x) => (x.name === g.name ? { ...x, statement, from: x.from === "hypothesis" ? "derived" : x.from } : x)) }),
          lead: `Case ${i + 1}: suppose ${g.name}: ${w.show(statement)}.`,
        })),
        say: `By ${ref(g)} there are ${sides.length === 2 ? "two" : sides.length} cases.`,
      };
    },
  },
  {
    id: "contradiction",
    title: "These two cannot both hold",
    group: "givens",
    works: "know",
    summary: "If you know something and also its opposite, this situation cannot happen, and nothing is left to show.",
    fields: [GIVEN("You know"), { name: "other", kind: "given", label: "and also" }],
    fits: (w) => hasKnown(w, (f) => f.tag === "not" || f.tag === "false"),
    apply(w) {
      const a = w.known(w.text("given"), "Choose two facts that say opposite things.");
      if (a.statement.tag === "false") return done(`This is impossible, by ${ref(a)}.`);
      if (differsFromItself(a.statement)) return done(`But ${ref(a)} says that something differs from itself, so this cannot happen.`);
      const b = w.known(w.text("other"), `Choose the fact that says the opposite of ${a.name}.`);
      // `y = x` denies `x ≠ y` as much as `x = y` does.
      const opposite = (x: Formula, y: Formula) => x.tag === "not" && (same(x.body, y) || same(otherWay(x) ?? x, not(y)));
      if (!opposite(a.statement, b.statement) && !opposite(b.statement, a.statement))
        wrong("not-opposite", `${a.name} says ${w.show(a.statement)} and ${b.name} says ${w.show(b.statement)}. Neither is exactly the opposite of the other.${partOf(w, a, b) ?? partOf(w, b, a) ?? ""}`);
      return done(`But ${listed([ref(a), ref(b)])} contradict each other, so this cannot happen.`);
    },
  },

  // ---- equality and numbers
  {
    id: "equal",
    title: "It follows from equalities",
    group: "equality",
    works: "want",
    summary: "What you want follows by replacing things by equal things. This also covers a thing being equal to itself.",
    fields: [{ ...FACTS, label: "Using", hint: "Left blank, everything you know is considered." }],
    fits(w) {
      const g = w.state.goal;
      const differ = (f: Formula) => namesDiffer(w.theory, f);
      if (differ(g) || (g.tag === "false" && has(w, differ))) return has(w, (f) => f.tag === "eq" || differ(f));
      return ["eq", "atom", "false"].includes(g.tag) && (hasKnown(w, (f) => f.tag === "eq") || (g.tag === "eq" && same(g.left, g.right)));
    },
    apply(w) {
      const listedFacts = w.list("facts").filter((x) => x !== null);
      const facts = listedFacts.length ? listedFacts.map((n) => w.known(n)) : w.state.givens;
      const r = followsByEquality(w.theory, facts, w.state.goal);
      if (!r.ok) return wrong("not-by-equality", `What you want is ${w.show(w.state.goal)}. That does not follow just by replacing things by equal things, with ${listedFacts.length ? "the facts you chose" : "what you know"}.`);
      if (followsByEquality(w.theory, facts.filter((f) => r.used.includes(f.name)), falsum).ok) return done(impossibleCase(w, r.used));
      return done(r.used.length ? `This follows from ${refs(w, r.used)}.` : "Both sides are the same.");
    },
  },
  {
    id: "rewrite",
    title: "Replace one side of an equality by the other",
    group: "equality",
    works: "either",
    summary: "If you know that a = b, write b in place of a.",
    fields: [GIVEN("Use the equality"), { ...DIRECTION, label: "Replace", hint: "Forward puts the right side in place of the left side." }, { name: "in", kind: "place", label: "In", optional: true, hint: "In what you want, if left blank." }],
    fits: (w) => hasKnown(w, (f) => f.tag === "eq"),
    apply(w) {
      const g = w.known(w.text("given"), "Choose the equality to use.");
      const e = g.statement;
      if (e.tag !== "eq") return wrong("given-shape", `${g.name} says ${w.show(e)}. That is not an equality.`);
      const [from, to] = w.text("direction") === "backward" ? [e.right, e.left] : [e.left, e.right];
      const r = inPlace(w, g.cited ? null : g.name, (f) => replaceAll(f, from, to));
      if (!r.count) wrong("does-not-occur", `${w.term(from)} does not appear in ${r.where}, so there is nothing to replace.`);
      return one(r.state, `By ${ref(g)}, ${nowSays(w, r)}.`);
    },
  },
  {
    id: "unfold",
    title: "Spell out a definition",
    group: "equality",
    works: "either",
    summary: "Replace a function or a relation by what it is defined to mean.",
    fields: [{ name: "what", kind: "symbols", label: "Spell out" }, { name: "in", kind: "place", label: "In", optional: true, hint: "In what you want, if left blank." }],
    fits: (w) => symbolsToSpellOut(w).length > 0,
    apply(w) {
      const typed = w.list("what").filter((x) => x !== null);
      if (!typed.length) missing("Choose what to spell out.");
      const called = new Map(definable(w).map((s) => [s.id, s.shown]));
      const which = new Set(
        typed.map((x) => {
          const shown = definable(w).find((s) => s.shown === x);
          if (shown) return shown.id;
          const all_ = [...w.theory.fns.values(), ...w.theory.preds.values()];
          const id = x === "=" ? "=" : all_.find((d) => d.name === x || (d.notation.kind !== "around" && symbolsOf(d).includes(x)))?.name;
          if (!id || !definable(w).some((s) => s.id === id)) {
            // Union has no equation of its own: what is in it is said by the definition of ∈.
            const by = id ? w.theory.defs.find((d) => symbolsIn(d.left).has(id) && d.about !== id) : undefined;
            const pred = by && w.theory.preds.get(by.about);
            return wrong("no-definition", `\`${x.slice(0, 40)}\` has no definition to spell out here.${pred ? ` What it means is said by the definition of \`${symbolsOf(pred)[0] ?? pred.name}\`, so spell out \`${symbolsOf(pred)[0] ?? pred.name}\`.` : ""}`);
          }
          return id;
        }),
      );
      const conditions: Conditions = { used: new Set(), open: [] };
      const r = inPlace(w, null, (f) => spellOut(w, which, f, conditions));
      const stuck = conditions.open[0];
      if (!r.count && stuck) wrong("not-settled", notSettled(w, stuck));
      if (!r.count) wrong("nothing-to-unfold", `Nothing in ${r.where} can be spelled out with the definition of ${listed([...which].map((t) => `\`${called.get(t)}\``), "or")}. A function can only be worked out once the shape of what it is applied to is known.`);
      return one(r.state, `By the definition of ${listed([...which].map((t) => `\`${called.get(t)}\``))}${conditions.used.size ? ` and because of ${refs(w, [...conditions.used])}` : ""}, ${nowSays(w, r)}.`);
    },
  },
  {
    id: "arith",
    title: "Simple arithmetic",
    group: "equality",
    works: "want",
    summary: "What you want follows from what you know about numbers by adding, multiplying out and comparing.",
    fields: [{ ...FACTS, label: "Using", hint: "Left blank, everything you know about numbers is considered." }],
    // Facts that no numbers satisfy close the case, whatever is wanted in it.
    fits: (w) => isNumberFact(w.state.goal) || (w.state.givens.some((g) => isNumberFact(g.statement)) && follows(w.state.givens, falsum).ok),
    apply(w) {
      const chosen = w.list("facts").filter((x) => x !== null);
      const facts = chosen.length ? chosen.map((n) => w.known(n)) : w.state.givens;
      if (!isNumberFact(w.state.goal)) {
        // Known facts that no numbers satisfy, such as `k + 1 ≤ 0`, rule the whole case out, whatever is wanted in it.
        const clash = follows(facts, falsum);
        if (clash.ok) return done(`${impossibleCase(w, clash.used).slice(0, -1)}, by simple arithmetic.`);
        return wrong("not-about-numbers", `What you want is ${w.show(w.state.goal)}. That is not a plain comparison of numbers.`);
      }
      const odd = chosen.length ? facts.find((f) => !isNumberFact(f.statement)) : undefined;
      if (odd) wrong("not-about-numbers", `${odd.name} says ${w.show(odd.statement)}, which is not a plain comparison of numbers. Use it first to learn one.`);
      const r = follows(facts, w.state.goal);
      if (!r.ok && stoppedByProduct(facts, w.state.goal))
        return wrong("beyond-arithmetic", `What you want is ${w.show(w.state.goal)}. This move cannot judge an unknown number times an unknown number, such as \`n · n\`, so it cannot tell whether that follows. This does not count as a mistake. If the example is one you gave, try one built with adding.`);
      if (!r.ok) return wrong("not-by-arithmetic", `What you want is ${w.show(w.state.goal)}. That does not follow by simple arithmetic from ${chosen.length ? "the facts you chose" : "what you know"}. Something may have to be spelled out first, or another fact brought in.`);
      if (r.used.length && follows(facts.filter((f) => r.used.includes(f.name)), falsum).ok) return done(`${impossibleCase(w, r.used).slice(0, -1)}, by simple arithmetic.`);
      return done(r.used.length ? `This follows from ${refs(w, r.used)} by simple arithmetic.` : "This is simple arithmetic.");
    },
  },
  {
    id: "injective",
    title: "Same shape, same parts",
    group: "equality",
    works: "know",
    summary: "If two things built in the same way are equal, then their parts are equal.",
    fields: [GIVEN("Look into"), NAME],
    fits: (w) => hasKnown(w, (f) => f.tag === "eq" && bothBuilt(w, f)),
    apply(w) {
      const g = w.known(w.text("given"), "Choose an equality between two things built in the same way.");
      const e = g.statement;
      if (e.tag !== "eq" || !bothBuilt(w, e)) return wrong("given-shape", `${g.name} says ${w.show(e)}. That is not an equality between two things whose shapes are both known.`);
      const [a, b] = [e.left as Built, e.right as Built];
      if (a.name !== b.name) return wrong("shapes-differ", `The two sides of ${g.name} have different shapes, so they can never be equal. Use "Different shapes" instead.`);
      // `λx:T. t` and `λy:S. u` can be the same function with other names and so other bodies: only the types have to be equal.
      const { args: sorts, binds } = w.theory.fns.get(a.name)!;
      const renamed = binds && !same(a.args[binds.name]!, b.args[binds.name]!) ? [binds.name, binds.body] : [];
      const parts = a.args.flatMap((x, i) => (renamed.includes(i) || same(x, b.args[i]!) ? [] : [eq(sorts[i]!, x, b.args[i]!)]));
      if (!parts.length && renamed.length) wrong("nothing-new", `Two functions can be equal although their bound variables have different names, and then their bodies look different too. So ${g.name} tells you nothing here.`);
      if (!parts.length) wrong("nothing-new", `${g.name} says that a thing equals itself, which tells you nothing new.`);
      const { state, added } = w.adding(w.state, parts.map((statement, i) => ({ name: i === 0 ? w.text("name") : null, statement, from: "derived" })));
      return one(state, `The two sides of ${ref(g)} are built in the same way, so their parts are equal: ${w.describe(added)}.`);
    },
  },
  {
    id: "distinct",
    title: "Different shapes",
    group: "equality",
    works: "know",
    summary: "Things built in different ways are never equal. If a fact you know says they are, this situation cannot happen.",
    fields: [GIVEN("It is impossible that")],
    fits: (w) => hasKnown(w, (f) => f.tag === "eq" && w.theory.sorts.get(f.sort)?.constructors != null),
    apply(w) {
      const g = w.known(w.text("given"), "Choose the equality that cannot hold.");
      if (g.statement.tag !== "eq") return wrong("given-shape", `${g.name} says ${w.show(g.statement)}. That is not an equality.`);
      const s = solve(w.theory, [[g.statement.left, g.statement.right]], () => 1);
      if (s.ok) return wrong("may-be-equal", `The two sides of ${g.name} could be equal: nothing in their shapes rules it out.`);
      return done(`But ${ref(g)} says ${w.show(g.statement)}, and ${s.why === "inside" ? "nothing can be a proper part of itself" : `${w.term(s.left)} and ${w.term(s.right)} have different shapes`}. So this cannot happen.`);
    },
  },

  // ---- induction
  {
    id: "induction",
    title: "Induction on how it is built",
    group: "induction",
    works: "want",
    summary: "Show it for each way of building a thing. In each case you may use that it already holds for the parts.",
    saidOf: (s) =>
      s.name === NAT
        ? { title: "Induction on a number", summary: "Show it for 0. Then show it for a number that is one more than another, and use that it already holds for the other." }
        : inductive(s)
          ? { title: `Induction on the structure of ${/^[aeiou]/i.test(s.one) ? "an" : "a"} ${s.one}`, summary: `Show it for each way of building a ${s.one}. In each case you may use that it already holds for the parts.`.replace(/ a (?=[aeiou])/gi, " an ") }
          : undefined,
    fields: [{ name: "on", kind: "variable", label: "On" }, SETUP],
    pins: "cases",
    fits: (w) => variables(w).some((x) => inductive(w.theory.sorts.get(x.sort))),
    apply: pinned("cases", structural),
  },
  {
    id: "strong",
    title: "Induction on a number such as size",
    group: "induction",
    works: "want",
    summary: "Show it for a thing, using that it already holds for everything with a smaller number, such as a smaller size.",
    // Of other things than numbers it is a size, a depth or a count that gets smaller, which the general title says.
    saidOf: (s) => (s.name === NAT ? { title: "Strong induction", summary: "Show it for a number, using that it already holds for every smaller number." } : null),
    fields: [{ name: "on", kind: "variable", label: "On" }, { name: "measure", kind: "term", label: "The number that gets smaller", optional: true, hint: "For a number, it is the number itself if left blank." }, SETUP],
    pins: "list",
    fits: (w) => variables(w).length > 0,
    apply: pinned("list", byMeasure),
  },
  {
    id: "derivation",
    title: "Induction on a derivation",
    group: "induction",
    works: "either",
    summary: "One case for each rule that could have been used last. In each, the claim already holds for what the rule needed.",
    fields: [{ name: "on", kind: "given", label: "On", optional: true, hint: "Left blank, it is the first if-part of what you want that rules conclude. If there is none, it is the one fact you know that rules conclude." }, SETUP],
    pins: "cases",
    fits: (w) => has(w, (f) => derived(w, f)) || frontOf(w.state.goal).some((f) => derived(w, f)),
    apply: pinned("cases", onDerivation),
  },

  // ---- relations
  {
    id: "rule",
    title: "Apply a rule",
    group: "relations",
    works: "want",
    summary: "Conclude what you want by one of the rules, and show what the rule needs. If what you want asks for something to exist or offers a choice, the rule settles that too.",
    fields: [{ name: "rule", kind: "rule", label: "Rule" }, { name: "terms", kind: "terms", label: "Which things do you use it for?", optional: true, hint: "Only for what is not settled yet." }],
    fits: (w) => core(w, w.state.goal).length > 0,
    apply: applyRule,
  },
  {
    id: "inversion",
    title: "Ask which rule gave this fact",
    group: "relations",
    works: "know",
    summary: "Look at a fact that rules conclude, and go through the rules that could have concluded it. Rules of the wrong shape drop out.",
    fields: [GIVEN("Look into")],
    pins: "cases",
    fits: (w) => has(w, (f) => derived(w, f)),
    apply: pinned("cases", inversion),
  },
  {
    id: "forms",
    title: "One case for each shape",
    group: "relations",
    works: "know",
    summary: "Split into one case for each way a thing can be built. There is no induction hypothesis.",
    fields: [{ name: "on", kind: "variable", label: "Split" }],
    pins: "cases",
    fits: (w) => w.state.vars.some((x) => w.theory.sorts.get(x.sort)?.constructors != null),
    apply: pinned("cases", byForm),
  },

  // ---- classical
  {
    id: "byContradiction",
    title: "Suppose it is false and find a contradiction",
    group: "classical",
    works: "want",
    summary: "Suppose what you want is not so, and reach a contradiction. This uses the principle that a statement is either true or false.",
    fields: [NAME],
    fits: (w) => w.state.goal.tag !== "false",
    apply(w) {
      if (w.state.goal.tag === "false") return wrong("goal-shape", "What you want is already a contradiction, so there is nothing to suppose.");
      const { state, added } = w.adding(w.state_({ goal: falsum }), [{ name: w.text("name"), statement: not(w.state.goal), from: "assumed" }]);
      return one(state, `Suppose this were false: ${w.describe(added)}. We look for a contradiction.`);
    },
  },
  {
    id: "either",
    title: "It is so, or it is not",
    group: "classical",
    works: null,
    summary: "Pick any statement and look at two cases: it holds, or it does not. This uses the principle that a statement is either true or false.",
    fields: [{ name: "statement", kind: "statement", label: "Either this holds or not" }, NAME],
    pins: "cases",
    fits: () => true,
    apply: pinned("cases", (w, start) => {
      const f = w.readStatement(w.text("statement") ?? missing("Write the statement that either holds or does not."));
      const way = (statement: Formula, i: number): Subgoal => {
        start(i - 1);
        // `name` is one name for both cases; one of `names` is for its own case and goes first.
        const { state, added } = w.adding(w.state, [{ name: w.pins?.givens[0] ?? w.text("name"), statement, from: "assumed" }]);
        return { key: `case ${i}`, state, lead: `Case ${i}: suppose ${w.describe(added)}.` };
      };
      return { subgoals: [way(f, 1), way(not(f), 2)], say: `Either ${w.show(f)} holds or it does not.` };
    }),
  },
];

/** What to say when the givens themselves clash, so that the goal does not matter. */
const impossibleCase = (w: Work, used: string[]): string => `But ${refs(w, used)} ${used.length === 1 ? "cannot hold" : used.length === 2 ? "cannot both hold" : "cannot all hold"}, so this case cannot happen.`;
/** Advice when one given denies several things together and the other says one of them. */
function partOf(w: Work, a: Given, b: Given): string | null {
  if (a.statement.tag !== "not" || a.statement.body.tag !== "and") return null;
  const parts = chain("and", a.statement.body);
  if (!parts.some((x) => same(x, b.statement))) return null;
  return ` ${a.name} only says that not all of its parts hold, and ${b.name} is just one of them. Show ${w.show(a.statement.body)} first.`;
}
/** The kinds of things that a statement here asks for or speaks about, and of which none has a name yet or can be written down. */
export function sortsToName(w: Work): string[] {
  const out = new Set<string>();
  const visit = (f: Formula): void => {
    if (f.tag === "all" || f.tag === "ex") out.add(f.sort);
    if ("body" in f) visit(f.body);
    else if (f.tag !== "eq" && "left" in f) [f.left, f.right].forEach(visit);
  };
  [w.state.goal, ...w.state.givens.map((g) => g.statement)].forEach(visit);
  const nameable = (sort: string) => w.state.vars.some((x) => x.sort === sort) || [...w.theory.fns.values()].some((f) => f.result === sort && f.args.length === 0);
  return [...out].filter((s) => !nameable(s));
}

/** Whether some way of building a thing of this kind starts from another one of the kind. */
const inductive = (s: Pick<Sort, "name" | "constructors"> | undefined): boolean => !!s?.constructors?.some((c) => c.args.includes(s.name));
type Built = Extract<Tm, { tag: "fn" }>;
const bothBuilt = (w: Work, e: Extract<Formula, { tag: "eq" }>): boolean => [e.left, e.right].every((t) => t.tag === "fn" && w.theory.fns.get(t.name)?.constructor_ === true);
const derived = (w: Work, f: Formula): boolean => f.tag === "atom" && rulesOf(w.theory, f.pred).length > 0;
/** The if-parts at the front of a statement. */
function frontOf(f: Formula): Formula[] {
  const out: Formula[] = [];
  while (f.tag === "all" || f.tag === "imp") {
    if (f.tag === "imp") out.push(f.left);
    f = f.tag === "all" ? f.body : f.right;
  }
  return out;
}
function endsIf(f: Formula): boolean {
  while (f.tag === "all") f = f.body;
  return f.tag === "iff" || conditional(f) !== null;
}
const chainOf = (f: Formula): Formula[] => (f.tag === "and" ? [f.left, ...chainOf(f.right)] : [f]);

/** What induction can be on: the for-alls at the front of the goal, and the variables in use. */
export function variables(w: Work): { name: string; sort: string }[] {
  const out: { name: string; sort: string }[] = [];
  for (let f = w.state.goal; f.tag === "all"; f = f.body) out.push({ name: f.v, sort: f.sort });
  return [...out, ...w.state.vars.filter((x) => !out.some((o) => o.name === x.name))];
}

/** Every move by its id, in the order a picker shows them. */
export const MOVES: ReadonlyMap<string, Move> = new Map(LIST.map((m) => [m.id, m]));
