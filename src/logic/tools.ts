// The tools of a course on proofs: a tool may be one move of the proof
// builder, and the shapes of a place in a proof say which cards help there.
// No React.
import { MOVES, same, SIMILAR_MOVE, type Formula, type Theory, type Tm, type Works } from "../core/logic";
import { freeVars, NAT } from "../core/logic/ast";
import { isNumberFact } from "../core/logic/numbers";
import type { Sort } from "../core/logic/theory";
import { perCourse } from "../course/current";
import type { ToolSupport } from "../course/plugin";
import type { Section, Shape, Tool } from "../course/types";
import { theories } from "./options";

/** The title the proof builder gives a move, or "" when it has no such move. */
export const moveTitle = (id: string): string => (id === SIMILAR_MOVE.id ? SIMILAR_MOVE.title : (MOVES.get(id)?.title ?? ""));
/** Every kind of thing that the course speaks of. */
const kinds = perCourse((): Sort[] => theories().flatMap((t) => [...t.sorts.values()]));
/** Every title a move is shown under: some follow the shape of what they work on, or the kind of thing. */
export const moveTitles = (id: string): string[] => [...new Set([moveTitle(id), ...Object.values(MOVES.get(id)?.said ?? {}).map((x) => x.title ?? ""), ...kinds().flatMap((s) => MOVES.get(id)?.saidOf?.(s)?.title ?? [])].filter(Boolean))];
/** The title of the tool's move, or "" when the tool is not one move. Of a move with two titles, the one that the card is named after. */
export const toolMoveTitle = (tool: Pick<Tool, "move" | "name">): string => (tool.move ? (moveTitles(tool.move).find((t) => t === tool.name) ?? moveTitle(tool.move)) : "");

/** What a move of the proof builder works on: "want", "know" or "either"; null for one that needs neither and brings in something new. */
export const moveWorks = (id: string): Works | null => (id === SIMILAR_MOVE.id ? SIMILAR_MOVE.works : (MOVES.get(id)?.works ?? null));
/**
 * What a tool works on. A tool that is a move works on what the move works on, whatever fact calls for it: an if-then you know may call for
 * working backwards, and it is what you want that changes. A card for one use of a move that can be pointed at either ("Take any element")
 * says which; a card named as the move is, or for a move that is pointed at one thing by way of another, stands for all of it. A tool that is no
 * move, or whose move needs neither, works on the side its card names. Null for a way of working, such as "Write the two lists".
 */
export function toolWorks(tool: Pick<Tool, "move" | "name" | "side">): Works | null {
  const side = tool.side === "any" ? null : tool.side;
  const move = tool.move ? moveWorks(tool.move) : null;
  if (move !== "either") return move ?? side;
  const fields = MOVES.get(tool.move!)!.fields.map((f) => f.kind);
  return moveTitles(tool.move!).includes(tool.name) || (fields.includes("given") && fields.includes("place")) ? move : (side ?? move);
}
/** The moves that a lesson teaches: those its own cards name. */
export const movesTaughtIn = (section: Pick<Section, "blocks">): string[] => [...new Set(section.blocks.flatMap((b) => (b.kind === "tool" && b.tool.move ? [b.tool.move] : [])))];

/** Every shape, in the order in which the tools for a place are listed: the more a shape says about what to do, the sooner. */
const ORDER: readonly Shape[] = [
  "known", "earlier-case", "set-equality", "subset", "member", "step", "run", "reachable", "by-rules", "and", "or", "imp", "iff", "names-differ", "not", "ex", "all-numbers", "all-built", "all-measured", "all-runs", "all-derived", "all",
  "function", "defined", "number", "a-number", "a-built-thing", "equality", "plain", "earlier-result", "helper", "to-judge",
];

/** Whether a word or sign has a definition to spell out. The definitions of `≤` and `<` do not count: simple arithmetic knows them. */
const hasDefinition = (t: Theory, about: string): boolean => t.defs.some((d) => d.about === about) && about !== "≤" && about !== "<";
const isBuilt = (t: Theory, sort: string): boolean => sort !== NAT && !!t.sorts.get(sort)?.constructors;

/** Whether a for-all at the front is over things that no rules build and that some function gives a number: `rank(a)`. */
function isMeasured(t: Theory, f: Formula): boolean {
  if (f.tag !== "all") return false;
  const { sort } = f;
  const bare = sort !== NAT && !isBuilt(t, sort) && [...t.fns.values()].some((fn) => fn.result === NAT && fn.args.length === 1 && fn.args[0] === sort);
  return bare || isMeasured(t, f.body);
}

