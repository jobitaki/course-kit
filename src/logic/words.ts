// How a proof under construction is put into words: the names of its moves and
// places, its outline, and how far it has got. Pure functions, no React.
import { claimInWords, MOVES, printStatement, same, showStatement, SIMILAR, SIMILAR_MOVE, type Formula, type Move, type MoveGroup, type Problem, type ProofReport, type ProofState, type Step } from "../core/logic";
import { isNumberFact } from "../core/logic/numbers";
import type { PlaceAtHand } from "./tools";
import { countMoves, listArg, samePath, textArg, type Args, type Path, type PNode } from "./tree";

export const SIMILAR_TITLE = SIMILAR_MOVE.title;
export const SIMILAR_SUMMARY = SIMILAR_MOVE.summary;
/** What a move would work on at a place: what is wanted there, and the facts. */
export interface Showing {
  problem: Problem;
  goal: Formula;
  facts: readonly Formula[];
  /** The place itself, and the variable that the move is made on if one is chosen. */
  state: ProofState;
  on: string;
}
/** `args` names the fact when one has been chosen; without them it may be any that is known there. */
export function showing(p: Problem, s: ProofState, args?: Args): Showing {
  const name = args && textArg(args.given);
  const one = name ? (s.givens.find((g) => g.name === name)?.statement ?? p.lemmas.get(name)?.statement) : undefined;
  return { problem: p, goal: s.goal, facts: one ? [one] : s.givens.map((g) => g.statement), state: s, on: args ? textArg(args.on) : "" };
}

type Tag = Formula["tag"];
const inClaim = new WeakMap<Problem, ReadonlySet<Tag>>();
/** The shapes that an exercise speaks of anywhere, also inside a definition or an earlier result. Others need not have been taught yet. */
function shapesIn(p: Problem): ReadonlySet<Tag> {
  let out = inClaim.get(p);
  if (!out) {
    const tags = new Set<Tag>();
    const seen = new Set<string>();
    const go = (f: Formula): void => {
      tags.add(f.tag);
      if (f.tag === "atom" && !seen.has(f.pred)) {
        seen.add(f.pred);
        for (const d of p.theory.defs) if (d.about === f.pred) go(d.right);
      } else if ("body" in f) go(f.body);
      else if (f.tag !== "eq" && "left" in f) [f.left, f.right].forEach(go);
    };
    [p.state.goal, ...p.state.givens.map((g) => g.statement), ...[...p.lemmas.values()].map((l) => l.statement)].forEach(go);
    inClaim.set(p, (out = tags));
  }
  return out;
}

/** The words for the kind of thing that the move would be on: the variable chosen, or else those at the front of what is wanted, or else any. */
function ofKind(m: Move, at: Showing): { title: string; summary: string } | null {
  const front: { name: string; sort: string }[] = [];
  for (let f = at.goal; f.tag === "all"; f = f.body) front.push({ name: f.v, sort: f.sort });
  const all = [...front, ...at.state.vars];
  const chosen = all.find((x) => x.name === at.on);
  const sorts = [...new Set((chosen ? [chosen] : front.length ? front : all).map((x) => x.sort))].flatMap((s) => at.problem.theory.sorts.get(s) ?? []);
  const said = sorts.map((s) => m.saidOf!(s)).filter((x) => x !== undefined);
  // Several kinds of things: the general words name them all.
  return said.length === 1 ? said[0]! : null;
}

/**
 * What a move is called and does at a place. Some moves work on several
 * shapes; the words are about those that are there, and never about one that
 * the exercise does not have.
 */
function wordsAt(id: string, at?: Showing): { title: string; summary: string } | undefined {
  const m = id === SIMILAR ? undefined : MOVES.get(id);
  if (!m) return id === SIMILAR ? SIMILAR_MOVE : undefined;
  const { said } = m;
  if (m.saidOf && at) return ofKind(m, at) ?? m;
  if (!said || !at) return m;
  const have = (tags: Iterable<Tag>) => [...new Set(tags)].flatMap((t) => said[t] ?? []);
  let fit = have(m.group === "goal" ? [at.goal.tag] : at.facts.map((f) => f.tag));
  // Nothing here has a shape the move is for: it is in the list of the others, and speaks of what the exercise has.
  if (!fit.length && (m.group !== "goal" || id === "split")) fit = have(shapesIn(at.problem));
  if (!fit.length) return m;
  const titles = [...new Set(fit.map((x) => x.title ?? m.title))];
  // Shapes with names of their own: the general words name them all.
  if (titles.length > 1) return m;
  return { title: titles[0]!, summary: [...new Set(fit.map((x) => x.summary))].join(" ") };
}
export const moveTitle = (id: string, at?: Showing): string => wordsAt(id, at)?.title ?? id;
export const moveSummary = (id: string, at?: Showing): string => wordsAt(id, at)?.summary ?? "";

