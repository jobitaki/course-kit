// The form of a move: which boxes it has, given the state and what has been
// filled in so far. A statement with two for-alls and one if-part gets two
// boxes for things and one for a given. Pure functions, no React.
import { freeVars, movesThatFit, MOVES, same, SIMILAR, slots, symbolsToSpellOut, variables, Work, printTerm, type Field, type Formula, type Move, type Problem, type ProofReport, type ProofState, type Slot, type Step, type Tm } from "../core/logic";
import { isNumberFact } from "../core/logic/numbers";
import { substAll } from "../core/logic/ast";
import { match, solve } from "../core/logic/unify";
import type { Args } from "./tree";
import { listArg, textArg, type ArgValue, type Path } from "./tree";
import { sortsOf } from "./setup";
import { caseName, cap, GROUPS, show, spelledOut, stepAt, type PickerGroup } from "./words";
import { withNames } from "./names";

export interface Option {
  value: string;
  text: string;
  /** Shown as a statement or term. */
  code?: string;
  /** For a fact: whether it has the shape that the box wants. That is a matter of form, and does not say that it is the right one. */
  likely?: boolean;
}
export interface Box {
  /** Unique in the form: the field's name, with its place in a list. */
  id: string;
  /** The argument it fills, and the place in it when that is a list. */
  name: string;
  index?: number;
  kind: "given" | "pick" | "several" | "name" | "term" | "statement" | "toggle";
  label: string;
  hint?: string;
  optional: boolean;
  options?: Option[];
  /** For a term: the sort of thing wanted. */
  sort?: string;
  placeholder?: string;
  /** For a fact: what it has to show is a comparison of numbers, which may follow by itself. */
  arithmetic?: boolean;
  /** Changing it changes what the step brings in, and the names for that are not in the form. */
  renames?: boolean;
}

const oneOf = (p: Problem, sort: string): string => p.theory.sorts.get(sort)?.one ?? sort;
const work = (p: Problem, s: ProofState, args: Args = {}): Work => new Work(p.theory, p.lemmas, s, args);
const givenOptions = (p: Problem, s: ProofState): Option[] => s.givens.map((g) => ({ value: g.name, text: g.name, code: show(p, g.statement) }));
/** Whether a statement could be an instance of a pattern: a name that nothing here has stands for anything. */
function looksLike(pattern: Formula | Tm, x: Formula | Tm, here: ReadonlySet<string>): boolean {
  if (pattern.tag === "var") return !here.has(pattern.name) || (x.tag === "var" && x.name === pattern.name);
  if (pattern.tag !== x.tag) return false;
  switch (pattern.tag) {
    case "fn":
      return x.tag === "fn" && pattern.name === x.name && pattern.args.every((a, i) => looksLike(a, x.args[i]!, here));
    case "atom":
      return x.tag === "atom" && pattern.pred === x.pred && pattern.args.every((a, i) => looksLike(a, x.args[i]!, here));
    case "false":
      return true;
    case "eq":
    case "and":
    case "or":
    case "imp":
    case "iff": {
      const y = x as typeof pattern;
      return looksLike(pattern.left, y.left, here) && looksLike(pattern.right, y.right, here);
    }
    case "not":
      return looksLike(pattern.body, (x as typeof pattern).body, here);
    case "all":
    case "ex": {
      const y = x as typeof pattern;
      return pattern.sort === y.sort && looksLike(pattern.body, y.body, new Set([...here].filter((n) => n !== pattern.v)));
    }
  }
}
/** Moves whose "given" may also be an earlier result. */
const MAY_CITE = new Set(["enough", "exact", "contradiction", "rewrite"]);

/** The two ways to read an exactly-when, each as the if-then it is. */
function readings(f: Formula | null): { value: string; text: string; code?: Formula }[] {
  let x = f;
  while (x && (x.tag === "all" || x.tag === "imp")) x = x.tag === "all" ? x.body : x.right;
  const iff = x?.tag === "iff" ? x : null;
  const one = (value: string, text: string, left?: Formula, right?: Formula) => (left && right ? { value, text: `${text}:`, code: { tag: "imp" as const, left, right } } : { value, text });
  return [one("forward", "Forward", iff?.left, iff?.right), one("backward", "Backward", iff?.right, iff?.left)];
}

const ruleText = (p: Problem, name: string): string => {
  const r = p.theory.rules.get(name);
  if (!r) return "";
  return r.premises.length ? `if ${r.premises.map((x) => show(p, x)).join(" and ")}, then ${show(p, r.conclusion)}` : show(p, r.conclusion);
};