/** Whether a function with equations is used on something that an equation is for: `size(succ t1)`, and not `size(t)`. */
function givesWay(t: Theory, f: Formula): boolean {
  const inTerm = (x: Tm): boolean => {
    if (x.tag === "var") return false;
    const fn = t.fns.get(x.name);
    // What is computed by itself (`+`, `∪`) is not spelled out; a substitution is, though the model can compute it too.
    const spelled = !!fn && fn.equations.length > 0 && (!fn.compute || fn.notation.kind === "substitution");
    return (spelled && x.args.some((a) => a.tag === "fn" && (t.fns.get(a.name)?.constructor_ ?? false))) || x.args.some(inTerm);
  };
  if (f.tag === "atom") return f.args.some(inTerm);
  if (f.tag === "eq") return inTerm(f.left) || inTerm(f.right);
  // Under a for-all or behind an "if" it is not yet at hand.
  return f.tag === "not" ? givesWay(t, f.body) : f.tag === "and" || f.tag === "or" ? givesWay(t, f.left) || givesWay(t, f.right) : false;
}

/** The kinds of things that the steps of a system lead between; none in a theory without runs. */
const statesOf = (t: Theory): Set<string> => new Set([...t.preds.values()].filter((p) => p.runs).map((p) => p.args[0]!));
/** Whether a theory is about parties that run side by side, or wait for each other. */
const aboutParties = (t: Theory): boolean => statesOf(t).size > 0 || t.preds.has("waitsfor");
/** Whether a statement is about a system of parties: a step, a run, or that a state is reachable. */
function aboutSystem(t: Theory, f: Formula): "step" | "run" | "reachable" | null {
  const p = f.tag === "atom" ? t.preds.get(f.pred) : undefined;
  if (!p) return null;
  if (p.runs) return p.args.length > 1 ? "run" : "reachable";
  const states = statesOf(t);
  return p.args.filter((x) => states.has(x)).length > 1 ? "step" : null;
}
/** Whether rules conclude a fact from others of its own kind, so that there can be an induction on how it was derived. */
const buildsUp = (t: Theory, f: Formula): boolean => f.tag === "atom" && (t.preds.get(f.pred)?.rules ?? []).some((r) => t.rules.get(r)!.premises.some((p) => p.tag === "atom" && p.pred === f.pred));

/** What a statement is like. It looks at the outermost sign, at the relation and at the kinds of things, never at how it is written. */
export function shapesOf(t: Theory, f: Formula): Set<Shape> {
  const out = new Set<Shape>();
  if (givesWay(t, f)) out.add("function");
  if (f.tag !== "false" && isNumberFact(f)) out.add("number");
  switch (f.tag) {
    case "false":
      break;
    case "all":
      out.add("all");
      // Induction may be on any of the things that the for-alls at the front speak of.
      for (let g: Formula = f; g.tag === "all"; g = g.body) {
        if (g.sort === NAT) out.add("all-numbers");
        else if (isBuilt(t, g.sort)) out.add("all-built");
      }
      for (let g: Formula = f; g.tag === "all" || g.tag === "imp"; g = g.tag === "all" ? g.body : g.right) {
        if (g.tag !== "imp") continue;
        if (buildsUp(t, g.left)) out.add("all-derived");
        if (["run", "reachable"].includes(aboutSystem(t, g.left) ?? "")) out.add("all-runs");
      }
      break;
    case "eq":
      out.add("equality");
      if (t.sorts.get(f.sort)?.setsOf) out.add("set-equality");
      if (hasDefinition(t, `=${f.sort}`)) out.add("defined");
      break;
    case "atom":
      if (f.pred === "⊆") out.add("subset");
      if (f.pred === "∈" && f.args[1]!.tag === "fn") out.add("member");
      if (t.preds.get(f.pred)?.rules.length) out.add("by-rules");
      const system = aboutSystem(t, f);
      if (system) out.add(system);
      // Being in a set given by a letter has nothing to spell out.
      if (hasDefinition(t, f.pred) && !(f.pred === "∈" && f.args[1]!.tag === "var")) out.add("defined");
      if (!out.size) out.add("plain");
      break;
    default:
      out.add(f.tag);
      if (f.tag === "not" && f.body.tag === "eq" && t.sorts.get(f.body.sort)?.names) out.add("names-differ");
      // "Not", of a word with a definition: what is denied can be spelled out.
      if (f.tag === "not" && shapesOf(t, f.body).has("defined")) out.add("defined");
  }
  return out;
}