export type PickerGroup = MoveGroup | "repeat";
/** What each group of moves is for, in the order the picker shows them. */
export const GROUP_TITLE: Record<PickerGroup, string> = {
  repeat: "Repeat an earlier case",
  goal: "Work on what you want",
  givens: "Use what you know",
  equality: "Equalities, definitions and numbers",
  induction: "Induction",
  relations: "Rules and shapes",
  classical: "True or false",
};
export const GROUPS = Object.keys(GROUP_TITLE) as PickerGroup[];

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A case's short name: "part 1", "the helper fact", "case `succ t1`", "case E-If". */
export function caseName(p: Problem, key: string): string {
  // The move is called "Prove a helper fact first": the place where that is done is named after it.
  if (key === "the claim") return "the helper fact";
  if (/^(part|case) \d+$/.test(key) || /^the /.test(key)) return key;
  return p.theory.rules.has(key) ? `case ${key}` : `case \`${key}\``;
}

/** The longest statement that serves as the name of a case. */
const MAX_CASE_NAME = 48;
/** What a numbered case supposes, "`t1 is a value`", which says more than "case 1"; else its name. */
function supposed(p: Problem, step: Step, above: Step): string {
  if (/^case \d+$/.test(step.key!)) {
    const told = step.state.givens.filter((g) => !above.state.givens.some((h) => h.name === g.name && same(h.statement, g.statement)));
    const text = told.length === 1 ? show(p, told[0]!.statement) : "";
    if (text && text.length <= MAX_CASE_NAME) return `\`${text}\``;
  }
  return caseName(p, step.key!);
}

export interface Crumb {
  path: number[];
  /** "case `succ t1`", or what the case supposes. */
  name: string;
}
export const stepAt = (r: ProofReport, path: Path): Step | null => r.steps.find((s) => samePath(s.path, path)) ?? null;

/** The cases a place is inside of, outermost first. */
export function crumbs(p: Problem, r: ProofReport, path: Path): Crumb[] {
  const out: Crumb[] = [];
  let s = r.root;
  for (const i of path) {
    const next = s.sub[i];
    if (!next) break;
    if (next.key !== undefined) out.push({ path: next.path, name: supposed(p, next, s) });
    s = next;
  }
  return out;
}

/** Where a place is, as a path from the outside in: "Case T-If › `t1 is a value` › step 3", "step 1". */
export function placeName(p: Problem, r: ProofReport, path: Path): string {
  const inside = crumbs(p, r, path);
  const n = path.length - (inside.at(-1)?.path.length ?? 0) + 1;
  return cap([...inside.map((c) => c.name), `step ${n}`].join(" › ")).replace(/^Step /, "step ");
}

/** The sentences of a text; a full stop inside a statement ends none. */
function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "`") quoted = !quoted;
    else if (!quoted && text[i] === "." && (i + 1 === text.length || text[i + 1] === " ")) {
      out.push(text.slice(from, i + 1).trim());
      from = i + 1;
    }
  }
  if (from < text.length) out.push(text.slice(from).trim());
  return out.filter(Boolean);
}
/**
 * What the opening sentence of a case says beyond the page around it: the
 * path names the case, and "You know" and "You want" show the rest. That
 * leaves such things as "Then `t` is `succ t1`."
 */
export function leadInShort(lead: string): string {
  const said = /^(Case |Part \d|We know |We must |We show |First we show |So we know |The induction |The rule concludes |Let |Assume |Suppose |Take )/;
  return sentences(lead).filter((x) => !said.test(x)).join(" ");
}