export function formOf(p: Problem, s: ProofState, move: string, args: Args, earlier: readonly EarlierCase[] = []): Box[] {
  if (move === SIMILAR) {
    return [{ id: "to", name: "to", kind: "pick", label: "It goes just like", optional: false, options: earlier.map((e) => ({ value: textArg(args.to) === e.key ? e.key : e.to, text: cap(caseName(p, e.key)) })) }];
  }
  const m = MOVES.get(move);
  if (!m) return [];
  const w = work(p, s, args);
  const wanted = slots(p, s, move, args);
  const asked = (field: string): Slot[] => wanted.filter((x) => x.field === field);
  const source = (): Formula | null => {
    const name = textArg(args[move === "cite" ? "lemma" : "given"]);
    return s.givens.find((g) => g.name === name)?.statement ?? p.lemmas.get(name)?.statement ?? null;
  };
  const named = (): string => {
    const f = m.fields.find((x) => x.kind === "name" || x.kind === "names");
    if (!f) return "";
    const { [f.name]: _typed, ...rest } = args;
    return listArg(withNames(p, s, move, rest)[f.name]).filter(Boolean).join(", ");
  };

  const here = new Set(s.vars.map((x) => x.name));
  /** "that your `t` …": a word before a statement that still has a blank in it. */
  const loose = (x: Formula): string => {
    const open = [...freeVars(x)].filter((n) => !here.has(n));
    return open.length ? `that, for your ${open.map((n) => `\`${n}\``).join(" and ")}, ` : "";
  };

  const boxes = (f: Field): Box[] => {
    const base = { id: f.name, name: f.name, label: f.label, optional: f.optional ?? false, ...(f.hint ? { hint: f.hint } : {}) };
    switch (f.kind) {
      case "given": {
        // The other side of a contradiction is not asked for when the first given is one by itself.
        if (!asked(f.name).length) return [];
        if (move === "derivation") {
          const about = givenOptions(p, s).filter((o) => {
            const g = s.givens.find((x) => x.name === o.value)!.statement;
            return g.tag === "atom" && (p.theory.preds.get(g.pred)?.rules.length ?? 0) > 0;
          });
          return [{ ...base, kind: "given", options: about }];
        }
        // What the box wants: for the other side of a contradiction the opposite, for a fact that is known already the very kind of statement wanted, else anything the move can work on.
        const opposite = asked(f.name)[0]?.statement;
        const fits = (st: Formula): boolean => {
          if (opposite) return looksLike(opposite, st, here);
          if (move === "exact") return st.tag === s.goal.tag && (st.tag !== "atom" || st.pred === (s.goal as typeof st).pred);
          return movesThatFit(p, { ...s, givens: [{ name: "h", statement: st, from: "given" }] }).some((x) => x.id === move);
        };
        const mark = (o: Option): Option => (fits((s.givens.find((g) => g.name === o.value) ?? p.lemmas.get(o.value))!.statement) ? { ...o, likely: true } : o);
        const own = givenOptions(p, s);
        const facts = MAY_CITE.has(move) ? [...p.lemmas.values()].map((l) => ({ value: l.name, text: `${l.name} (earlier result)`, code: show(p, l.statement) })) : [];
        return [{ ...base, kind: "given", options: [...own, ...facts].map(mark) }];
      }
      case "lemma":
        return [{ ...base, kind: "pick", options: [...p.lemmas.values()].map((l) => ({ value: l.name, text: l.name, code: show(p, l.statement) })) }];
      case "givens": {
        if (move !== "use" && move !== "cite") return [{ ...base, kind: "several", options: givenOptions(p, s) }];
        const st = source();
        if (!st) return [];
        const parts = asked("facts").flatMap((x) => (x.statement ? [x.statement] : []));
        const own = [...givenOptions(p, s), ...[...p.lemmas.values()].map((l) => ({ value: l.name, text: `${l.name} (earlier result)`, code: show(p, l.statement) }))];
        // Without a fact, a for-all still gives something, and so does an exactly-when read one way. A plain if-then gives nothing.
        const bare = move === "cite" || st.tag === "all" ? "Leave this blank to use only the for-all." : st.tag === "iff" ? "Leave this blank to learn only the if-then of the direction you chose." : null;
        // A comparison of numbers may need nobody to show it. The box says so for every one, whether or not it is so here.
        const sums = "Leave this blank if it is simple arithmetic.";
        return parts.map((x, i): Box => {
          const count = isNumberFact(x);
          const hint = count ? sums : i === 0 ? bare : null;
          return { id: `facts.${i}`, name: "facts", index: i, kind: "given", label: `Which fact shows ${loose(x)}\`${show(p, x)}\`?`, optional: i > 0 || bare !== null || count, ...(count ? { arithmetic: true } : {}), options: own.map((o) => (looksLike(x, (s.givens.find((g) => g.name === o.value) ?? p.lemmas.get(o.value))!.statement, here) ? { ...o, likely: true } : o)), ...(hint ? { hint } : {}) };
        });
      }
      case "terms": {
        return asked("terms").map((x, i): Box => {
          const what = oneOf(p, x.sort!);
          const label = move === "rule" ? `Which ${what} do you use for \`${x.name}\` of the rule?` : `Which ${what} do you ${move === "witness" ? "give" : "use"} for \`${x.name}\`?`;
          return { id: `terms.${x.index}`, name: "terms", index: x.index!, kind: "term", label, sort: x.sort!, optional: x.optional, ...(i === 0 && x.optional && move !== "witness" ? { hint: "Leave it blank if the facts you choose below settle it." } : {}) };
        });
      }
      case "term":
        return [{ ...base, kind: "term", sort: "Nat" }];
      case "statement":
        return [{ ...base, kind: "statement" }];
      case "name":
      case "names": {
        const auto = named();
        return [{ ...base, kind: "name", ...(auto ? { placeholder: auto } : {}), hint: auto ? `Left blank, it is \`${auto}\`.${f.kind === "names" ? " Put commas between several names." : ""}` : f.hint }];
      }
      case "choice": {
        if (move === "choose" && s.goal.tag === "or") return [{ ...base, kind: "pick", options: [{ value: "left", text: "Left:", code: show(p, s.goal.left) }, { value: "right", text: "Right:", code: show(p, s.goal.right) }] }];
        if (f.name === "direction" && move !== "rewrite") {
          // Only an "exactly when" can be read in two directions.
          if (!asked("direction").length) return [];
          return [{ ...base, kind: "pick", options: readings(source()).map(({ code, ...o }) => (code ? { ...o, code: show(p, code) } : o)), hint: "Forward if you choose neither." }];
        }
        if (move === "rewrite") {
          const e = source();
          if (e?.tag !== "eq") return [];
          const [a, b] = [printTerm(p.theory, e.left), printTerm(p.theory, e.right)];
          return [{ ...base, hint: undefined, kind: "pick", options: [{ value: "forward", text: "", code: `${a}  by  ${b}` }, { value: "backward", text: "", code: `${b}  by  ${a}` }] }];
        }
        return [{ ...base, kind: "pick", options: (asked(f.name)[0]?.choices ?? []).map((c) => ({ value: c.value, text: cap(c.label) })) }];
      }
      case "variable": {
        const sortOf = (x: string): string => s.vars.find((y) => y.name === x)?.sort ?? variables(w).find((y) => y.name === x)?.sort ?? "";
        return [{ ...base, kind: "pick", options: (asked(f.name)[0]?.choices ?? []).map((c) => ({ value: c.value, text: "", code: `${c.value} (${oneOf(p, sortOf(c.value))})` })) }];
      }
      case "rule":
        return [{ ...base, kind: "pick", options: (asked("rule")[0]?.choices ?? []).map((r) => ({ value: r.value, text: r.value, code: ruleText(p, r.value) })) }];
      case "symbols": {
        return [{ ...base, kind: "several", options: symbolsToSpellOut(w).map((x) => ({ value: x.shown, text: "", code: x.shown })) }];
      }
      case "place":
        return [{ ...base, kind: "given", hint: undefined, options: [{ value: "goal", text: "What you want" }, { value: "everywhere", text: "Everywhere" }, ...givenOptions(p, s)] }];
      case "toggle":
        return [{ ...base, kind: "toggle" }];
      case "case":
        return [];
    }
  };
  const out = m.fields.flatMap(boxes).map((b): Box => (m.pins ? { ...b, renames: true } : b));
  // Which side of an "exactly when" is meant comes before the question which fact shows it.
  return out.sort((a, b) => Number(b.name === "direction" && move !== "rewrite") - Number(a.name === "direction" && move !== "rewrite") || 0).sort((a, b) => rank(a) - rank(b));
}
const rank = (b: Box): number => (b.name === "given" || b.name === "lemma" ? 0 : b.name === "direction" ? 1 : b.kind === "name" ? 3 : 2);

