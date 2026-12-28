// What the professor is told about an exercise: what it asks, where the
// student has got to, and what the checker last said. The model answer is
// only ever included for a finished exercise. Pure functions, no React.
import type { Classification } from "../core/derivation";
import type { Property } from "../core/variants";
import type { Exercise } from "../course/types";
import { NOT_CHECKED, type ExerciseContext } from "../professor/prompt";
import { printSolution, stageLabel, type DerivationExercise, type SolutionNode } from "./fading";
import { CLASS_LABEL, PROPERTY_LABEL, ruleComparison, runText, shortAnswer, withStore, type ClassifyGraded } from "./grade";
import { verdictText } from "../app/exercises/verdict";
import type { LangOps } from "./lang";
import { stillRight, type LastCheck } from "../app/exercises/session";
import { getNode, isPending, nodeName, printTree, type EditNode, type Path, type TreeVerdict } from "./tree";

type Of<K extends Exercise["kind"]> = Extract<Exercise, { kind: K }>;

const typedOr = (s: string, none = "(nothing yet)") => s.trim() || none;

// ---- Derivations --------------------------------------------------------------------

export interface DerivationView {
  /** Index of the stage on screen. */
  stage: number;
  sol: SolutionNode;
  tree: EditNode;
  /** The last check of this stage, and whether the tree has been edited since. */
  check: { verdict: TreeVerdict; stale: boolean } | null;
  /** The node asked about, when the question is about one node. */
  node?: Path;
  /** For the worked stage: how many of its lines the student has been shown so far, and how many there are. */
  shown?: { lines: number; of: number };
}

export function treeVerdictText(v: TreeVerdict): string {
  if (v.ok) return "CORRECT. The checker accepts every line of the derivation.";
  const where = `${nodeName(v.slot ?? v.path)}${v.slot ? ` (a premise of ${nodeName(v.path)})` : ""}`;
  if (isPending(v)) return `NOT JUDGED YET. The derivation is not complete: at ${where}, ${v.message}`;
  return `NOT CORRECT. The first problem the checker found is at ${where}${v.rule ? ` (the rule of ${nodeName(v.path)} is ${v.rule})` : ""}: ${v.message}`;
}

export function derivationContext(ex: DerivationExercise, view: DerivationView): ExerciseContext {
  const stage = ex.stages[view.stage];
  const worked = stage?.blanks === 0;
  const head = `Exercise "${ex.title}" (build a derivation, stage ${view.stage + 1} of ${ex.stages.length}: ${stageLabel(view.sol, stage?.blanks ?? "all")}).\n${ex.prompt}\nThe bottom line is: ${view.sol.text}`;
  const about = view.node ? getNode(view.tree, view.node) : null;
  const asked = view.node && about ? `\nThe student is asking about ${nodeName(view.node)}, which now reads: ${typedOr(about.text, "____")}   by ${about.rule || "____"}` : "";
  if (worked) {
    // The page reveals the worked example one line at a time. Lines the student has not seen yet are not handed to the professor.
    const all = !view.shown || view.shown.lines >= view.shown.of;
    const out: ExerciseContext = {
      finished: all,
      state: all
        ? `${head}\nThis stage is a fully worked example that the page shows; the student has been shown every line of it.${asked}`
        : `${head}\nThis stage is a worked example that the page shows one line at a time. The student has been shown ${view.shown!.lines} of its ${view.shown!.of} lines so far, bottom line first:\n${printTree(view.tree)}${asked}`,
      verdict: `${NOT_CHECKED}. Nothing is checked at this stage: the page built the derivation itself.`,
    };
    if (all) out.modelAnswer = printSolution(view.sol);
    return out;
  }
  const finished = !!view.check && view.check.verdict.ok && !view.check.stale;
  const verdict = !view.check
    ? NOT_CHECKED
    : `${treeVerdictText(view.check.verdict)}${view.check.stale ? "\nThe student has changed the derivation since this check, so it may no longer apply." : ""}`;
  const out: ExerciseContext = {
    finished,
    state: `${head}\nThe student's derivation so far, bottom line first (____ marks a blank):\n${printTree(view.tree)}${asked}`,
    verdict,
  };
  if (finished) out.modelAnswer = printSolution(view.sol);
  return out;
}

/** The node as plain text, for the quote of a question about it. */
export function nodeQuote(tree: EditNode, path: Path): string {
  const n = getNode(tree, path);
  if (!n) return "";
  return `${nodeName(path)}: ${typedOr(n.text, "____")}   by ${n.rule || "____"}`;
}

// ---- Step a term -----------------------------------------------------------------------

export interface StepView {
  /** The accepted steps so far, as lines of text. */
  lines: readonly string[];
  /** The term the student is at now, printed. */
  current: string;
  /** What is in the answer controls now. */
  typed: string;
  /** The last check of the answer now in the controls. A verdict on a step that is already in the run does not belong here. */
  check: LastCheck | null;
  end?: "value" | "stuck";
}