/** What stands at a place of a proof, or a statement to be judged. */
export interface PlaceAtHand {
  theory: Theory;
  want: Formula;
  know: readonly Formula[];
  vars?: readonly { name: string; sort: string }[];
  /** The moves the exercise allows; all when null or left out. */
  moves?: ReadonlySet<string> | null;
  /** Whether results proved before may be cited. */
  results?: boolean;
  /** Whether an earlier case can be repeated. */
  earlier?: boolean;
  /** The statement is to be judged true or false, not proved. */
  judge?: boolean;
  /** The id of the lesson that the exercise belongs to. */
  lesson?: string;
  /** The names of the earlier results that may be cited. */
  lemmas?: readonly string[];
  /** The moves that the page puts first at this place, the likeliest first. */
  first?: readonly string[];
}
/** The shapes of a place, wanted and known. It goes by what the student can see and by nothing else. */
export function shapesAt(p: PlaceAtHand): { want: Set<Shape>; know: Set<Shape> } {
  if (p.judge) return { want: new Set(["to-judge"]), know: new Set() };
  const want = shapesOf(p.theory, p.want);
  const know = new Set(p.know.flatMap((f) => [...shapesOf(p.theory, f)]));
  // An exactly-when that is known is used as the if-then it is in one of its directions.
  if (know.has("iff")) know.add("imp");
  // Where no induction is on offer, a for-all over numbers is one like any other.
  if (p.moves && !["induction", "strong", "derivation"].some((m) => p.moves!.has(m))) for (const x of ["all-numbers", "all-built", "all-derived", "all-runs"] as const) want.delete(x);
  if (p.moves && !p.moves.has("derivation")) for (const x of ["all-derived", "all-runs"] as const) want.delete(x);
  // Such things have no induction of their own, so only where the exercise names strong induction can their number carry one.
  if (p.moves?.has("strong") && isMeasured(p.theory, p.want)) want.add("all-measured");
  // Known numbers can clash too, and arithmetic finds that.
  if (p.want.tag === "false" && know.has("number")) want.add("number");
  if (p.know.some((f) => same(f, p.want))) want.add("known");
  if (p.moves?.has("claim")) want.add("helper");
  if (p.earlier) want.add("earlier-case");
  if (p.results) know.add("earlier-result");
  // An induction hypothesis speaks of smaller ones: nothing is known of the thing itself by it.
  const about = new Set(p.know.flatMap((f) => (f.tag === "all" ? [] : [...freeVars(f)])));
  // The parts of a state are the exception: that it is reachable does not say what they are.
  const system = statesOf(p.theory).size > 0;
  for (const x of p.vars ?? []) if (system || !about.has(x.name)) {
    if (x.sort === NAT) know.add("a-number");
    else if (isBuilt(p.theory, x.sort)) know.add("a-built-thing");
  }
  return { want, know };
}

/** The ways out of a case that cannot be: the page suggests them by what is known, whatever shape is wanted. */
const CASE_CLOSERS = ["arith", "unfold", "byContradiction"];
/** The moves that any for-all calls for, whatever it is about. */
const GENERAL_MOVES = ["take", "strong", "induction"];
/** The bare name of a result: the card `the-helper-lemma` is about the earlier result `helper`, and `the-halves-lemma` about `halves` and `halves-from-parts`. */
export const resultName = (id: string): string => id.replace(/^the-/, "").replace(/-lemma$/, "").replace(/-from-.*$/, "");
/**
 * The tools for a place. First the cards of the exercise's own lesson, which
 * the exercise is there to practise, then one card for each move that the page
 * puts first, those for the earlier results at hand, and then the others by
 * shape, for what is wanted before what is known. A card whose move the exercise does not offer is left out.
 * A lesson's own card to look things up on (`reference`) comes last, except where its result is at hand: there it
 * says what can be cited next, so it stands right after the card for citing, or with the results. No card is listed twice.
 */