// ---- filling in

export const boxValue = (args: Args, b: Box): string => (b.index === undefined ? textArg(args[b.name]) : (listArg(args[b.name])[b.index] ?? ""));
export function setBox(args: Args, b: Box, value: ArgValue): Args {
  if (b.index === undefined) return { ...args, [b.name]: value };
  const list = [...listArg(args[b.name])];
  while (list.length <= b.index) list.push("");
  list[b.index] = String(value);
  return { ...args, [b.name]: list };
}
/** The names of the cases were written for the step as it was; they are not in the form, and are chosen again. */
function unnamed(args: Args, b: Box): Args {
  const { names, ...rest } = args;
  return names === undefined || !b.renames ? args : rest;
}
/** Another given or result has other for-alls and if-parts: what was filled in for the old one goes. */
export function fillBox(args: Args, b: Box, value: ArgValue): Args {
  const next = setBox(args, b, value);
  if ((b.name === "given" || b.name === "lemma" || b.name === "rule") && textArg(args[b.name]) !== textArg(value)) {
    const { terms: _t, facts: _f, direction: _d, ...rest } = next;
    return unnamed(rest, b);
  }
  return unnamed(next, b);
}

/** The things in a statement (or in several) that can be named on their own: terms of a sort, or all of them with the statements inside. */
export function partsOf(p: Problem, s: ProofState, fs: readonly Formula[], want: { sort?: string; statements?: boolean }, most = 14): string[] {
  const sorts = new Map(s.vars.map((x) => [x.name, x.sort]));
  const found = new Map<string, number>();
  const note = (text: string): void => {
    if (text.length <= 120 && !found.has(text)) found.set(text, (sorts.has(text) ? 0 : 1000) + text.length);
  };
  const free = (e: Formula | Tm, bound: ReadonlySet<string>): boolean => ![...freeVars(e)].some((x) => bound.has(x));
  const term = (t: Tm, bound: ReadonlySet<string>): void => {
    const sort = t.tag === "var" ? (bound.has(t.name) ? undefined : sorts.get(t.name)) : p.theory.fns.get(t.name)?.result;
    if (sort && (want.sort === undefined || sort === want.sort) && free(t, bound)) note(printTerm(p.theory, t));
    if (t.tag === "fn") t.args.forEach((a) => term(a, bound));
  };
  const go = (f: Formula, bound: ReadonlySet<string>): void => {
    if (want.statements && f.tag !== "false" && free(f, bound)) note(show(p, f));
    if (f.tag === "atom") f.args.forEach((t) => term(t, bound));
    else if (f.tag === "eq") [f.left, f.right].forEach((t) => term(t, bound));
    else if (f.tag === "all" || f.tag === "ex") go(f.body, new Set([...bound, f.v]));
    else if (f.tag === "not") go(f.body, bound);
    else if (f.tag !== "false") [f.left, f.right].forEach((x) => go(x, bound));
  };
  for (const x of s.vars) if (want.sort === undefined || x.sort === want.sort) note(x.name);
  fs.forEach((f) => go(f, new Set()));
  return [...found].sort((a, b) => a[1] - b[1]).slice(0, most).map(([t]) => t);
}

