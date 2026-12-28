// Three hints for the place a student is at: what kind of thing is wanted and
// known there, which family of moves helps, and which move it is. They are made from the state of the proof and the
// stored solution, and never say what to fill in. Pure functions, no React.
import { findProof, MOVES, printStatement, SIMILAR, type Problem, type ProofReport, type Step } from "../core/logic";
import type { Hints } from "../course/types";
import { sameAnswer } from "../app/exercises/session";
import { offers, suggested } from "./form";
import type { Setup } from "./setup";
import { getAt, type Path, type PNode } from "./tree";
import { GROUP_TITLE, kindOf, moveSummary, moveTitle, placeName, show, showing, spelledOut, stepAt, type PickerGroup } from "./words";

/** The stored proof's move at a place, when the student has come there the same way. */
function storedMove(s: Setup, tree: PNode | null, at: Path): string | null {
  for (let i = 0; i < at.length; i++) {
    const [mine, theirs] = [getAt(tree, at.slice(0, i)), getAt(s.solution, at.slice(0, i))];
    if (!mine || !theirs || mine.move !== theirs.move || !sameAnswer(mine.args, theirs.args)) return null;
  }
  return getAt(s.solution, at)?.move ?? null;
}

/** The place the hints are about: the one on the page if there is something to do there, else the first wrong or open one. */
export function hintPlace(r: ProofReport, at: Path | null): Step | null {
  const here = at && stepAt(r, at);
  return here && here.status !== "done" ? here : (r.steps.find((x) => x.status !== "done") ?? null);
}

/**
 * What the moves of a group have in common, as an idea and without a name.
 * "Only what the exercise has" holds here too, so no shape is spoken of.
 */
const FAMILY: Record<PickerGroup, string> = {
  repeat: "This case is of the same kind as one before it. What you did there can be done again.",
  goal: "Work on what you want. Its shape says what has to be shown for it, and that is simpler than the whole.",
  givens: "Work with what you know. Look at each fact and at each earlier result, and ask what it lets you conclude, or what it would need for that.",
  equality: "No new idea is needed here, only another way to write something: a word or a function by what it stands for, one of two equal things by the other, or a sum worked out.",
  induction: "What you want is about endlessly many things, and each of them is built up from smaller ones. Ask how the statement for one of them could follow from the statement for a smaller one.",
  relations: "Look at the rules, or at the ways in which a thing can be built. Ask which of them could have given what is in front of you, or which would give what you want.",
  classical: "Nothing can be done with the shapes directly. A statement is true or false, and you can look at what would follow from either.",
};

/** How long the page may look for a proof of its own when a hint is asked for, in milliseconds. A hint must not make it stand still. */
export const HINT_MS = 40;
/** What was found for each place before: opening the next hint, or a change somewhere else, asks about the same one again. */
const remembered = new WeakMap<Problem, Map<string, string | null>>();

/**
 * A move that helps at a place, as far as that can be found out: the stored
 * proof's, or that of a proof found in the time there is, or else one that
 * the shape of what is wanted and known suggests.
 */
export function helpfulMove(s: Setup, tree: PNode | null, step: Step): string | null {
  const allowed = (id: string): boolean => !s.problem.moves || s.problem.moves.has(id);
  const stored = storedMove(s, tree, step.path);
  if (stored && allowed(stored)) return stored;
  let here = remembered.get(s.problem);
  if (!here) remembered.set(s.problem, (here = new Map()));
  const { goal, givens, vars } = step.state;
  const key = [vars.map((x) => `${x.name}:${x.sort}`).join(), ...[goal, ...givens.map((g) => g.statement)].map((f) => printStatement(s.problem.theory, f))].join("\n");
  let move = here.get(key);
  if (move === undefined) here.set(key, (move = searchedMove(s, step, allowed)));
  return move;
}
function searchedMove(s: Setup, step: Step, allowed: (id: string) => boolean): string | null {
  const found = findProof(s.problem, 600, undefined, step.state, HINT_MS);
  if (found?.proof && allowed(found.proof.move)) return found.proof.move;
  // Without a proof to go by, the shapes of what is wanted and known say most: the same moves come first in the picker.
  const list = offers(s.problem, step.state, []);
  return suggested(s.problem, step.state, list)[0] ?? list.find((o) => o.fits)?.id ?? null;
}
const groupOf = (move: string): PickerGroup => (move === SIMILAR ? "repeat" : (MOVES.get(move)?.group ?? "goal"));

export function hintsAt(s: Setup, tree: PNode | null, r: ProofReport, at: Path | null): Hints {
  const step = hintPlace(r, at);
  if (!step) return ["The proof is complete.", "Read it once more in English, from the claim to the end.", "Try to say in one sentence what made it work."];
  const p = s.problem;
  const where = placeName(p, r, step.path);
  const goal = `\`${show(p, step.state.goal)}\``;
  if (step.status === "wrong") {
    return [
      `Look at ${where}. It no longer fits what comes before it.`,
      `The checker says: ${step.problem?.message ?? "this step does not work."}`,
      `The step there is "${moveTitle(step.move, showing(p, step.state, getAt(tree, step.path)?.args))}". Compare what it names with what stands under "You know" now, then change the step.`,
    ];
  }
  const move = helpfulMove(s, tree, step);
  // A fact that a definition says more about has no shape of its own until it is spelled out.
  const hidden = spelledOut(p, step.state.goal);
  const shape = hidden ? `It has to be spelled out first: by the definition of \`${hidden.symbol}\` it is ${hidden.shape}.` : `It is ${kindOf(step.state.goal)}.`;
  const n = step.state.givens.length;
  const know = n === 0 ? "You know nothing yet, so the shape of what you want decides." : `Then look at what you know: ${n === 1 ? "one fact" : `${n} facts`}.`;
  if (!move) return [`Look at ${where}. What you want is ${goal}. ${shape}`, know, "No move was found for this place. An earlier step may have given something away: go back and look at the last choice you made."];
  const group = groupOf(move);
  const here = showing(p, step.state);
  return [
    `Look at ${where}. What you want is ${goal}. ${shape} ${know}`,
    `${FAMILY[group]}${group === "repeat" ? "" : ` The moves for this are in the group "${GROUP_TITLE[group]}".`}`,
    `The move "${moveTitle(move, here)}" does this. ${moveSummary(move, here)} What to fill in is for you to work out.`,
  ];
}
