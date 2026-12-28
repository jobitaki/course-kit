// Names for what a move brings in. The checker chooses names (h1, h2 …) for
// what the student leaves unnamed, and chooses them anew at every check, so a
// change to an early move could give h1 to something else. So a move that can
// be given names is stored with all of them written out.
import { applyMove, freshName, MOVES, pinNames, same, substAll, symbolsToSpellOut, Work, type Formula, type Given, type Problem, type ProofState } from "../core/logic";
import { listArg, tidyArgs, type Args, type ArgValue } from "./tree";

const isIf = (f: Formula): f is Extract<Formula, { tag: "imp" | "not" }> => f.tag === "imp" || f.tag === "not";

/** What to spell out, by the names the page shows: `|A|` for the count that a theory calls "card". */
function calledAsShown(p: Problem, state: ProofState, move: string, args: Args): Args {
  if (move !== "unfold" || !args.what) return args;
  const all = new Map(symbolsToSpellOut(new Work(p.theory, p.lemmas, state, {})).map((x) => [x.id, x.shown]));
  const now = listArg(args.what).map((x) => all.get(x) ?? x);
  return { ...args, what: Array.isArray(args.what) ? now : now.join(", ") };
}

/**
 * The arguments with the names of new things and givens written out.
 * `avoid` holds names that later steps use, which must not come to mean
 * something new. If the move does not work, or something here did not go as
 * foreseen, the arguments come back as they were.
 */
export function withNames(p: Problem, state: ProofState, move: string, raw: Args, avoid: ReadonlySet<string> = new Set()): Args {
  const args = calledAsShown(p, state, move, tidyArgs(raw));
  // Set up, the inductions and the case splits: the checker writes the names of every case itself.
  if (MOVES.get(move)?.pins) return tidyArgs(pinNames(p, state, move, args, avoid) as Args);
  const field = MOVES.get(move)?.fields.find((f) => f.kind === "name" || f.kind === "names");
  if (!field) return args;
  const r = applyMove(p, state, move, args);
  if ("condition" in r || r.subgoals.length === 0) return args;

  const known = new Set(state.givens.map((g) => g.name));
  const typed = listArg(args[field.name]);
  const taken = new Set([...state.vars.map((x) => x.name), ...known, ...p.lemmas.keys(), ...(state.used ?? []), ...typed, ...avoid]);
  /** A name the student typed stays; one the checker chose stays unless a later step uses it for something else. */
  const pick = (name: string): string => {
    const out = typed.includes(name) || !avoid.has(name) ? name : freshName(name, taken);
    taken.add(out);
    return out;
  };
  const newVars = (s: ProofState): string[] => s.vars.slice(state.vars.length).map((x) => x.name);
  const newGivens = (s: ProofState): Given[] => s.givens.filter((g) => !known.has(g.name));

  let value: ArgValue | null = null;
  const after = r.subgoals[0]!.state;
  if (move === "take") value = newVars(after).map(pick);
  else if (move === "assume") {
    // An if-part that was known already gets no second name: its entry stays blank.
    const fresh = newGivens(after);
    const names: string[] = [];
    let f = state.goal;
    while (isIf(f) && names.length < Math.max(1, typed.length)) {
      const given = f.tag === "imp" ? f.left : f.body;
      names.push(fresh[0] && same(fresh[0].statement, given) ? pick(fresh.shift()!.name) : "");
      f = f.tag === "imp" ? f.right : { tag: "false" };
    }
    value = names;
  } else if (move === "apart") {
    const g = state.givens.find((x) => x.name === args.given);
    if (!g) return args;
    const vars = newVars(after);
    const fresh = after.givens.filter((x) => !state.givens.some((y) => y.name === x.name && y !== g && same(y.statement, x.statement)));
    const names: string[] = [];
    const go = (f: Formula, top: boolean): void => {
      if (f.tag === "and") {
        go(f.left, false);
        go(f.right, false);
      } else if (f.tag === "iff" && top) {
        go({ tag: "imp", left: f.left, right: f.right }, false);
        go({ tag: "imp", left: f.right, right: f.left }, false);
      } else if (f.tag === "ex") {
        const x = vars.shift()!;
        names.push(pick(x));
        go(substAll(new Map([[f.v, { tag: "var", name: x }]]), f.body), false);
      } else names.push(fresh[0] && same(fresh[0].statement, f) ? pick(fresh.shift()!.name) : "");
    };
    go(g.statement, true);
    value = names;
  } else {
    // One name: for the thing or the given that a claim, a citation, a use or a supposition brings in.
    const name = r.subgoals.flatMap((s) => [...newVars(s.state), ...newGivens(s.state).map((g) => g.name)])[0];
    value = name === undefined ? null : pick(name);
  }
  if (value === null || (Array.isArray(value) && value.every((x) => !x))) return args;
  const named = tidyArgs({ ...args, [field.name]: value });
  const again = applyMove(p, state, move, named);
  return "condition" in again || again.subgoals.length !== r.subgoals.length ? args : named;
}