/** What is typed for the notations of calculi with functions. */
const SIGNS: Record<string, string[]> = { lambda: ["λ", ":"], extend: [",", ":"], substitution: ["[", "↦", "]"], judgment: ["⊢", ":"], binding: [":", "∈"] };
const LOGIC_SIGNS = ["∀", "∃", "¬", "∧", "∨", "⇒", "⇔", "="] as const;
/** Buttons for what is hard to type on a tablet: the signs of the notation and the names of the theory. */
export function symbolsFor(p: Problem, kind: "term" | "statement"): string[] {
  // A sign for a kind of thing that the claim never speaks about would only be in the way.
  const sorts = new Set(sortsOf(p));
  // A state is written with its parts, so what queues and flags are written with is needed wherever states are, and a queue of
  // numbers is written with numbers. (A set gives what is added to it while it is gone through a turn as well.)
  for (const sort of sorts) {
    const made = p.theory.sorts.get(sort)?.constructors ?? [];
    for (const { args } of made) if (args.some((a) => a !== "Nat") && (made.length === 1 || args.includes("Nat"))) args.forEach((a) => sorts.add(a));
  }
  const about = (x: { args: readonly string[]; result?: string }): boolean => [...x.args, ...(x.result ? [x.result] : [])].every((t) => sorts.has(t));
  const own = (n: { kind: string; symbols?: string[]; open?: string; close?: string; several?: unknown }): string[] =>
    SIGNS[n.kind] ?? (n.kind === "infix" || n.kind === "constant" ? [n.symbols![0]!].filter((x) => !/^[0-9]+$/.test(x)) : n.kind === "around" ? [n.open!, ...(n.several ? [","] : []), n.close!] : []);
  // Γ is a letter that no keyboard here has.
  const letters = Object.entries(p.theory.metavariables).flatMap(([x, sort]) => (/^[^\x00-\x7f]$/.test(x) && sorts.has(sort) ? [x] : []));
  const fns = [...p.theory.fns.values()].filter(about).flatMap((f) => own(f.notation as never));
  const preds = [...p.theory.preds.values()].filter(about).flatMap((f) => own(f.notation as never));
  return [...new Set(kind === "term" ? ["(", ")", ...letters, ...fns] : [...LOGIC_SIGNS.filter((x) => x !== "=" || sorts.size > 0), "(", ")", ...letters, ...preds, ...fns])];
}