export function toolsForPlace<T extends { tool: Tool; section?: { id: string } }>(entries: readonly T[], place: PlaceAtHand): T[] {
  const offered = entries.filter((e) => !e.tool.move || !place.moves || place.moves.has(e.tool.move));
  const shapes = byShape(offered, place);
  const mine = offered.filter((e) => place.lesson !== undefined && e.section?.id === place.lesson);
  const own = mine.filter((e) => !e.tool.reference);
  const lookUp = mine.filter((e) => e.tool.reference);
  const aboutResult = (e: T) => place.lemmas?.some((l) => resultName(l) === resultName(e.tool.id)) ?? false;
  const next = [...(place.first ?? []), ...(place.earlier ? [SIMILAR_MOVE.id] : [])]
    .flatMap((move) => (own.some((e) => e.tool.move === move) ? [] : (shapes.find((e) => e.tool.move === move) ?? (aboutParties(place.theory) && CASE_CLOSERS.includes(move) ? offered.find((e) => e.tool.move === move) : undefined) ?? [])))
    // Where a result can be cited, what the lesson says of it goes with the card for citing.
    .flatMap((e) => (e.tool.move === "cite" ? [e, ...lookUp.filter(aboutResult)] : [e]));
  const results = offered.filter(aboutResult);
  const { want } = shapesAt(place);
  if (aboutParties(place.theory) && (want.has("all") || want.has("imp"))) {
    // About a system of parties the general cards for a for-all are true to its shape and of little help. Before them come what a
    // lesson without another card has to say, and the cards for a claim about every run or every reachable state. Where results
    // are given, that they are there to be used comes first of all.
    const special = [...(own.length ? [] : lookUp), ...(want.has("all-runs") ? shapes.filter((e) => e.tool.on?.want?.includes("all-runs")) : [])];
    const general = next.findIndex((e) => GENERAL_MOVES.includes(e.tool.move ?? ""));
    next.splice(general < 0 ? next.length : general, 0, ...special);
    if (place.results) next.unshift(...shapes.filter((e) => e.tool.move === "cite"), ...results);
  }
  const rest = shapes.filter((e) => !lookUp.includes(e));
  return [...new Set([...own, ...next, ...results, ...rest, ...lookUp])];
}
function byShape<T extends { tool: Tool }>(entries: readonly T[], place: PlaceAtHand): T[] {
  const { want, know } = shapesAt(place);
  const rank = (own: readonly Shape[] | undefined, there: ReadonlySet<Shape>): number => Math.min(...(own ?? []).filter((x) => there.has(x)).map((x) => ORDER.indexOf(x)), Infinity);
  const fits = (e: T): boolean => {
    const within = e.tool.on?.within;
    return !within || (within === "parties" ? aboutParties(place.theory) : [...place.theory.sorts.values()].some((s) => s.names));
  };
  const all = entries
    .filter(fits)
    .map((e) => ({ e, at: Math.min(rank(e.tool.on?.want, want), ORDER.length + rank(e.tool.on?.know, know)) }))
    .filter((x) => x.at < Infinity)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.e);
  // Too many to see at once: a second card for the same move must not push the only one for another move out of view.
  const again = new Set(all.filter((e, i) => e.tool.move && all.findIndex((x) => x.tool.move === e.tool.move) < i));
  return [...all.filter((e) => !again.has(e)), ...again];
}

/** The rows of the Toolkit's table: the six shapes that logic has, and then those that the later lessons bring. */
export const toolSupport: ToolSupport = {
  moveTitle: toolMoveTitle,
  works: toolWorks,
  shapes: [
    { shape: "and", name: "and", sign: "A ∧ B" },
    { shape: "imp", name: "if-then", sign: "A ⇒ B" },
    { shape: "or", name: "or", sign: "A ∨ B" },
    { shape: "not", name: "not", sign: "¬A" },
    { shape: "all", name: "for-all", sign: "∀x. A(x)" },
    { shape: "ex", name: "there-exists", sign: "∃x. A(x)" },
    { shape: "iff", name: "exactly-when", sign: "A ⇔ B", later: true },
    { shape: "number", name: "about numbers", sign: "n ≤ m", later: true },
    { shape: "all-numbers", name: "for-all over numbers", sign: "∀n : Nat", later: true },
    { shape: "all-built", name: "for-all over things built by rules", sign: "∀t : Term", later: true },
    { shape: "subset", name: "subset", sign: "A ⊆ B", later: true },
    { shape: "set-equality", name: "equal sets", sign: "A = B", later: true },
    { shape: "member", name: "in a set", sign: "x ∈ A ∪ B", later: true },
    { shape: "by-rules", name: "given by rules", sign: "a ⇝* b", later: true },
    { shape: "equality", name: "equality", sign: "b = c", later: true },
    { shape: "all-derived", name: "for-all over facts given by rules", sign: "a ⇝+ b ⇒ …", later: true },
    { shape: "all-runs", name: "for-all over runs", sign: "s is reachable ⇒ …", later: true },
    { shape: "step", name: "a step", sign: "s ⟶ r", later: true },
    { shape: "run", name: "a run", sign: "s ⟶* r", later: true },
    { shape: "reachable", name: "reachable", sign: "s is reachable", later: true },
  ],
};
