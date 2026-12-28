// What the professor is told about a proof or a counterexample exercise. The
// stored proof goes along only once the student has finished. Pure functions,
// no React.
import { proofText, type ProofReport, type ProofState, type Step } from "../core/logic";
import { NOT_CHECKED, type ExerciseContext } from "../professor/prompt";
import type { Exercise } from "../course/types";
import { verdictText } from "../app/exercises/verdict";
import type { Graded } from "../app/exercises/verdict";
import { stillRight, type LastCheck } from "../app/exercises/session";
import { reportOf, stageLabel, type ProofFamily, type Setup } from "./setup";
import { getAt, textArg, type PNode, type Path } from "./tree";
import { argsInShort, moveTitle, placeName, showing, progressText, show, stepAt } from "./words";
import { placeOf, type Draft, type StepCheck } from "./work";

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)} […]` : s);

function stateLines(s: Setup, st: ProofState): string {
  const p = s.problem;
  const things = st.vars.map((x) => `${x.name} is a ${p.theory.sorts.get(x.sort)?.one ?? x.sort}`);
  const givens = st.givens.map((g) => `${g.name}: ${show(p, g.statement)}${g.from === "hypothesis" ? "   (induction hypothesis)" : ""}`);
  return [`Known: ${things.length || givens.length ? "" : "nothing yet"}`, ...things, ...givens, `Wanted: ${show(p, st.goal)}`].join("\n");
}
const stepLine = (s: Setup, r: ProofReport, x: Step, tree: PNode | null): string => {
  const node = getAt(tree, x.path);
  const what = node ? `"${moveTitle(node.move, showing(s.problem, x.state, node.args))}" ${argsInShort(node.move, node.args)}`.trim() : x.auto ? "nothing is left to show" : "(nothing chosen yet)";
  return `${"  ".repeat(Math.min(x.path.length, 12))}${placeName(s.problem, r, x.path)}: ${what}${x.status === "wrong" ? "   (does not work)" : ""}`;
};

export interface ProofView {
  stage: number;
  tree: PNode | null;
  /** The place on the page. */
  at: Path | null;
  draft: Draft | null;
  check: StepCheck | null;
  /** The place asked about, when the question is about one step. */
  node?: Path;
  /** For the worked stage: how many of its steps have been shown, and how many there are. */
  shown?: { steps: number; of: number };
}

export function proofContext(ex: ProofFamily, s: Setup, v: ProofView): ExerciseContext {
  const p = s.problem;
  const r = reportOf(p, v.tree);
  const stage = ex.stages[v.stage];
  const worked = stage?.blanks === 0;
  const proved = r.status === "proved";
  const head = [
    `Exercise "${clip(ex.title, 200)}" (build a proof by choosing moves, stage ${v.stage + 1} of ${ex.stages.length}: ${stageLabel(s.size, stage?.blanks ?? "all", stage?.open)}).`,
    clip(ex.prompt, 500),
    "The claim:",
    clip(stateLines(s, p.state), 700),
  ];
  const about = v.node ? stepAt(r, v.node) : null;
  const at = placeOf(r, v.at);
  const here = about ?? (at && stepAt(r, at));
  const now = here
    ? [
        "",
        `${about ? "The student is asking about" : "The student is at"} ${placeName(p, r, here.path)}.`,
        clip(stateLines(s, here.state), 1100),
        ...(here.move ? [`The step there: ${stepLine(s, r, here, v.tree).trim()}`, ...(here.say ? [`In words: ${clip(here.say, 300)}`] : [])] : []),
      ]
    : [];
  const draft = v.draft && !worked ? ["", `A step the student is filling in: "${moveTitle(v.draft.move, here ? showing(p, here.state, v.draft.args) : undefined)}" ${clip(Object.entries(v.draft.args).map(([k, x]) => `${k} = ${typeof x === "boolean" ? "yes" : textArg(x) || "____"}`).join("; "), 400)}`.trim()] : [];
  const steps = r.steps.filter((x) => x.move || x.status !== "done").map((x) => stepLine(s, r, x, v.tree));
  const first = Math.max(0, steps.length - 40);
  const list = ["", `The proof so far (${progressText(r, v.tree)}):`, ...(first ? [`(${first} earlier steps left out)`] : []), ...steps.slice(first)];
  const state = [...head, ...now, ...draft, ...list].join("\n");

  if (worked) {
    const all = !v.shown || v.shown.steps >= v.shown.of;
    const out: ExerciseContext = {
      proof: true,
      finished: all,
      state: `${state}\nThis stage is a finished proof that the page shows one step at a time. ${all ? "The student has seen every step." : `The student has seen ${v.shown!.steps} of its ${v.shown!.of} steps so far.`}`,
      verdict: `${NOT_CHECKED}. Nothing is checked at this stage: the page built the proof itself.`,
    };
    if (all) out.modelAnswer = proofText(p, reportOf(p, s.solution));
    return out;
  }
  const said = v.check ? verdictText({ verdict: v.check.verdict, stale: v.check.stale }) : NOT_CHECKED;
  const whole = proved
    ? "CORRECT. The checker accepts every step, and nothing is left to show."
    : r.status === "wrong"
      ? `NOT CORRECT. ${placeName(p, r, r.problem!.path)} does not work: ${r.problem!.message}`
      : `The proof is not finished. Every step in it is accepted so far; ${r.open.length} ${r.open.length === 1 ? "place is" : "places are"} still open.`;
  const out: ExerciseContext = { proof: true, finished: proved, state, verdict: proved ? whole : `${whole}\nThe last step the student had checked: ${said}` };
  // The proof the student has made is in the state; the stored one may go another way.
  if (proved) out.modelAnswer = proofText(p, reportOf(p, s.solution));
  return out;
}

/** One step as plain text, for the quote of a question about it. */
export function stepQuote(s: Setup, tree: PNode | null, path: Path): string {
  const r = reportOf(s.problem, tree);
  const x = stepAt(r, path);
  if (!x) return "";
  return `${stepLine(s, r, x, tree).trim()}. Wanted: ${show(s.problem, x.state.goal)}`;
}

type CounterEx = Extract<Exercise, { kind: "counterexample" }>;
export function counterContext(ex: CounterEx, view: { prompt: string; statement: string; world?: string; said: boolean | null; values: readonly [string, string][]; model: string }, check: LastCheck<Graded> | null): ExerciseContext {
  const finished = stillRight(check);
  const out: ExerciseContext = {
    proof: true,
    finished,
    state: [
      `Exercise "${ex.title}" (say whether a statement is true, and if it is false give a case that breaks it).`,
      view.prompt,
      `The statement: ${view.statement}`,
      ...(view.world ? [`The world it is about: ${view.world}`] : []),
      `The student says: ${view.said === null ? "(nothing yet)" : view.said ? "it is true" : "it is false"}`,
      ...(view.said === false ? view.values.map(([x, t]) => `  ${x} is ${t.trim() || "____"}`) : []),
    ].join("\n"),
    verdict: verdictText(check),
  };
  if (finished) out.modelAnswer = view.model;
  return out;
}