// ---- the picker

export interface Offer {
  move: Move | null;
  id: string;
  group: PickerGroup;
  /** Whether the shape of the goal and the givens allows it. */
  fits: boolean;
}
export interface EarlierCase {
  key: string;
  /** What "just like" names it by: its rule or constructor, which stays when the variables are renamed, or else its key. */
  to: string;
  done: boolean;
  /** Whether any step has been made in it. */
  begun: boolean;
}
/**
 * The cases before this one that "just like" can name: the finished ones, or
 * in an exam every one with a step in it. An exam that offered only the
 * finished ones would say which are right.
 */
export const casesToRepeat = (r: ProofReport, at: Path, exam = false): EarlierCase[] => earlierCases(r, at).filter((e) => (exam ? e.begun : e.done));
/** The cases before this one at the same split. */
export function earlierCases(r: ProofReport, at: Path): EarlierCase[] {
  if (at.length === 0) return [];
  const all = stepAt(r, at.slice(0, -1))?.sub ?? [];
  const done = (s: Step): boolean => s.status === "done" && s.sub.every(done);
  const alone = (about: string): boolean => all.filter((s) => s.about === about).length === 1 && !all.some((s) => s.key === about && s.about !== about);
  return all.slice(0, at[at.length - 1]).flatMap((s) => (s.key !== undefined ? [{ key: s.key, to: s.about !== undefined && alone(s.about) ? s.about : s.key, done: done(s), begun: s.move !== "" || s.auto === true }] : []));
}
/** Moves that no lesson teaches. The checker knows them, but the page offers them only where an exercise names them. */
export const UNTAUGHT: ReadonlySet<string> = new Set(["injective"]);
/** Every move the exercise allows, in the picker's order, with whether it fits here. `about` keeps those that use one given. */
export function offers(p: Problem, s: ProofState, earlier: readonly unknown[], about?: string): Offer[] {
  const g = about === undefined ? undefined : s.givens.find((x) => x.name === about);
  const state = g ? { ...s, givens: [g] } : s;
  // For one fact only what that fact itself can be used for counts, not what an earlier result could do in its place.
  const fit = new Set(movesThatFit(g ? { ...p, lemmas: new Map() } : p, state).map((m) => m.id));
  if (g && !same(g.statement, s.goal)) fit.delete("exact");
  const list: Offer[] = [...MOVES.values()]
    .filter((m) => (p.moves ? p.moves.has(m.id) : !UNTAUGHT.has(m.id)))
    .filter((m) => !g || m.fields.some((f) => f.kind === "given" || f.kind === "place"))
    .map((m) => ({ move: m, id: m.id, group: m.group, fits: fit.has(m.id) }));
  if (!g && (!p.moves || p.moves.has(SIMILAR)) && earlier.length > 0) list.push({ move: null, id: SIMILAR, group: "repeat", fits: true });
  return list.sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
}

/**
 * Whether some fact can be used as things stand: opened, used for a thing, or
 * used because its if-part is known too (or can be worked towards). Only the
 * shapes are looked at. Where none can and a plain fact is wanted, supposing
 * that it is false is what is left.
 */
function givesMore(s: ProofState, fits: ReadonlySet<string>): boolean {
  const known = (f: Formula) => s.givens.some((g) => same(g.statement, f));
  if (known(s.goal)) return true;
  return s.givens.some(({ statement: f }) => {
    if (f.tag === "imp") return known(f.left) || (fits.has("enough") && same(f.right, s.goal));
    if (f.tag === "not") return known(f.body);
    return f.tag !== "atom" && !(f.tag === "eq" && f.sort === "Nat");
  });
}

/** Whether a statement that is known would give `goal` once its if-part is shown: a for-all or an if-then that ends in it. "Not A" ends in ⊥. */
function endsIn(f: Formula, goal: Formula): boolean {
  const holes = new Set<string>();
  let ifs = 0;
  while (f.tag === "all" || f.tag === "imp") {
    if (f.tag === "all") holes.add(f.v);
    else ifs++;
    f = f.tag === "all" ? f.body : f.right;
  }
  return f.tag === "not" && goal.tag === "false" ? true : ifs > 0 && f.tag === goal.tag && match(f, goal, holes, new Map());
}

/** A for-all and if-then taken apart: its if-parts, and the letters that may stand for anything. */
function needs(f: Formula): { ifs: Formula[]; holes: Set<string> } {
  const out = { ifs: [] as Formula[], holes: new Set<string>() };
  while (f.tag === "all" || f.tag === "imp") {
    if (f.tag === "all") out.holes.add(f.v);
    else out.ifs.push(f.left);
    f = f.tag === "all" ? f.body : f.right;
  }
  return out;
}