/** What was filled into a move, very short: "h1", "`t`", "`depth`, `size`". */
export function argsInShort(move: string, args: Args): string {
  if (move === SIMILAR) return textArg(args.to) ? `like \`${textArg(args.to)}\`` : "";
  const say = (name: string, code = true): string => {
    const items = listArg(args[name]).filter(Boolean);
    return items.map((x) => (code ? `\`${x}\`` : x)).join(", ");
  };
  switch (move) {
    case "rewrite":
    case "unfold": {
      const where = textArg(args.in);
      return `${say(move === "unfold" ? "what" : "given")}${where && where !== "goal" ? ` in ${where === "everywhere" ? where : `\`${where}\``}` : ""}`;
    }
    case "rule":
      return say("rule", false);
    case "choose":
      return textArg(args.side) && `the ${textArg(args.side)} side`;
    default: {
      const main = ["given", "lemma", "on", "statement", "side"].map((k) => say(k)).find(Boolean) ?? "";
      const extra = [say("other"), say("facts"), say("terms"), main || MOVES.get(move)?.pins === "cases" ? "" : say("names")].filter(Boolean).join(", ");
      return [main, extra].filter(Boolean).join(main && extra ? " with " : "");
    }
  }
}

/** One line of the outline. `step` is null for a step below one that does not work: the checker does not get there, but the work is still in the proof. */
export interface Row {
  path: number[];
  step: Step | null;
}
/** One stretch of the outline: the steps that follow each other, and then the cases the last one splits into. */
export interface Block {
  rows: Row[];
  cases: { path: number[]; name: string; block: Block; done: boolean; moves: number }[];
}
const allDone = (s: Step | null): boolean => !!s && s.status === "done" && s.sub.every(allDone);

/** The outline follows the proof itself and not only the checker's report, so that nothing seems to vanish when an early step breaks. */
export function outline(p: Problem, top: Step, tree: PNode | null): Block {
  const kidsOf = (path: number[], step: Step | null, node: PNode | null): { path: number[]; step: Step | null; node: PNode | null; name?: string }[] => {
    if (step && step.sub.length) return step.sub.map((s, i) => ({ path: s.path, step: s, node: node?.sub[i] ?? null, ...(s.key !== undefined ? { name: supposed(p, s, step) } : {}) }));
    const kids = (node?.sub ?? []).map((n, i) => ({ path: [...path, i], step: null, node: n, ...(node!.kept?.[i]?.key !== undefined ? { name: caseName(p, node!.kept[i]!.key!) } : {}) }));
    return kids.some((k) => k.node) ? kids : [];
  };
  const block = (path: number[], step: Step | null, node: PNode | null): Block => {
    const rows: Row[] = [{ path, step }];
    let kids = kidsOf(path, step, node);
    while (kids.length === 1) {
      const k = kids[0]!;
      rows.push({ path: k.path, step: k.step });
      kids = kidsOf(k.path, k.step, k.node);
    }
    return { rows, cases: kids.map((k, i) => ({ path: k.path, name: k.name ?? `part ${i + 1}`, block: block(k.path, k.step, k.node), done: allDone(k.step), moves: countMoves(k.node) })) };
  };
  return block([], top, tree);
}

export interface Progress {
  /** The ends of all branches so far, and how many of them are closed. */
  cases: number;
  done: number;
  moves: number;
  open: number;
}
export function progressOf(r: ProofReport, tree?: PNode | null): Progress {
  const ends = r.steps.filter((s) => s.sub.length === 0);
  return { cases: ends.length, done: ends.filter((s) => s.status === "done").length, moves: tree === undefined ? r.nodes : countMoves(tree), open: r.open.length };
}
export function progressText(r: ProofReport, tree?: PNode | null): string {
  const { cases, done, moves } = progressOf(r, tree);
  if (moves === 0) return "No step made yet";
  const steps = `${moves} ${moves === 1 ? "step" : "steps"}`;
  return cases > 1 ? `${done} of ${cases} cases done · ${steps}` : `${steps} so far`;
}

/**
 * The definition that has to be spelled out before a statement shows its
 * shape: `A ⊆ B` reads like a plain fact and is a for-all. Null when there is
 * none, or when the exercise does not allow the move.
 */