export function stepContext(ex: Of<"step">, ops: LangOps, view: StepView): ExerciseContext {
  const head = `Exercise "${ex.title}" (step a term to the end, naming for each step the rule for the whole term, and say when no step is left).\nStart term: ${ex.term}${ex.store !== undefined ? `\nStart store: ${ex.store || "∅"}` : ""}`;
  const done = view.lines.length ? view.lines.join("\n") : "(no step accepted yet)";
  if (view.end) {
    return {
      finished: true,
      state: `${head}\nSteps the checker accepted:\n${done}\nThe student then said, rightly, that ${view.current} is ${view.end === "value" ? "a value" : "stuck"}.`,
      verdict: verdictText(view.check),
      modelAnswer: runText(ops, ex.term, ex.store),
    };
  }
  return {
    finished: false,
    state: `${head}\nSteps the checker accepted so far:\n${done}\nThe student is now at: ${view.current}\nTheir answer in progress: ${typedOr(view.typed)}`,
    verdict: view.check ? verdictText(view.check) : `${NOT_CHECKED} (the answer in progress has not been checked)`,
  };
}

// ---- Classify -----------------------------------------------------------------------------

export function classifyContext(ex: Of<"classify">, answers: readonly ({ answer: Classification; graded: ClassifyGraded } | undefined)[]): ExerciseContext {
  const head = `Exercise "${ex.title}" (say of each term whether it is a value, can take a step, or is stuck; a wrong answer may be changed).`;
  const rows = ex.items.map((it, i) => {
    const a = answers[i];
    return `${i + 1}. ${it.term}${it.store !== undefined ? ` with store ${it.store || "∅"}` : ""}: ${a ? `the student answered "${CLASS_LABEL[a.answer]}"` : "(not answered yet)"}`;
  });
  // For a term that is still wrong, the page has not told the student the right answer: the professor is not told either.
  const judged = ex.items.flatMap((_, i) => {
    const a = answers[i];
    return a ? [`${i + 1}. ${a.graded.ok ? `CORRECT. ${a.graded.message}` : `NOT CORRECT. ${a.graded.nudge}`}`] : [];
  });
  const finished = ex.items.every((_, i) => !!answers[i]?.graded.ok);
  const out: ExerciseContext = {
    finished,
    state: `${head}\n${rows.join("\n")}`,
    verdict: judged.length ? judged.join("\n") : NOT_CHECKED,
  };
  if (finished) out.modelAnswer = ex.items.map((it, i) => `${withStore(it.term, it.store)}: ${CLASS_LABEL[answers[i]!.graded.actual]}`).join("\n");
  return out;
}

// ---- Type it --------------------------------------------------------------------------------

export function typeContext(ex: Of<"type">, ops: LangOps, typed: string, check: LastCheck | null): ExerciseContext {
  const head = `Exercise "${ex.title}" (give the term's type, or say that it has none).\nTerm: ${ex.term}${ex.ctx ? `\nContext: ${ex.ctx}` : ""}`;
  const finished = stillRight(check);
  const out: ExerciseContext = { finished, state: `${head}\nThe student's answer now: ${typedOr(typed)}`, verdict: verdictText(check) };
  if (finished) {
    const t = ops.parse(ex.term);
    const real = t.ok && ops.typeOf ? ops.typeOf(t.value, ex.ctx) : null;
    if (real) out.modelAnswer = real.ok ? `${ex.term} : ${real.type}` : `No type. ${real.message ?? ""}`.trim();
  }
  return out;
}

// ---- Break the rule ----------------------------------------------------------------------------

export function breakContext(ex: Of<"break">, property: Property | null, term: string, check: LastCheck | null): ExerciseContext {
  const cmp = ruleComparison(ex.variant);
  const head = `Exercise "${ex.title}" (a rule is changed: say which of progress and preservation breaks, and give a term that shows it).\nChanged rule: ${cmp ? `${cmp.variant.rule}. ${cmp.variant.description}` : ex.variant}`;
  const finished = stillRight(check);
  const out: ExerciseContext = {
    finished,
    state: `${head}\nProperty the student chose: ${property ? PROPERTY_LABEL[property] : "(none yet)"}\nThe student's term: ${typedOr(term)}`,
    verdict: verdictText(check),
  };
  // The student's own term is the answer; the checker's explanation of it is in the verdict.
  if (finished) out.modelAnswer = `${property ? PROPERTY_LABEL[property] : ""} fails, shown by: ${term.trim()}`;
  return out;
}

// ---- Short answer ----------------------------------------------------------------------------------

export function shortContext(ex: Of<"short">, typed: string, check: LastCheck | null): ExerciseContext {
  const finished = stillRight(check);
  const out: ExerciseContext = {
    finished,
    state: `Exercise "${ex.title}" (a short answer that the page checks).\n${ex.prompt}\nThe student's answer: ${typedOr(typed)}`,
    verdict: verdictText(check),
  };
  if (finished) out.modelAnswer = shortAnswer(ex.check);
  return out;
}