/**
 * What to do first about a system of parties (a theory in which steps make
 * runs), from what is known there: nothing can be said about a run without an
 * induction, and next to nothing about a step from a state that is only a
 * letter. An earlier result about just these facts comes before both. Empty
 * once an earlier result has given something, and in every theory without
 * runs.
 */
function aboutSystems(p: Problem, s: ProofState): string[] {
  const { preds } = p.theory;
  const isRun = (f: Formula): boolean => f.tag === "atom" && !!preds.get(f.pred)?.runs;
  const states = new Set([...preds.values()].filter((x) => x.runs).map((x) => x.args[0]!));
  if (!states.size || s.givens.some((g) => g.from === "derived")) return [];
  // The whole of what is wanted is what an earlier result gives, once another result is put into its if-part: the strip lemma, from a diamond.
  const whole = (f: Formula): boolean => f.tag === "imp" && [...p.lemmas.values(), ...s.givens].some((x) => same(x.statement, f.left)) && (same(f.right, s.goal) || whole(f.right));
  if ([...p.lemmas.values()].some((l) => whole(l.statement))) return ["cite"];
  const inside = s.givens.some((g) => g.from === "hypothesis");
  const facts = s.givens.map((g) => g.statement);
  const letters = (f: Formula): boolean => f.tag === "atom" && f.args.every((t) => t.tag === "var") && new Set(f.args.map((t) => (t as { name: string }).name)).size === f.args.length;
  /** A step is a fact about two states or more that rules conclude. */
  const isStep = (f: Formula): boolean => {
    const pred = f.tag === "atom" && !isRun(f) ? preds.get(f.pred) : undefined;
    return !!pred?.rules.length && pred.args.filter((x) => states.has(x)).length > 1;
  };
  const known = (f: Formula, holes: Set<string>, among: Formula[]) => among.some((x) => match(f, x, holes, new Map()));
  const lemmas = [...p.lemmas.values()].map((l) => ({ ...needs(l.statement), ends: endsIn(l.statement, s.goal) }));
  if (!inside && facts.some((f) => isRun(f) && letters(f))) return [...(lemmas.some((l) => l.ends || (l.ifs.length === 1 && isRun(l.ifs[0]!) && known(l.ifs[0]!, l.holes, facts))) ? ["cite"] : []), "derivation"];
  // Only a run from a state that is spelled out, such as the start: an induction needs a letter there.
  if (!inside && facts.some(isRun)) return lemmas.some((l) => l.ifs.length === 1 && known(l.ifs[0]!, l.holes, facts.filter(isRun))) ? ["cite"] : [];
  const steps = facts.filter((f) => isStep(f) && f.tag === "atom" && preds.get(f.pred)!.args.some((x, i) => states.has(x) && f.args[i]!.tag === "var"));
  if (!steps.length) return [];
  return [...(lemmas.some((l) => l.ifs.some(isStep) && l.ifs.every((x) => known(x, l.holes, facts))) ? ["cite"] : []), "inversion"];
}

/**
 * For "it is finished, or it can step": whether the state is known well enough
 * to say which. When a rule would fit if a letter in the state were 0, say, or
 * one more than something, the thing to do is to look at what that letter can
 * be; when no rule fits the state whatever its letters are, the state is one
 * that must not be there. Nothing in every theory without runs.
 */
const systems = (p: Problem): boolean => [...p.theory.preds.values()].some((x) => x.runs);
/** Whether a function with equations stands there on something whose shape is known, so that an equation of it can be used. */
function worksOut(p: Problem, f: Formula): boolean {
  const inside = (t: Tm): boolean => {
    if (t.tag !== "fn") return false;
    const fn = p.theory.fns.get(t.name);
    return (!!fn?.equations.length && t.args.some((a) => a.tag === "fn" && p.theory.fns.get(a.name)?.constructor_ === true && p.theory.fns.get(a.name)!.result !== "Nat")) || t.args.some(inside);
  };
  if (f.tag === "eq") return inside(f.left) || inside(f.right);
  return f.tag === "atom" && f.args.some(inside);
}
/**
 * Something known says that a state has no step (or whatever else its definition says with "there is"), and a step from that very state is known too.
 * The two are no opposites to the letter: what is denied has to be stated as a fact of its own first.
 */