export function spelledOut(p: Problem, f: Formula): { symbol: string; shape: string } | null {
  if ((p.moves && !p.moves.has("unfold")) || (f.tag !== "atom" && f.tag !== "eq")) return null;
  // `≤` has a definition too, but arithmetic takes a comparison of numbers as it stands.
  if (isNumberFact(f) && (!p.moves || p.moves.has("arith"))) return null;
  const about = f.tag === "atom" ? f.pred : `=${f.sort}`;
  const defs = p.theory.defs.filter((d) => d.about === about);
  // Where several definitions tell what a relation means, the one whose left side has this shape counts.
  const d = defs.find((x) => fitsShape(x.left, f));
  if (!d) return null;
  const n = f.tag === "atom" ? p.theory.preds.get(f.pred)?.notation : undefined;
  const symbol = f.tag === "eq" ? "=" : n?.kind === "infix" ? n.symbols[0]! : (f as { pred: string }).pred;
  return { symbol, shape: shapeOf(d.right).split(":")[0]! };
}
type Args_ = Extract<Formula, { tag: "atom" }>["args"];
/** Whether the left side of a definition can stand for a statement: a variable for anything, a function for itself. */
function fitsShape(left: Formula, f: Formula): boolean {
  const sides = (x: Formula): Args_ => (x.tag === "atom" ? x.args : x.tag === "eq" ? [x.left, x.right] : []);
  const fits = (a: Args_[number], b: Args_[number]): boolean => a.tag === "var" || (b.tag === "fn" && a.name === b.name && a.args.every((x, i) => fits(x, b.args[i]!)));
  return sides(left).every((x, i) => fits(x, sides(f)[i]!));
}
/** "Spell out `⊆` first: it is a for-all.", for a statement that needs it. */
export function spellFirst(p: Problem, f: Formula): string {
  const s = spelledOut(p, f);
  return s ? `Spell out \`${s.symbol}\` first: it is ${s.shape}.` : "";
}

/** What kind of statement it is, for a hint: a comparison of numbers is one, whatever definitions there are. */
export const kindOf = (f: Formula): string => (f.tag !== "false" && isNumberFact(f) && (f.tag === "eq" || f.tag === "atom") ? "a comparison of numbers" : shapeOf(f));
/** The shape of a statement in words a beginner has: what to look at first in it. */
export function shapeOf(f: Formula): string {
  switch (f.tag) {
    case "all":
      return "a for-all: it says something about every thing of a kind";
    case "ex":
      return "a there-exists: it asks for one thing that does what is said";
    case "imp":
      return "an if-then";
    case "iff":
      return "an exactly-when: an if-then in both directions";
    case "and":
      return "an \"and\": two parts that both have to hold";
    case "or":
      return "an \"or\": one of the two sides is enough";
    case "not":
      return "a \"not\": something that cannot be so";
    case "false":
      return "a contradiction: what you know has to clash";
    case "eq":
      return "an equality";
    case "atom":
      return "a plain fact, with no \"and\", \"or\" or \"if\" to take apart";
  }
}
/**
 * A statement in English, or null when that would only say the signs again.
 * If-parts that are unclear after "if" are numbered: "Suppose that (1) …".
 */
export function inWords(p: Problem, f: Formula): string | null {
  const text = claimInWords({ theory: p.theory, state: { givens: [], goal: f } });
  const bare = (x: string): string => x.replace(/[`\s.]|\[\w+\]/g, "").toLowerCase();
  const said = bare(text);
  return [show(p, f), printStatement(p.theory, f)].some((x) => said === bare(x) || said === `${bare(x)}holds`) ? null : text;
}
export const show = (p: Problem, f: Formula): string => showStatement(p.theory, f);
export { cap };
/** What the Tools panel goes by at a place. */
export const placeAtHand = (p: Problem, s: ProofState, earlier: boolean, more: Pick<PlaceAtHand, "lesson" | "first"> = {}): PlaceAtHand => ({
  theory: p.theory,
  want: s.goal,
  know: s.givens.map((g) => g.statement),
  vars: s.vars,
  moves: p.moves,
  results: p.lemmas.size > 0,
  lemmas: [...p.lemmas.keys()],
  earlier,
  ...more,
});
