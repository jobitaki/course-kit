// What a move still has to be told: for a form with one box for each thing, or
// for a sentence such as "you still need a given that says …". It says what is
// wanted in each place, and never which answer is the right one.
import { freeVars, NAT, substAll, v, type Formula, type Tm } from "./ast";
import type { Problem } from "./check";
import { core, fitRule, MOVES, openUp, sortsToName, symbolsToSpellOut, variables, type Field, type FieldKind } from "./moves";
import { differsFromItself, MoveError, Work, type MoveArgs, type ProofState } from "./state";
import { match } from "./unify";
import { rulesOf } from "./relations";
import { printTerm, showStatement } from "./print";

export interface Slot {
  /** The argument this fills, and its place there when that is a list. */
  field: string;
  index?: number;
  /** What is wanted: the kind of the field, or for one entry of a list the kind of that entry. */
  kind: FieldKind;
  /** A few plain words, with things in backticks. */
  label: string;
  /** For a thing: its sort, and the variable it is put in for. */
  sort?: string;
  name?: string;
  /** For a given: what it has to say. A variable that nothing has settled yet stands under its own name. */
  statement?: Formula;
  /** Everything that can be chosen, for a field with a short list of possible answers. */
  choices?: { value: string; label: string }[];
  optional: boolean;
  /** Whether something is there. It may still be wrong. */
  filled: boolean;
}

/** What `move` takes in this state, given what is filled in already. Empty for a move that takes nothing. Never throws. */
export function slots(p: Problem, state: ProofState, move: string, args: MoveArgs = {}): Slot[] {
  const m = MOVES.get(move);
  if (!m) return [];
  try {
    const w = new Work(p.theory, p.lemmas, state, args && typeof args === "object" ? args : {}, p.moves);
    return m.fields.flatMap((f) => slotsOf(w, move, f));
  } catch {
    return [];
  }
}

function slotsOf(w: Work, move: string, f: Field): Slot[] {
  const base = { field: f.name, kind: f.kind, label: f.label, optional: f.optional ?? false, filled: w.text(f.name) !== null || w.list(f.name).some((x) => x !== null) || w.flag(f.name) };
  const one = (sort: string) => w.theory.sorts.get(sort)?.one ?? sort;
  const choices = (values: string[], label = (x: string) => x) => [{ ...base, choices: values.map((value) => ({ value, label: label(value) })) }];
  const thing = (i: number, x: { name: string; sort: string }, optional: boolean): Slot => ({ ...base, index: i, kind: "term", sort: x.sort, name: x.name, label: `the ${one(x.sort)} to use for \`${x.name}\``, optional, filled: w.list(f.name)[i] != null });
  switch (f.kind) {
    case "terms":
      if (move === "witness") {
        const out: Slot[] = [];
        for (let g = w.state.goal; g.tag === "ex"; g = g.body) out.push(thing(out.length, { name: g.v, sort: g.sort }, out.length > 0));
        return out;
      }
      if (move === "rule") {
        const rule = w.theory.rules.get(w.text("rule") ?? "");
        const [fit] = rule ? [...fitRule(w, rule)] : [];
        return fit ? fit.loose.map(([x, sort], i) => thing(i, { name: x.slice(1), sort }, false)) : [];
      }
      return instance(w, move).things.map((x) => thing(x.i, x, x.optional));
    case "givens":
      if (move !== "use" && move !== "cite") return [base];
      return instance(w, move).facts.map((statement, i): Slot => {
        const itself = statement.tag === "eq" && printTerm(w.theory, statement.left) === printTerm(w.theory, statement.right);
        return { ...base, index: i, kind: "given", statement, label: `a fact that shows \`${showStatement(w.theory, statement)}\``, optional: true, filled: itself || w.list(f.name)[i] != null };
      });
    case "given": {
      if (move !== "contradiction" || f.name !== "other") return [base];
      const a = statementOf(w, w.text("given"));
      if (!a) return [base];
      // A contradiction needs nothing beside it.
      if (a.tag === "false" || differsFromItself(a)) return [];
      const statement: Formula = a.tag === "not" ? a.body : { tag: "not", body: a };
      return [{ ...base, statement, label: `a fact that says the opposite, \`${showStatement(w.theory, statement)}\`` }];
    }
    case "choice":
      if (move === "some") return choices(sortsToName(w), one);
      if (f.name === "direction" && move !== "rewrite" && !instance(w, move).twoWays) return [];
      return choices(f.choices ?? []);
    case "symbols":
      return [{ ...base, choices: symbolsToSpellOut(w).map((s) => ({ value: s.id, label: s.shown })) }];
    case "variable": {
      const built = (sort: string) => w.theory.sorts.get(sort)?.constructors ?? null;
      const all = move === "forms" ? w.state.vars.filter((x) => built(x.sort)) : variables(w).filter((x) => move !== "induction" || built(x.sort)?.some((c) => c.args.includes(x.sort)));
      return choices(all.map((x) => x.name));
    }
    case "rule":
      return choices([...new Set(core(w, w.state.goal).map((c) => c.fact.pred))].flatMap((pred) => rulesOf(w.theory, pred).map((r) => r.name)));
    case "term":
      return [{ ...base, sort: NAT }];
    case "lemma":
      return choices([...w.lemmas.keys()]);
    case "place": {
      const names = w.state.givens.map((g) => g.name);
      return choices(["goal", "everywhere", ...names]);
    }
    default:
      return [base];
  }
}
const statementOf = (w: Work, name: string | null): Formula | undefined => (name === null ? undefined : (w.state.givens.find((g) => g.name === name)?.statement ?? w.lemmas.get(name)?.statement));

/** The for-alls and if-parts of the statement that `use`, `cite` or `enough` is about, with what is settled already put in. */
function instance(w: Work, move: string): { things: { i: number; name: string; sort: string; optional: boolean }[]; facts: Formula[]; twoWays: boolean } {
  const f = statementOf(w, w.text(move === "cite" ? "lemma" : "given"));
  if (!f) return { things: [], facts: [], twoWays: false };
  const o = openUp(f, w.text("direction"), () => true);
  const holes = new Set(o.holes.map((h) => h.id));
  let found = new Map<string, Tm>();
  o.holes.forEach((h, i) => {
    // One box that cannot be read does not spoil the others.
    if (w.list("terms")[i] == null) return;
    try {
      found.set(h.id, w.readTerm(w.list("terms")[i]!, h.sort));
    } catch (e) {
      if (!(e instanceof MoveError)) throw e;
    }
  });
  const typed = new Set(found.keys());
  const learn = (pattern: Formula, target: Formula | undefined): void => {
    const next = new Map(found);
    if (target && match(pattern, target, holes, next)) found = next;
  };
  if (move === "enough") learn(o.rest, w.state.goal);
  else o.premises.forEach((p, i) => learn(p, statementOf(w, w.list("facts")[i] ?? null)));
  const by = new Map(o.holes.map((h) => [h.id, found.get(h.id) ?? v(h.shown)]));
  return {
    // Working backwards, what the goal settles is not asked for.
    things: o.holes.flatMap((h, i) => (move === "enough" && found.has(h.id) && !typed.has(h.id) ? [] : [{ i, name: h.shown, sort: h.sort, optional: move !== "enough" || !o.premises.some((p) => freeVars(p).has(h.id)) }])),
    facts: o.premises.map((p) => substAll(by, p)),
    twoWays: hasIff(f),
  };
}
function hasIff(f: Formula): boolean {
  while (f.tag === "all" || f.tag === "imp") f = f.tag === "all" ? f.body : f.right;
  return f.tag === "iff";
}