function stepsAnyway(p: Problem, s: ProofState): boolean {
  if (!systems(p)) return false;
  const facts = s.givens.map((g) => g.statement);
  return facts.some((n) => {
    if (n.tag !== "not" || n.body.tag !== "atom" || n.body.args.length !== 1 || !spelledOut(p, n.body) || same(n.body, s.goal)) return false;
    const of = printTerm(p.theory, n.body.args[0]!);
    return facts.some((f) => f.tag === "atom" && f.args.length > 1 && !p.theory.preds.get(f.pred)?.runs && printTerm(p.theory, f.args[0]!) === of);
  });
}
function whoCanMove(p: Problem, s: ProofState): "forms" | "byContradiction" | "choose" | null {
  if (s.goal.tag !== "or") return null;
  const { preds, rules } = p.theory;
  const states = new Set([...preds.values()].filter((x) => x.runs).map((x) => x.args[0]!));
  const sides = [s.goal.left, s.goal.right];
  const end = sides.find((f): f is Extract<Formula, { tag: "atom" }> => f.tag === "atom" && f.args.length === 1 && states.has(preds.get(f.pred)!.args[0]!) && preds.get(f.pred)!.rules.length > 0);
  if (!end) return null;
  const own = new Set(s.vars.map((x) => x.name));
  const about = (names: readonly string[]): { sure: boolean; open: boolean } => {
    const out = { sure: false, open: false };
    for (const name of names) {
      const r = rules.get(name)!;
      const from = r.conclusion.args[preds.get(r.conclusion.pred)!.args.findIndex((x) => states.has(x))];
      if (from?.tag !== "fn") continue;
      const mine = substAll(new Map([...freeVars(from)].map((x): [string, Tm] => [x, { tag: "var", name: `?${x}` }])), from);
      const fit = solve(p.theory, [[mine, end.args[0]!]], (x) => (own.has(x) ? 1 : 2));
      if (!fit.ok) continue;
      if ([...fit.subst].some(([x, t]) => own.has(x) && t.tag === "fn")) out.open = true;
      else out.sure = true;
    }
    return out;
  };
  const steps = [...preds.values()].filter((x) => !x.runs && x.args.filter((a) => states.has(a)).length > 1).flatMap((x) => x.rules);
  const [finished, moves] = [about(preds.get(end.pred)!.rules), about(steps)];
  if (finished.sure) return null;
  if (moves.sure) return "choose";
  return finished.open || moves.open ? "forms" : "byContradiction";
}

const MOST_SUGGESTED = 5;
/** Moves that are rarely the next step for a beginner, or that fit almost anywhere: they are not suggested (but see `givesMore`). */
const ASIDE = new Set(["claim", "putBack", "some", "strong", "byContradiction", "either", SIMILAR]);
/**
 * The few moves to show first at a place: those that the shape of what is
 * wanted calls for, and those for what the last step brought in. Only shapes
 * are looked at, never the stored proof, so a suggestion is no hint.
 * `taught`: the moves that the exercise's own lesson has a card for.
 */
