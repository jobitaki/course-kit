// The proof plug-in: building proofs checked move by move, judging statements,
// and proofs in the student's own words. A course registers `logic({ theories })`.
import type { SubjectPlugin } from "../course/plugin";
import { defineKind } from "../course/plugin";
import { slipsAllowed } from "../app/attempts";
import { CounterExercise } from "./components/CounterExercise";
import { ProofExercise } from "./components/ProofExercise";
import { WrittenExercise } from "./components/WrittenExercise";
import { counterExam, proofExam } from "./exam";
import { LOGIC, type LogicOptions } from "./options";
import { professor } from "./professor";
import { blankCount, setupOf, type ProofFamily } from "./setup";
import { toolSupport } from "./tools";
import { openStages, openWritten } from "./unfinished";

export type { LogicOptions } from "./options";
export type * from "./types";

function proofRule(ex: ProofFamily, stage: number): string {
  const s = setupOf(ex, stage);
  const n = typeof s === "string" ? 1 : slipsAllowed(blankCount(s.size, ex.stages[stage]!.blanks));
  return `${n === 1 ? "One refused step is" : `Up to ${n} refused steps are`} allowed, and so are hints. More refused steps than that, or opening the third hint, counts as not yet.`;
}

export const logic = (options: LogicOptions): SubjectPlugin => ({
  id: LOGIC,
  options,
  // A proof, or a case that breaks a statement, is built, and the checker judges it: a quiz that Claude writes asks about none of these.
  kinds: [
    defineKind({ kind: "proof", label: "Build a proof", Component: ProofExercise, family: true, quiz: false, heavy: true, reviewRule: proofRule, exam: proofExam, open: openStages }),
    defineKind({ kind: "counterexample", label: "True or false", Component: CounterExercise, quiz: false, minutes: 3, exam: counterExam }),
    // No exam asks for one: an exam that waited for a whole proof to be written and rated would be about that one question.
    defineKind({
      kind: "written",
      label: "Write a proof",
      Component: WrittenExercise,
      selfRated: true,
      quiz: false,
      heavy: true,
      minutes: 8,
      ownVersions: true,
      lede: {
        alone: "Now use it. Here you write the proofs in your own words, which the page cannot check: you compare each one with a checked proof and rate it yourself. Every exercise has three hints.",
        beside: "A proof that you write in your own words you compare and rate yourself.",
      },
      reviewRule: () => 'Write the proof again, then compare and rate yourself. Only "I had it" counts as right.',
      open: openWritten,
    }),
  ],
  tools: toolSupport,
  professor,
});