export function suggested(p: Problem, s: ProofState, list: readonly Offer[], fresh: ReadonlySet<string> = new Set(), taught: readonly string[] = []): string[] {
  // Where an exercise names them, strong induction and a helper fact stand beside the plain induction, which may lead nowhere.
  const inductive = s.goal.tag === "all" && list.some((o) => o.id === "induction" && o.fits);
  const aside = (id: string): boolean => ASIDE.has(id) && !(p.moves?.has(id) && (id === "strong" || (id === "claim" && inductive)));
  const fits = new Set(list.filter((o) => o.fits && !aside(o.id)).map((o) => o.id));
  const g = s.goal;
  const out: string[] = [];
  const add = (...ids: string[]) => ids.forEach((id) => fits.has(id) && !out.includes(id) && out.push(id));
  const built = (f: Formula): boolean => f.tag === "eq" && [f.left, f.right].every((t) => t.tag === "fn" && p.theory.fns.get(t.name)?.constructor_ === true);
  const byRules = (f: Formula): boolean => f.tag === "atom" && (p.theory.preds.get(f.pred)?.rules.length ?? 0) > 0;
  const number = (f: Formula): boolean => (f.tag === "eq" && f.sort === "Nat") || (f.tag === "atom" && ["≤", "<"].includes(f.pred));
  const news = s.givens.filter((x) => fresh.has(x.name)).map((x) => x.statement);

  // Two known facts are opposites: that ends the place, whatever is wanted there.
  const clash = s.givens.some((x) => x.statement.tag === "not" && s.givens.some((y) => same(y.statement, (x.statement as Extract<Formula, { tag: "not" }>).body)));
  if (clash || s.givens.some((x) => x.statement.tag === "false")) add("contradiction");
  if (s.givens.some((x) => same(x.statement, g))) add("exact");
  // What is new and comes in parts is opened first: that loses nothing.
  for (const f of news) {
    if (f.tag === "and" || f.tag === "ex") add("apart");
    else if (f.tag === "or") add("cases");
    else if (built(f)) add(f.tag === "eq" && f.left.tag === "fn" && f.right.tag === "fn" && f.left.name !== f.right.name ? "distinct" : "injective");
  }
  add(...aboutSystems(p, s));
  if (p.moves?.has("claim") && !clash && stepsAnyway(p, s) && list.some((o) => o.id === "claim" && o.fits)) out.push("claim");
  const next = whoCanMove(p, s);
  if (next === "byContradiction") {
    // Neither side can be shown here, so the case has to be impossible: what is known about numbers says so, or will when it is worked out.
    add("arith");
    if (!out.includes("arith") && s.givens.some((x) => number(x.statement) && worksOut(p, x.statement))) add("unfold");
  }
  if (next === "byContradiction" && list.some((o) => o.id === next && o.fits)) out.push(next);
  else if (next) add(next);
  if (g.tag === "atom" && !byRules(g) && !number(g) && !spelledOut(p, g) && list.some((o) => o.id === "byContradiction" && o.fits) && !clash && !givesMore(s, fits)) out.push("byContradiction");
  switch (g.tag) {
    case "all":
    case "imp":
      // Induction has to come before the things are taken, so it stands beside taking them.
      // Where there is a fact to do induction on, taking only the first things is likelier to help than the two repairs.
      add("setup", "derivation", "induction", ...(fits.has("derivation") ? ["take"] : []), "strong", ...(inductive ? ["claim"] : []), "take", "assume");
      break;
    case "not":
      add("assume", ...(g.body.tag === "eq" ? ["equal"] : []));
      break;
    case "and":
    case "iff":
      add("split");
      break;
    case "or":
      add("rule", "choose");
      break;
    case "ex":
      add("rule", "witness");
      break;
    case "false":
      add("contradiction", ...(s.givens.some((x) => number(x.statement)) ? ["arith"] : []));
      break;
    case "eq":
    case "atom":
      // In a system of parties a number is mostly about the parts of a state that stands there written out.
      if (spelledOut(p, g) || (number(g) && systems(p) && worksOut(p, g))) add("unfold");
      add("rule", ...(number(g) ? ["arith"] : []), "equal");
  }
  // Something known, or a result of its own that the exercise lets one use, ends in what is wanted.
  const [near, far] = [s.givens.some((x) => endsIn(x.statement, g)), [...p.lemmas.values()].some((x) => endsIn(x.statement, g))];
  if (g.tag !== "all" && g.tag !== "imp" && (near || far)) add(...(far ? ["cite"] : []), "enough");
  // Something known is of the kind that is wanted: worth a look whether it is the very thing.
  const akin = s.givens.some((x) => x.statement.tag === g.tag && (g.tag !== "atom" || (x.statement as typeof g).pred === g.pred));
  if (g.tag !== "all" && g.tag !== "imp") {
    for (const f of news) {
      if (f.tag === "eq") add("rewrite");
      else if (f.tag === "all" || f.tag === "imp" || f.tag === "iff" || f.tag === "not") add("use");
      else if (byRules(f)) add("inversion");
    }
    add("cite", "use", "cases", "apart", "unfold", "rewrite", "inversion", "forms", ...(akin ? ["exact"] : []), "enough");
  }
  const first = (out.length ? out : [...fits]).slice(0, MOST_SUGGESTED);
  // What the lesson has just taught is never behind "Other moves": it takes the place of the least likely ones.
  const own = list.filter((o) => o.fits && taught.includes(o.id)).map((o) => o.id);
  const missing = own.filter((id) => !first.includes(id));
  const room = Math.max(0, MOST_SUGGESTED - missing.length);
  while (missing.length && first.length > room) {
    const others = first.filter((id) => !own.includes(id));
    if (!others.length) break;
    first.splice(first.lastIndexOf(others.at(-1)!), 1);
  }
  return [...first, ...missing];
}

/** A step with what can be filled in without choosing: the only given of the right shape. */
export function openDraft(p: Problem, s: ProofState, move: string, about?: string, suggest = true): { move: string; args: Args } {
  const f = MOVES.get(move)?.fields.find((x) => x.kind === "given");
  if (about !== undefined) {
    const place = MOVES.get(move)?.fields.find((x) => x.kind === "place");
    return { move, args: f ? { [f.name]: about } : place ? { [place.name]: about } : {} };
  }
  if (!suggest || !f || f.optional || move === "exact" || move === "enough") return { move, args: {} };
  const fit = s.givens.filter((g) => movesThatFit(p, { ...s, givens: [g] }).some((m) => m.id === move));
  return { move, args: fit.length === 1 ? { [f.name]: fit[0]!.name } : {} };
}
